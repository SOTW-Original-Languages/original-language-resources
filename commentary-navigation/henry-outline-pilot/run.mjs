import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
const root='_pilot_inputs/historical';
const metaRoot='commentary-navigation/henry-compaction-v2';
const manifest=JSON.parse(readFileSync(metaRoot+'/manifest.json','utf8'));
const nav=JSON.parse(readFileSync(root+'/api/v3/navigation-coverage/v1/manifest.json','utf8'));
console.log('Navigation manifest structure',Object.keys(nav),JSON.stringify(nav.books?.GEN||nav.books?.[0]).slice(0,1000));
const cases=[['GEN',1],['GEN',2],['PSA',2],['MAT',2],['2TH',2],['REV',2]];
import {readdirSync} from 'node:fs';
function detect(e,row){
 const osis=e.reader_content_osis||e.content_osis||'',plain=(e.reader_content_plain||e.content_plain||'').trim();
 const masked=osis.replace(/<(reference|title)\b[^>]*>[\s\S]*?<\/\1>/gi,m=>' '.repeat(m.length)).replace(/<hi\b[^>]*type="super"[^>]*>[\s\S]*?<\/hi>/gi,m=>' '.repeat(m.length));
 const q=row?.range;
 const locked=!!(q&&row.reader_sha256===sha(plain)&&row.source_record_sha256===e.source_record_sha256&&Number.isInteger(q.start)&&Number.isInteger(q.end)&&q.start>=0&&q.end>q.start&&q.end<=plain.length&&sha(plain.slice(q.start,q.end))===q.slice_sha256);
 const re=/(?:^|[.!?;:,]\s+|<div\b[^>]*sID="[^"]+"[^>]*>\s*)([IVXLCDM]+\.|\d{1,2}\.|\(\d{1,2}\.?\)|\[\d{1,2}\.?\])\s+(?=(?:<[^>]+>\s*)*[A-Z])/g;
 const candidates=[];let cursor=locked?q.end:0;
 for(const m of masked.matchAll(re)){
 const marker=m[1],offset=m.index+m[0].lastIndexOf(marker);
 const excerpt=osis.slice(offset).replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim().slice(0,65);
 const matches=[];for(let p=plain.indexOf(marker,cursor);p>=0;p=plain.indexOf(marker,p+marker.length)){if(plain.slice(p).replace(/\s+/g,' ').startsWith(excerpt))matches.push(p);}
 const mapped=matches.length===1?matches[0]:null;if(mapped!==null)cursor=mapped+marker.length;
 candidates.push({marker,kind:/^[IVXLCDM]/.test(marker)?'roman':/^\d/.test(marker)?'arabic':'nested',osis_offset:offset,reader_offset:mapped,excerpt,status:locked&&mapped!==null?'REVIEW_ONLY':'UNRESOLVED'});
 }
 return {entry_id:e.entry_id,source_record_sha256:e.source_record_sha256,reader_sha256:sha(plain),osis_sha256:sha(osis),scripture_boundary_verified:locked,candidates};
}
const results=[];
for(const [book,chapter] of cases){
 const file=book+'.json',bytes=readFileSync(metaRoot+'/'+file),m=manifest.files.find(x=>x.file===file);
 if(!m||sha(bytes)!==m.sha256)throw Error('Metadata checksum mismatch '+book);
 const rows=JSON.parse(bytes).rows.filter(x=>x.chapter===chapter);
 if(!rows.length)throw Error('Missing metadata rows '+book+chapter);
 const paths=[...new Set(rows.map(x=>x.source_path))];
 for(const path of paths){
 const data=JSON.parse(readFileSync(root+'/'+path,'utf8'));
 for(const row of rows.filter(x=>x.source_path===path)){
 const e=data.entries.find(x=>x.entry_id===row.id);if(!e)throw Error('Missing entry '+row.id);
 const result=detect(e,row);results.push(result);
 console.log(JSON.stringify(result));
 }
 }
}
mkdirSync('outline-pilot-output',{recursive:true});
writeFileSync('outline-pilot-output/results.json',JSON.stringify({status:'PILOT_REVIEW_ONLY',offset_units:'UTF-16',cases,results},null,2));
console.log('SUMMARY',JSON.stringify({records:results.length,verified_boundaries:results.filter(x=>x.scripture_boundary_verified).length,candidates:results.reduce((n,x)=>n+x.candidates.length,0),mapped:results.reduce((n,x)=>n+x.candidates.filter(y=>y.status==='REVIEW_ONLY').length,0)}));
