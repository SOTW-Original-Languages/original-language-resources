#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {detect,VERSION,FLOORS} from './word-boundary.mjs';
import {detect as detectV20} from './sentence-boundary.mjs';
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
 const input={readerText:s,osis:e.reader_content_osis??e.content_osis,from:e.start_verse,to:e.end_verse,verses:vs.map(v=>v.spans.map(x=>x.text).join('')),protectedScope:!['verse_commentary','passage_commentary'].includes(e.commentary_kind),projectionOverride:!!projection.reader_overrides?.[e.entry_id]};
 const result=detect(input);
 const priorV20=detectV20(input);
 result.v20_comparison=Object.fromEntries(FLOORS.map(f=>[f,{status:priorV20.thresholds[f].status,end:priorV20.thresholds[f].end??null,new_end:result.thresholds[f].end??null}]));
 if(JSON.stringify({...result,v20_comparison:undefined})!==JSON.stringify(detect(input)))throw Error('unstable detection '+c.id);
 const thresholds=Object.fromEntries(FLOORS.map(f=>{
  const r=result.thresholds[f];if(r.end!==undefined){
   if(!Number.isInteger(r.end)||r.end<1||r.end>=s.length||s.slice(0,r.end)+s.slice(r.end)!==s)throw Error('invalid seam '+c.id);
   return [f,{...r,prefix_sha256:sha256(s.slice(0,r.end)),suffix_sha256:sha256(s.slice(r.end)),comparison:c.prior?(r.end===c.prior.end?'prior_end_agrees':'prior_end_differs'):'no_prior_candidate'}];
  }return [f,r];
 }));
 rows.push({id:c.id,book:c.book,chapter:c.chapter,sample:c.sample,length_band:c.length_band??(s.length<1500?'short':s.length<3000?'medium':s.length<8000?'long':'very_long'),reader_hash:c.reader_hash,source_record_sha256:c.source_record_sha256,source_blob:c.source_blob,projection_blob:c.projection_blob,reference_blob:c.reference_blob,from:e.start_verse,to:e.end_verse,reader_utf16:s.length,prior:c.prior,prior_classification:c.prior_classification,...result,thresholds});
}
lock(hist,BASE);lock(kjv,KJV);
function summarize(rs,f){
 const yes=rs.filter(r=>r.thresholds[f].status==='SEAM_CANDIDATE'),prev=rs.filter(r=>r.prior);
 return {records:rs.length,prior_candidates:prev.length,candidates:yes.length,uncertain:rs.length-yes.length,prior_end_agrees:yes.filter(r=>r.thresholds[f].comparison==='prior_end_agrees').length,prior_end_differs:yes.filter(r=>r.thresholds[f].comparison==='prior_end_differs').length,no_prior_candidate:yes.filter(r=>!r.prior).length,prior_candidate_now_uncertain:prev.filter(r=>r.thresholds[f].status!=='SEAM_CANDIDATE').length,source_first_paragraph_word_match:yes.filter(r=>r.thresholds[f].source_first_paragraph_word_match).length,known_interwoven_candidate:yes.filter(r=>r.prior_classification==='INTERWOVEN_OR_LATER').length};
}
const summaries=Object.fromEntries(FLOORS.map(f=>[f,{all:summarize(rows,f),by_length:Object.fromEntries(['short','medium','long','very_long'].map(b=>[b,summarize(rows.filter(r=>r.length_band===b),f)]))}]));
const payload=JSON.stringify({status:'EXPERIMENTAL_SEAMS_ONLY_NOT_COMPACTION_OR_ACCEPTANCE',version:VERSION,source_commit:BASE,reference_commit:KJV,checkpoint:CHECKPOINT,reader_helpers_sha256:sha256(helpers),frozen_manifest_sha256:sha256(manifestBytes),prior_run:manifest.prior_run,prior_payload_sha256:manifest.prior_payload_sha256,selection_sha256:manifest.selection_sha256,thresholds:FLOORS,summaries,rows},null,2)+'\n';
if(fs.existsSync(out)){if(fs.readFileSync(out,'utf8')!==payload)throw Error('existing result differs; preserve prior output');console.log('PASS identical restart');}else{fs.mkdirSync(path.dirname(out),{recursive:true});const temp=out+'.tmp-'+process.pid;fs.writeFileSync(temp,payload,{flag:'wx'});fs.linkSync(temp,out);fs.unlinkSync(temp);console.log('Diagnostic seams saved; no accepted compaction.');}
console.log(JSON.stringify(summaries));
