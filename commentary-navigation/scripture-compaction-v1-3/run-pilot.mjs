#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {classify,sha256,VERSION,proveSeparatedTitle,REGISTRY_SHA256} from './opening-scripture-v1-3.mjs';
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
const manifest=JSON.parse(fs.readFileSync(new URL('./pilot-manifest.json',import.meta.url),'utf8'));
// Select from live manifest paths and actual verse routes, not arbitrary files.
const nav=JSON.parse(read(hist,'api/v3/navigation-coverage/v1/manifest.json').content);
const bibleBooks=JSON.parse(read(kjv,'data/kjv1769/books.json').content).books;
if(nav.books.length!==66||bibleBooks.length!==66)throw Error('book manifest shape');
const excluded=new Set(manifest.cases.map(c=>c.id)),pool=new Map(),selectionIssues=[];
const seed=manifest.sample_policy.seed,rank=id=>sha256(seed+'|'+id);
for(const book of nav.books){
 const bk=bibleBooks.find(b=>b.code===book),snap=nav.chapter_snapshots[book];
 if(!bk||!snap)throw Error('missing book mapping '+book);
 const prefix='api/v3/snapshots/'+snap;
 const projection=JSON.parse(read(hist,'api/v3/navigation-coverage/v1/intro-projection/v1/'+book+'.json').content);
 if(projection.book_id!==book)throw Error('projection book mismatch '+book);
 for(let chapter=1;chapter<=bk.chapter_count;chapter++){
  const p=prefix+'/authors/matthew-henry/'+book+'/'+chapter+'.json';
  const d=JSON.parse(read(hist,p).content);
  const idx=JSON.parse(read(hist,prefix+'/index/'+book+'/'+chapter+'.json').content);
  if(d.author_id!=='matthew-henry'||d.canonical_chapter!==book+'.'+chapter||idx.canonical_chapter!==book+'.'+chapter||d.snapshot_id!==snap||idx.snapshot_id!==snap)throw Error('chapter identity mismatch '+p);
  const routed=new Set(Object.values(idx.verse_routes).flatMap(ar=>ar['matthew-henry']??[]));
  for(const i of routed){
   const e=d.entries[i];if(!e)throw Error('invalid verse route '+p);
   if(e.reader_visible===false||!e.entry_id||!e.source_record_sha256||excluded.has(e.entry_id))continue;
   const w=warnings.length;let s;
   try{s=reader.historicalProjectedVerse(d,e,projection).trim();}catch(err){selectionIssues.push({id:e.entry_id,path:p,reason:'reader unavailable'});continue;}
   if(warnings.length!==w){selectionIssues.push({id:e.entry_id,path:p,reason:'reader projection fallback'});continue;}
   if(!s)continue;
   const osis=e.reader_content_osis??e.content_osis??'';
   const c={id:e.entry_id,book,chapter,slug:bk.slug,path:p,reader_hash:sha256(s),sample:'fresh_stratified',length:s.length,band:s.length<1500?'short':s.length<3000?'medium':s.length<8000?'long':'very_long',testament:bk.order<=39?'OT':'NT',signals:{no_marker:!/<hi type="super">\d+<\/hi>/.test(osis),single_verse:e.start_verse===e.end_verse,small_caps:/<hi type="small-caps">(?:Lord|God)<\/hi>/.test(osis),front_matter:e.front_matter_separated===true||!!projection.reader_overrides?.[e.entry_id]},rank:rank(e.entry_id)};
   const prior=pool.get(c.id);if(prior){if(prior.reader_hash!==c.reader_hash){selectionIssues.push({id:c.id,path:p,reason:'duplicate reader identity conflict'});pool.delete(c.id);excluded.add(c.id)}continue;}pool.set(c.id,c);
  }
 }
}
const sorted=[...pool.values()].filter(c=>c.band!=='short').sort((a,b)=>a.rank.localeCompare(b.rank)||a.id.localeCompare(b.id)),chosen=new Map();
for(const [band,target] of Object.entries(manifest.sample_policy.targets)){
 const eligible=sorted.filter(c=>c.band===band),group=new Map();
 for(const t of ['OT','NT']){const x=eligible.find(c=>c.testament===t);if(x)group.set(x.id,{...x,selection:band+'_'+t});}
 for(const c of eligible){if(group.size>=target)break;if(!group.has(c.id))group.set(c.id,{...c,selection:band+'_rank'});}
 if(group.size!==target)throw Error('insufficient length-band sample '+band);
 for(const [id,c] of group)chosen.set(id,{...c,sample:'fresh_long_holdout'});
}
const selection=[...chosen.values()];
if(manifest.cases.length!==173||manifest.cases.filter(c=>c.expected).length!==135||selection.length!==200)throw Error('sample size');
const rows=[],keys=new Set();
for(const c of [...manifest.cases,...selection]){
 const key='matthew-henry|'+c.id;if(keys.has(key))throw Error('duplicate case');keys.add(key);
 const f=read(hist,c.path),d=JSON.parse(f.content),e=d.entries.find(x=>x.entry_id===c.id);
 if(!e||d.author_id!=='matthew-henry'||d.canonical_chapter!==`${c.book}.${c.chapter}`||e.reader_visible===false||!e.source_record_sha256)throw Error('source identity mismatch: '+c.id);
 if(c.source_blob&&f.blob!==c.source_blob)throw Error('prior source blob mismatch');
 const projectionPath=`api/v3/navigation-coverage/v1/intro-projection/v1/${c.book}.json`,pf=read(hist,projectionPath),projection=JSON.parse(pf.content);
 if(projection.book_id!==c.book)throw Error('projection book mismatch');
 const n=warnings.length,s=reader.historicalProjectedVerse(d,e,projection).trim();if(warnings.length!==n)throw Error('reader fallback: '+c.id);
 const slug=bibleBooks.find(b=>b.code===c.book)?.slug;if(!slug)throw Error('missing KJV slug'); const bp=`data/kjv1769/${slug}/chapters/${String(c.chapter).padStart(2,'0')}.json`,bf=read(kjv,bp);
 if(c.reference_blob&&bf.blob!==c.reference_blob)throw Error('prior reference blob mismatch');
 const osis=e.reader_content_osis??e.content_osis; const separatedTitleProof=proveSeparatedTitle(d,e,osis); const input={separatedTitleProof,author:'matthew-henry',entryId:c.id,readerText:s,osis:e.reader_content_osis??e.content_osis,book:c.book,chapter:c.chapter,from:e.start_verse,to:e.end_verse,bible:JSON.parse(bf.content),sourceHash:e.source_record_sha256,readerHash:c.reader_hash,protectedScope:!['verse_commentary','passage_commentary'].includes(e.commentary_kind),projectionOverride:!!projection.reader_overrides?.[e.entry_id]};
 const result=classify(input); if(c.id.includes('GEN.19.24-25')&&result.collapse_candidate)throw Error('interwoven fixture accepted');if(JSON.stringify(result)!==JSON.stringify(classify(input)))throw Error('unstable replay');
 if(c.expected){const q=result.range;if(!q||q.start!==c.expected.start||q.end!==c.expected.end||q.slice_sha256!==c.expected.slice_sha256)throw Error('prior quotation regression: '+c.id);}
 rows.push({...result,prior_classification:c.prior_classification??null,owner_fixture:c.owner_fixture??false,sample:c.sample,selection:c.selection??null,book:c.book,chapter:c.chapter,length_band:c.band??null,testament:c.testament??null,signals:c.signals??null,source_commit:BASE,source_path:c.path,source_blob:f.blob,source_file_sha256:f.sha256,source_scope:[e.passage_start,e.passage_end],projection_path:projectionPath,projection_blob:pf.blob,reference_commit:KJV,reference_path:bp,reference_blob:bf.blob,reference_file_sha256:bf.sha256});
}
lock(hist,BASE);lock(kjv,KJV);
const counts={};for(const r of rows)counts[r.classification]=(counts[r.classification]??0)+1;
const counts_by_sample=Object.fromEntries([...new Set(rows.map(r=>r.sample))].map(s=>[s,Object.fromEntries([...new Set(rows.filter(r=>r.sample===s).map(r=>r.classification))].map(k=>[k,rows.filter(r=>r.sample===s&&r.classification===k).length]))]));
const payload=JSON.stringify({status:'PILOT_CANDIDATES_ONLY_INDEPENDENT_REVIEW_PENDING',version:VERSION,checkpoint:CHECKPOINT,source_commit:BASE,reference_commit:KJV,reader_helpers_sha256:sha256(helpers),manifest_sha256:sha256(fs.readFileSync(new URL('./pilot-manifest.json',import.meta.url))),prior_run:manifest.prior_run,prior_payload_sha256:manifest.prior_payload_sha256,prior_selection_sha256:manifest.prior_selection_sha256,variant_registry_sha256:REGISTRY_SHA256,selection_policy:manifest.sample_policy,selection_sha256:sha256(JSON.stringify(selection)),selection_pool_count:pool.size,selection_issues:selectionIssues,counts,counts_by_sample,rows},null,2)+'\n';
if(fs.existsSync(out)){if(fs.readFileSync(out,'utf8')!==payload)throw Error('existing result differs; preserve prior output');console.log('PASS identical restart');}else{fs.mkdirSync(path.dirname(out),{recursive:true});const temp=out+'.tmp-'+process.pid;fs.writeFileSync(temp,payload,{flag:'wx'});fs.linkSync(temp,out);fs.unlinkSync(temp);console.log('Pilot candidates saved; no acceptance or production integration.');}
console.log(counts);
