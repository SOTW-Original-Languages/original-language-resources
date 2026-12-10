#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

function letters(s){const a=[];for(const m of s.matchAll(/\p{L}/gu)){for(const ch of m[0].toLowerCase())a.push({ch,end:m.index+m[0].length});}return a}
function distance(a,b){let p=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let q=[i];for(let j=1;j<=b.length;j++)q[j]=Math.min(q[j-1]+1,p[j]+1,p[j-1]+(a[i-1]!==b[j-1]));p=q}return p[b.length]}
function recover(input){
 const t=letters(input.readerText),s=t.map(x=>x.ch).join(''),vs=input.verses.map(v=>letters(v).map(x=>x.ch).join(''));
 const edge=i=>i===0||i===t.length||t[i].end!==t[i-1].end+1;
 const opening=[];for(let k=0;k<vs.length;k++){const v=vs[k];if(!v)continue;let i=s.indexOf(v);while(i>=0&&i<=100){if(edge(i))opening.push({i,k,score:1});i=s.indexOf(v,i+1)}}
 if(!opening.length){for(let k=0;k<vs.length;k++){const v=vs[k];if(!v)continue;for(let i=0;i<=Math.min(100,s.length-v.length);i++){if(!edge(i))continue;const score=1-distance(v,s.slice(i,i+v.length))/v.length;if(score>=.7)opening.push({i,k,score})}}}
 opening.sort((a,b)=>b.score-a.score||a.i-b.i);const start=opening[0];if(!start)return {status:'NO_OPENING_MATCH',diagnostic:false};
 const v=vs.slice(start.k).join(''),hits=[];let common=0;while(common<v.length&&start.i+common<s.length&&v[common]===s[start.i+common])common++;
 let cumulative=0;
 for(let k=start.k;k<vs.length;k++){const verse=vs[k];if(!verse.length)continue;
 for(let n=verse.length;n>=Math.min(20,verse.length);n--){const len=cumulative+n,i=start.i+len;if(i+n>s.length||!edge(i)||len>common)continue;const tail=verse.slice(0,n),after=1-distance(tail,s.slice(i,i+n))/n,drop=1-after;if(drop+1e-12>=.7)hits.push({end:t[i-1].end,verse:input.from+k,letters:n,full_verse:n===verse.length,score:1,after,drop,prefix:1});}
 cumulative+=verse.length;if(cumulative>common)break;
 }
 // Fuzzy fallback: one semi-global edit-distance scan per verse, not per substring/prefix.
 if(!hits.length){let cumulative=0;for(let k=start.k;k<vs.length;k++){const verse=vs[k],base=cumulative;cumulative+=verse.length;if(!verse.length)continue;if(base>s.length-start.i+100)break;
 const expected=start.i+base,lo=Math.max(start.i,expected-Math.ceil(base*.15)-12),hi=Math.min(s.length,expected+verse.length+Math.ceil(cumulative*.15)+12),window=s.slice(lo,hi);
 let prev=new Uint32Array(window.length+1);
 for(let n=1;n<=verse.length;n++){const cur=new Uint32Array(window.length+1);cur[0]=n;for(let j=1;j<=window.length;j++)cur[j]=Math.min(cur[j-1]+1,prev[j]+1,prev[j-1]+(verse[n-1]!==window[j-1]));prev=cur;if(n<Math.min(20,verse.length))continue;
 for(let j=1;j<=window.length;j++){const i=lo+j;if(!edge(i)||i+n>s.length||Math.abs(i-(expected+n))>Math.ceil((base+n)*.15)+12)continue;const score=1-cur[j]/n;if(score<.7)continue;const tail=verse.slice(0,n),after=1-distance(tail,s.slice(i,i+n))/n,drop=score-after;if(drop+1e-12<.7)continue;const ref=v.slice(0,base+n),obs=s.slice(start.i,i);const prefix=ref===obs?1:1-distance(ref,obs)/Math.max(ref.length,obs.length);if(prefix>=.85)hits.push({end:t[i-1].end,verse:input.from+k,letters:n,full_verse:n===verse.length,score,after,drop,prefix});}
 }
 }}
 hits.sort((a,b)=>b.prefix-a.prefix||b.score-a.score||b.end-a.end||b.drop-a.drop);const best=hits[0];if(best){best.end+=input.readerText.slice(best.end).match(/^[.,;:!?—–”’"')\]]*/u)[0].length;best.start=t[start.i].end-1;best.detected_from=input.from+start.k;best.reconstruction_ok=true;best.context=input.readerText.slice(Math.max(0,best.end-100),best.end+100);}
 return {status:'REVIEW_ONLY',opening:start,best:best??null,alternatives:hits.filter(h=>best&&h.end!==best.end).slice(0,5),diagnostic:!!best&&!input.protectedScope&&!input.projectionOverride};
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
if(fs.existsSync(out)&&!fs.lstatSync(out).isFile())throw Error('existing output is not regular file');
const cache=new Map();
function read(root,p){const key=root+'|'+p;if(!cache.has(key)){const full=path.resolve(root,p);if(outside(full,root)||!fs.realpathSync(full).startsWith(root+path.sep))throw Error('unsafe source path');const b=fs.readFileSync(full),blob=createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');if(blob!==git(root,'rev-parse','HEAD:'+p))throw Error('source bytes changed: '+p);cache.set(key,{content:b.toString('utf8'),blob,sha256:sha256(b)});}return cache.get(key)}
// Identical helper extraction boundaries used in Checkpoint 09A census/replay.
function extractHelpers(html){const take=(a,b)=>{const i=html.indexOf('function '+a+'('),j=html.indexOf('function '+b+'(',i+1);if(i<0||j<=i)throw Error('Reader helper not found '+a);return html.slice(i,j)};return take('stripOsis','voiceCard')+'\n'+take('historicalProjectionNorm','historicalLoadProjection')+'\n'+take('historicalOriginalSection','historicalProjectedParts')}
const helpers=extractHelpers(read(hist,'mobile-bible-beta/index.html').content);
if(helpers!==extractHelpers(read(hist,'mobile-bible-sotw/index.html').content))throw Error('reader helper parity mismatch');
const warnings=[];const DOMParser=class{parseFromString(){throw Error('DOM fallback not supported in pilot')}};
const reader=new Function('console','DOMParser',helpers+'\nreturn {historicalProjectedVerse};')({warn:(...a)=>warnings.push(a.join(' '))},DOMParser);
const manifestBytes=fs.readFileSync(new URL('./frozen-cases.json',import.meta.url));
const manifest=JSON.parse(manifestBytes),cases=manifest.rows;
if(cases.length!==373||new Set(cases.map(c=>c.id)).size!==373||cases.filter(c=>c.prior).length!==342)throw Error('frozen manifest count mismatch');
if(sha256(helpers)!=='b015b389d4ccf9966cb18d0f0418d1f9277d4e52cd475a5ca84b83cf08a852b0')throw Error('reader helper lock');
const rows=[];
for(const c of cases){
 const f=read(hist,c.source_path),pf=read(hist,c.projection_path),bf=read(kjv,c.reference_path);
 if(f.blob!==c.source_blob||pf.blob!==c.projection_blob||bf.blob!==c.reference_blob)throw Error('prior source blob mismatch '+c.id);
 const d=JSON.parse(f.content),projection=JSON.parse(pf.content),bible=JSON.parse(bf.content);
 const e=d.entries.find(x=>x.entry_id===c.id);
 if(!e||e.reader_visible===false||e.source_record_sha256!==c.source_record_sha256||d.author_id!=='matthew-henry'||d.canonical_chapter!==c.book+'.'+c.chapter||projection.book_id!==c.book)throw Error('source identity mismatch '+c.id);
 const n=warnings.length,s=reader.historicalProjectedVerse(d,e,projection).trim();
 if(n!==warnings.length||sha256(s)!==c.reader_hash)throw Error('reader hash mismatch '+c.id);
 if(c.prior&&sha256(s.slice(c.prior.start,c.prior.end))!==c.prior.slice_sha256)throw Error('prior range hash mismatch '+c.id);
 if(bible.edition_id!=='KJV1769'||bible.book_code!==c.book||bible.chapter!==c.chapter)throw Error('reference identity mismatch '+c.id);
 const vs=bible.verses.filter(v=>v.verse>=e.start_verse&&v.verse<=e.end_verse);
 if(vs.length!==e.end_verse-e.start_verse+1||vs.some((v,i)=>v.verse!==e.start_verse+i||v.id!==c.book+'.'+c.chapter+'.'+v.verse||!Array.isArray(v.spans)||v.spans.some(x=>typeof x.text!=='string')))throw Error('reference range mismatch '+c.id);
 const input={readerText:s,osis:e.reader_content_osis??e.content_osis,from:bible.verses[0].verse,to:bible.verses.at(-1).verse,indexed_from:e.start_verse,indexed_to:e.end_verse,verses:bible.verses.map(v=>v.spans.map(x=>x.text).join('')),protectedScope:!['verse_commentary','passage_commentary'].includes(e.commentary_kind),projectionOverride:!!projection.reader_overrides?.[e.entry_id]};
 const result=recover(input);
 const headings=[...input.osis.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map(m=>m[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim());
 const headingSpans=[];let cursor=0;
 for(const heading of headings){const needle=letters(heading).map(x=>x.ch).join('');if(!needle)continue;const tokens=letters(s),norm=tokens.map(x=>x.ch).join(''),at=norm.indexOf(needle,cursor);if(at<0)continue;const start=tokens[at].end-1;let end=tokens[at+needle.length-1].end;end+=s.slice(end).match(/^[.,;:!?—–”’"')\]]*/u)[0].length;headingSpans.push({start,end,text:s.slice(start,end)});cursor=at+needle.length;}
 if(result.best){const q=result.best;for(const h of headingSpans){if(h.start<q.end&&h.end>q.start){if(h.start<=q.start)q.start=h.end;else {result.diagnostic=false;result.status='HEADING_OVERLAP';}}}while(q.start>0&&/\s/u.test(s[q.start-1])&& !headingSpans.some(h=>h.end===q.start))q.start--;const marker=s.slice(0,q.start).match(/\d+\s*$/u);if(marker&&!headingSpans.some(h=>h.end>q.start-marker[0].length))q.start-=marker[0].length;q.reconstruction_ok=s.slice(0,q.start)+s.slice(q.start,q.end)+s.slice(q.end)===s;if(q.start>=q.end)result.diagnostic=false;}
 result.heading_spans=headingSpans;result.heading_count=headings.length; console.error('PROGRESS '+(rows.length+1)+'/373 '+c.id+' '+result.status+' '+result.diagnostic); rows.push({id:c.id,prior:c.prior,prior_classification:c.prior_classification,indexed_from:e.start_verse,indexed_to:e.end_verse,opening: s.slice(0,160),...result});
}
lock(hist,BASE);lock(kjv,KJV);const payload=JSON.stringify({status:'DIAGNOSTIC_ONLY',fresh_count:rows.length,candidates:rows.filter(r=>r.diagnostic).length,rows},null,2)+'\n';if(fs.existsSync(out)){if(fs.readFileSync(out,'utf8')!==payload)throw Error('restart mismatch');}else fs.writeFileSync(out,payload,{flag:'wx'});console.log(payload);
