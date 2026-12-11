#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

function letters(s){const a=[];for(const m of s.matchAll(/\p{L}/gu)){for(const ch of m[0].toLowerCase())a.push({ch,end:m.index+m[0].length});}return a}
function distance(a,b){let p=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let q=[i];for(let j=1;j<=b.length;j++)q[j]=Math.min(q[j-1]+1,p[j]+1,p[j-1]+(a[i-1]!==b[j-1]));p=q}return p[b.length]}
function recover(input){
 const raw=input.readerText,t=letters(raw),obs=t.map(x=>x.ch).join(''),vs=input.verses.map(v=>letters(v).map(x=>x.ch).join(''));
 const fail=status=>({status,diagnostic:false});
 const edge=i=>i===0||i===t.length||t[i].end!==t[i-1].end+1;
 let opening;
 for(let k=Math.max(0,input.indexed_from-2);k<=Math.min(vs.length-1,input.indexed_from);k++){
 const v=vs[k];if(!v)continue;
 for(let i=0;i<=Math.min(100,obs.length-v.length);i++){if(!edge(i))continue;const score=1-distance(v,obs.slice(i,i+v.length))/v.length;if(!opening||score>opening.score||score===opening.score&&i<opening.i)opening={k,i,score};}}
 if(!opening||opening.score<.85)return fail('NO_CONFIDENT_OPENING');
 // Do not hide a later verse while leaving an earlier indexed verse visible.
 if(opening.k+1>input.indexed_from)return fail('LATE_OPENING');
 let pos=opening.i;const points=[];
 for(let k=opening.k;k<Math.min(vs.length,input.indexed_to+1);k++){
 const v=vs[k];if(!v)continue;let best;
 const span=Math.min(12,Math.ceil(v.length*.15));
 for(let delta=-span;delta<=span;delta++){const end=pos+v.length+delta;if(end<=pos||end>obs.length||!edge(end))continue;const score=1-distance(v,obs.slice(pos,end))/Math.max(v.length,end-pos);if(!best||score>best.score)best={end,score};}
 if(!best)break;const after=1-distance(v,obs.slice(best.end,best.end+v.length))/v.length;
 points.push({verse:k+1,score:best.score,after,end:t[best.end-1].end,letters:v.length});pos=best.end;if(best.score<.10)break;
 }
 const select=threshold=>points.filter((p,i)=>p.score>=threshold&&1-p.after>=threshold&&(!points[i+1]||points[i+1].score<threshold)).at(-1);
 const hit=select(.35),control=select(.51);
 if(!hit||!control||hit.end!==control.end)return fail('AMBIGUOUS_TRANSITION');
 if(points.some(p=>p.verse<=hit.verse&&p.score<.51))return fail('WEAK_CONTINUITY');
 let end=hit.end;const punct=raw.slice(end).match(/^\s*[.!?;:—–,]+[\s"'”’)\]]*/u);if(!punct)return fail('NO_SENTENCE_BOUNDARY');end+=punct[0].length;
 if(!/^[A-Z]/.test(raw.slice(end)))return fail('NO_CAPITAL_TRANSITION');
 return {status:'REVIEW_ONLY',diagnostic:!input.protectedScope&&!input.projectionOverride,best:{start:t[opening.i].end-1,end,detected_from:opening.k+1,verse:hit.verse,letters:hit.letters,full_verse:true,score:hit.score,after:hit.after,drop:hit.score-hit.after,prefix:Math.min(...points.filter(p=>p.verse<=hit.verse).map(p=>p.score))}};
}
const sha256=x=>createHash('sha256').update(x).digest('hex');
const BASE='6cf36613ec7929e477bc3aa7e25c61332bdf9470';
const KJV='bba00aeebafa96b9c02d2c8ddeb92c231ddec8e4';
const CHECKPOINT='1e196b732127afd08b5a8b1d1098fd10a66b38c0';
const [histArg,kjvArg,outArg]=process.argv.slice(2);
if(!histArg||!kjvArg||!outArg){console.error('Usage: node run-pilot.mjs HISTORICAL_CHECKOUT KJV_CHECKOUT OUTPUT_JSON');process.exit(2);}
const hist=fs.realpathSync(histArg),kjv=fs.realpathSync(kjvArg),out=path.resolve(outArg);
function git(root,...args){return execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim()}
function lock(root,commit){if(git(root,'rev-parse','HEAD')!==commit||git(root,'status','--porcelain','--untracked-files=no'))throw Error('wrong or dirty source checkout: '+root)}
lock(hist,BASE);lock(kjv,KJV);
function outside(target,root){return target!==root&&!target.startsWith(root+path.sep)}
// Resolve existing parent to avoid symlink traversal into source repositories.
let parent=path.dirname(out);while(!fs.existsSync(parent)){const next=path.dirname(parent);if(next===parent)throw Error('output parent unavailable');parent=next;}
const resolved=path.join(fs.realpathSync(parent),path.relative(parent,out));
if(![hist,kjv].every(r=>outside(out,r)&&outside(resolved,r)))throw Error('output must be outside read-only checkouts');
if(fs.existsSync(out)&&!fs.lstatSync(out).isDirectory())throw Error('existing output is not directory');
const cache=new Map();
function read(root,p){const key=root+'|'+p;if(!cache.has(key)){const full=path.resolve(root,p);if(outside(full,root)||!fs.realpathSync(full).startsWith(root+path.sep))throw Error('unsafe source path');const b=fs.readFileSync(full),blob=createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');if(blob!==git(root,'rev-parse','HEAD:'+p))throw Error('source bytes changed: '+p);cache.set(key,{content:b.toString('utf8'),blob,sha256:sha256(b)});}return cache.get(key)}
// Identical helper extraction boundaries used in Checkpoint 09A census/replay.
function extractHelpers(html){const take=(a,b)=>{const i=html.indexOf('function '+a+'('),j=html.indexOf('function '+b+'(',i+1);if(i<0||j<=i)throw Error('Reader helper not found '+a);return html.slice(i,j)};return take('stripOsis','voiceCard')+'\n'+take('historicalProjectionNorm','historicalLoadProjection')+'\n'+take('historicalOriginalSection','historicalProjectedParts')}
const helpers=extractHelpers(read(hist,'mobile-bible-beta/index.html').content);
if(helpers!==extractHelpers(read(hist,'mobile-bible-sotw/index.html').content))throw Error('reader helper parity mismatch');
const warnings=[];const DOMParser=class{parseFromString(){throw Error('DOM fallback not supported in pilot')}};
const reader=new Function('console','DOMParser',helpers+'\nreturn {historicalProjectedVerse};')({warn:(...a)=>warnings.push(a.join(' '))},DOMParser);

const nav=JSON.parse(read(hist,'api/v3/navigation-coverage/v1/manifest.json').content);
const root=out;fs.mkdirSync(root,{recursive:true});
const bookMap=new Map();
for(const folder of fs.readdirSync(path.join(kjv,'data/kjv1769'))){const p=path.join(kjv,'data/kjv1769',folder,'chapters','01.json');if(fs.existsSync(p)){const b=JSON.parse(fs.readFileSync(p,'utf8'));if(b.edition_id==='KJV1769')bookMap.set(b.book_code,folder);}}
const totals={records:0,candidates:0,expanded:0,books:0};
const files=[];
for(const book of nav.books){
 const snapshot=nav.chapter_snapshots[book],folder=bookMap.get(book);if(!folder)throw Error('missing KJV book '+book);
 const pp='api/v3/navigation-coverage/v1/intro-projection/v1/'+book+'.json',pf=read(hist,pp),projection=JSON.parse(pf.content);
 const dir='api/v3/snapshots/'+snapshot+'/authors/matthew-henry/'+book;
 const rows=[],seen=new Set();
 for(const name of fs.readdirSync(path.join(hist,dir)).filter(x=>/^\d+\.json$/.test(x)).sort((a,b)=>parseInt(a)-parseInt(b))){
 const chapter=parseInt(name),sp=dir+'/'+name,f=read(hist,sp),d=JSON.parse(f.content);
 if(d.author_id!=='matthew-henry'||d.canonical_chapter!==book+'.'+chapter)throw Error('source identity '+sp);
 const bp='data/kjv1769/'+folder+'/chapters/'+String(chapter).padStart(2,'0')+'.json',bf=read(kjv,bp),bible=JSON.parse(bf.content);
 if(bible.edition_id!=='KJV1769'||bible.book_code!==book||bible.chapter!==chapter||bible.verses.some((v,i)=>v.verse!==i+1||!Array.isArray(v.spans)||v.spans.some(x=>typeof x.text!=='string')))throw Error('reference identity '+bp);
 for(const e of d.entries){
 if(seen.has(e.entry_id))throw Error('duplicate '+e.entry_id);seen.add(e.entry_id);
 const record={id:e.entry_id,chapter,source_path:sp,source_blob:f.blob,source_record_sha256:e.source_record_sha256,projection_blob:pf.blob,reference_blob:bf.blob,indexed_from:e.start_verse,indexed_to:e.end_verse};
 if(e.reader_visible===false||!['verse_commentary','passage_commentary'].includes(e.commentary_kind)){rows.push({...record,status:'NOT_ELIGIBLE',range:null});continue;}
 const n=warnings.length;let s;try{s=reader.historicalProjectedVerse(d,e,projection).trim();}catch(err){if(err.message!=='DOM fallback not supported in pilot')throw err;rows.push({...record,status:'DOM_FALLBACK_REQUIRED',range:null});console.error('EXPANDED DOM fallback '+e.entry_id);continue;}
 const input={readerText:s,osis:e.reader_content_osis??e.content_osis??'',from:1,indexed_from:e.start_verse,indexed_to:e.end_verse,verses:bible.verses.map(v=>v.spans.map(x=>x.text).join('')),protectedScope:false,projectionOverride:!!projection.reader_overrides?.[e.entry_id]};
 const result=n!==warnings.length||!s||!Number.isInteger(e.start_verse)||!Number.isInteger(e.end_verse)||e.start_verse<1||e.end_verse>bible.verses.length||e.end_verse<e.start_verse?{status:'UNAVAILABLE_OR_INVALID',diagnostic:false}:recover(input);
 const headings=[...input.osis.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map(m=>m[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim());
 const headingSpans=[];let cursor=0;
 for(const heading of headings){const needle=letters(heading).map(x=>x.ch).join('');if(!needle)continue;const tokens=letters(s),norm=tokens.map(x=>x.ch).join(''),at=norm.indexOf(needle,cursor);if(at<0)continue;const start=tokens[at].end-1;let end=tokens[at+needle.length-1].end;end+=s.slice(end).match(/^[.,;:!?—–”’"')\]]*/u)[0].length;headingSpans.push({start,end,text:s.slice(start,end)});cursor=at+needle.length;}
 if(result.best){const q=result.best;if(headings.length!==headingSpans.length){result.diagnostic=false;result.status='UNMAPPED_HEADING';}for(const h of headingSpans){if(h.start<q.end&&h.end>q.start){{result.diagnostic=false;result.status='HEADING_OVERLAP';}}}while(q.start>0&&/\s/u.test(s[q.start-1])&& !headingSpans.some(h=>h.end===q.start))q.start--;const marker=s.slice(0,q.start).match(/\d+\s*$/u);if(marker&&!headingSpans.some(h=>h.end>q.start-marker[0].length))q.start-=marker[0].length;q.reconstruction_ok=s.slice(0,q.start)+s.slice(q.start,q.end)+s.slice(q.end)===s;if(q.start>=q.end)result.diagnostic=false;if(/\p{L}/u.test(s.slice(0,q.start))&&!headingSpans.length){result.diagnostic=false;result.status='UNEXPLAINED_PREFIX';}}

 const q=result.best;
 const valid=!!(result.diagnostic&&q&&q.reconstruction_ok&&Number.isInteger(q.start)&&Number.isInteger(q.end)&&q.start>=0&&q.end<=s.length&&q.start<q.end&&!headingSpans.some(h=>h.start<q.end&&h.end>q.start));
 rows.push({...record,reader_sha256:sha256(s),reader_length:s.length,status:valid?result.status:result.diagnostic?'UNSAFE_RANGE':result.status,range:valid?{...q,slice_sha256:sha256(s.slice(q.start,q.end))}:null,headings,heading_spans:headingSpans});
 }
 }
 const payload=JSON.stringify({schema_version:'1.0.0',book,source_commit:BASE,reference_commit:KJV,algorithm:'curve-35-v1',offsets:'UTF-16, end exclusive, trimmed projected reader text',rows},null,2)+'\n';
 const file=book+'.json',dest=path.join(root,file);if(fs.existsSync(dest)&&fs.readFileSync(dest,'utf8')!==payload)throw Error('checkpoint mismatch '+book);if(!fs.existsSync(dest)){fs.writeFileSync(dest+'.tmp',payload);fs.renameSync(dest+'.tmp',dest);}
 const count=rows.filter(x=>x.range).length;totals.records+=rows.length;totals.candidates+=count;totals.expanded+=rows.length-count;totals.books++;files.push({file,sha256:sha256(payload),records:rows.length,candidates:count});console.error('BOOK '+book+' '+count+'/'+rows.length+' '+totals.books+'/'+nav.books.length);
}
lock(hist,BASE);lock(kjv,KJV);
const manifest=JSON.stringify({schema_version:'1.0.0',status:'STAGED_NOT_INSTALLED',source_commit:BASE,reference_commit:KJV,reader_helper_sha256:sha256(helpers),algorithm:'curve-35-v1',totals,files},null,2)+'\n';fs.writeFileSync(path.join(root,'manifest.json.tmp'),manifest);fs.renameSync(path.join(root,'manifest.json.tmp'),path.join(root,'manifest.json'));console.log(manifest);
