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
 const opening=[];for(let k=0;k<vs.length;k++){const v=vs[k];if(v.length<10)continue;const i=s.indexOf(v);if(i>=0&&i<=100&&edge(i))opening.push({i,k,score:1});}
 if(!opening.length){for(let k=Math.max(0,input.indexed_from-input.from-2);k<=Math.min(vs.length-1,input.indexed_from-input.from+2);k++){const v=vs[k];if(v.length<20)continue;for(let i=0;i<=Math.min(100,s.length-v.length);i++){if(!edge(i))continue;const score=1-distance(v,s.slice(i,i+v.length))/v.length;if(score>=.85)opening.push({i,k,score});}}}
 if(!opening.length)return {status:'NO_OPENING_MATCH',diagnostic:false};
 opening.sort((a,b)=>b.score-a.score||a.i-b.i);const start=opening[0],v=vs.slice(start.k).join('');
 let common=0;while(common<v.length&&start.i+common<s.length&&v[common]===s[start.i+common])common++;
 const candidates=[];let base=0;for(let k=start.k;k<vs.length&&base<common;k++){const verse=vs[k];const n=Math.min(verse.length,common-base);if(n>=Math.min(20,verse.length)){let len=n;while(len>=Math.min(20,verse.length)&&!edge(start.i+base+len))len--;if(len>=Math.min(20,verse.length))candidates.push({k,n:len,i:start.i+base+len});}base+=verse.length;}
 // Only the longest three aligned endpoints; no exhaustive fuzzy scan.
 for(const c of candidates.reverse().slice(0,3)){const tail=vs[c.k].slice(0,c.n);if(c.i+c.n>s.length)continue;const after=1-distance(tail,s.slice(c.i,c.i+c.n))/c.n,drop=1-after;if(drop+1e-12<.7)continue;let end=t[c.i-1].end;end+=input.readerText.slice(end).match(/^[.,;:!?—–”’"')\]]*/u)[0].length;return {status:'REVIEW_ONLY',opening:start,best:{start:t[start.i].end-1,end,detected_from:input.from+start.k,verse:input.from+c.k,letters:c.n,full_verse:c.n===vs[c.k].length,score:1,after,drop,prefix:1},alternatives:[],diagnostic:!input.protectedScope&&!input.projectionOverride};}
 const ends=new Set([input.indexed_to-input.from-1,input.indexed_to-input.from,input.indexed_to-input.from+1]);base=0;const hits=[];
 for(let k=start.k;k<vs.length;k++){const verse=vs[k],offset=base;base+=verse.length;if(!ends.has(k)&&!(offset<=common&&common<=base))continue;if(verse.length<20||base>s.length-start.i+12)continue;
 const n=verse.length,expected=start.i+base;for(let i=Math.max(start.i+1,expected-8);i<=Math.min(s.length-n,expected+8);i++){if(!edge(i))continue;let score=0;for(let delta=-2;delta<=2;delta++){const j=i-n+delta;if(j<start.i)continue;score=Math.max(score,1-distance(verse,s.slice(j,i))/n);}if(score<.7)continue;const after=1-distance(verse,s.slice(i,i+n))/n,drop=score-after;if(drop+1e-12<.7)continue;const ref=v.slice(0,base),obs=s.slice(start.i,i);let prefix;if(ref.length<=512){prefix=1-distance(ref,obs)/Math.max(ref.length,obs.length);}else{let matched=0,total=0;for(let j=0;j+12<=ref.length;j+=24){total++;const at=obs.indexOf(ref.slice(j,j+12),Math.max(0,j-8));if(at>=0&&at<=j+8)matched++;}prefix=matched/total;}if(prefix<.75)continue;hits.push({i,k,n,score,after,drop,prefix});}}
 hits.sort((a,b)=>b.prefix-a.prefix||b.score-a.score||b.i-a.i);const c=hits[0];if(c){let end=t[c.i-1].end;end+=input.readerText.slice(end).match(/^[.,;:!?—–”’"')\]]*/u)[0].length;return {status:'FUZZY_REVIEW_ONLY',opening:start,best:{start:t[start.i].end-1,end,detected_from:input.from+start.k,verse:input.from+c.k,letters:c.n,full_verse:true,score:c.score,after:c.after,drop:c.drop,prefix:c.prefix},alternatives:[],diagnostic:!input.protectedScope&&!input.projectionOverride};}
 return {status:'NO_QUALIFYING_DROP',opening:start,diagnostic:false};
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


const m=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8')),all=[];
for(const f of m.files){const bytes=fs.readFileSync(path.join(out,f.file));if(sha256(bytes)!==f.sha256)throw Error('checksum '+f.file);const d=JSON.parse(bytes);if(d.rows.length!==f.records||d.rows.filter(r=>r.range).length!==f.candidates)throw Error('count '+f.file);all.push(...d.rows);}
if(m.files.length!==66||all.length!==4250||new Set(all.map(r=>r.id)).size!==all.length||all.filter(r=>r.range).length!==4209)throw Error('inventory mismatch');
const picked=[],used=new Set();function pick(pool,n,label){const sorted=pool.filter(r=>!used.has(r.id)).sort((a,b)=>sha256('audit-v1:'+a.id).localeCompare(sha256('audit-v1:'+b.id)));if(sorted.length<n)throw Error('sample shortage '+label);for(const r of sorted.slice(0,n)){used.add(r.id);picked.push({r,label});}}
pick(all.filter(r=>r.range),30,'random');pick(all.filter(r=>r.range&&r.range.end-r.range.start>=3000),10,'long');pick(all.filter(r=>r.range&&(r.status==='FUZZY_REVIEW_ONLY'||!r.range.full_verse)),5,'fuzzy_or_partial');pick(all.filter(r=>!r.range),5,'expanded');
for(const {r,label} of picked){const f=read(hist,r.source_path),d=JSON.parse(f.content),e=d.entries.find(x=>x.entry_id===r.id),pf=read(hist,'api/v3/navigation-coverage/v1/intro-projection/v1/'+d.book_id+'.json');if(!e||f.blob!==r.source_blob||pf.blob!==r.projection_blob||e.source_record_sha256!==r.source_record_sha256)throw Error('source mismatch '+r.id);let s;try{s=reader.historicalProjectedVerse(d,e,JSON.parse(pf.content)).trim()}catch(err){if(r.range||r.status!=='DOM_FALLBACK_REQUIRED')throw err;}
const q=r.range;if(q&&(sha256(s)!==r.reader_sha256||s.length!==r.reader_length||q.start<0||q.end>s.length||q.start>=q.end||sha256(s.slice(q.start,q.end))!==q.slice_sha256))throw Error('range mismatch '+r.id);
const refs=fs.readdirSync(path.join(kjv,'data/kjv1769'));let bible;for(const folder of refs){const p='data/kjv1769/'+folder+'/chapters/'+String(r.chapter).padStart(2,'0')+'.json';if(!fs.existsSync(path.join(kjv,p)))continue;const x=JSON.parse(fs.readFileSync(path.join(kjv,p),'utf8'));if(x.book_code===d.book_id){if(read(kjv,p).blob!==r.reference_blob)throw Error('reference mismatch '+r.id);bible=x;break;}}if(!bible)throw Error('missing reference '+r.id);
const curves=[];if(s&&bible){const t=letters(s),obs=t.map(x=>x.ch).join(''),vs=bible.verses.map(v=>letters(v.spans.map(x=>x.text).join('')).map(x=>x.ch).join(''));const k0=Math.max(0,r.indexed_from-2),k1=Math.min(vs.length-1,r.indexed_from);let opening;for(let k=k0;k<=k1;k++){const v=vs[k];if(!v)continue;for(let i=0;i<=Math.min(100,obs.length-v.length);i++){if(i&&t[i].end===t[i-1].end+1)continue;const score=1-distance(v,obs.slice(i,i+v.length))/v.length;if(score>=.10&&(!opening||score>opening.score||score===opening.score&&i<opening.i))opening={k,i,score};}}if(opening){let pos=opening.i;const points=[];for(let k=opening.k;k<Math.min(vs.length,r.indexed_to+1);k++){const v=vs[k];if(!v)continue;let best;for(let delta=-Math.min(12,Math.ceil(v.length*.15));delta<=Math.min(12,Math.ceil(v.length*.15));delta++){const end=pos+v.length+delta;if(end<=pos||end>obs.length||end<t.length&&t[end].end===t[end-1].end+1)continue;const score=1-distance(v,obs.slice(pos,end))/Math.max(v.length,end-pos);if(!best||score>best.score)best={end,score};}if(!best)break;const after=1-distance(v,obs.slice(best.end,best.end+v.length))/v.length;points.push({verse:k+1,score:best.score,after,end:t[best.end-1].end});pos=best.end;if(best.score<.10)break;}for(const threshold of [.20,.21,.22,.23,.24,.25,.26,.27,.28,.29,.30,.40,.51,.60]){const eligible=points.filter((p,i)=>p.score>=threshold&&1-p.after>=threshold&&(!points[i+1]||points[i+1].score<threshold));const hit=eligible.at(-1);if(hit){const suffix=s.slice(hit.end);const punct=suffix.match(/^\s*[.!?;:—–,]+[\s"'”’)]*/u);hit.raw_end=hit.end;hit.end+=punct?.[0].length??0;hit.next_capital=/^[A-Z]/.test(s.slice(hit.end));}curves.push({threshold,opening,points,hit,tail:hit?s.slice(Math.max(0,hit.end-100),hit.end):null,after:hit?s.slice(hit.end,hit.end+180):null});}}}
console.log(JSON.stringify({curves,label,id:r.id,status:r.status,headings:r.headings,range:q,visible_prefix:q?s.slice(0,q.start):null,compacted_tail:q?s.slice(Math.max(q.start,q.end-350),q.end):null,visible_after:q?s.slice(q.end,q.end+450):s?.slice(0,450),compacted_start:q?s.slice(q.start,q.start+250):null,reference_start:q?bible.verses.find(v=>v.verse===q.detected_from)?.spans.map(x=>x.text).join(''):null,reference_end:q?bible.verses.find(v=>v.verse===q.verse)?.spans.map(x=>x.text).join(''):null}));}
console.log('TECHNICAL CHECKS PASS: 66 checksums, 50 source samples; human boundary review pending');
