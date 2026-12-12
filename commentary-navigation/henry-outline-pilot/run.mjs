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
 // Scan independently of preceding punctuation, then classify the boundary.
 const re=/(?<![\w(.\[])([IVXLCDM]+\.|\d{1,2}\.|\(\d{1,2}\.?\)|\[\d{1,2}\.?\])(?=\s|<)/g;
 const normalize=s=>s.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
 const candidates=[];let cursor=locked?q.end:0;
 for(const m of masked.matchAll(re)){
 const marker=m[1],offset=m.index;
 // Reject markers inside XML tags, and require a plausible prose opening.
 if(masked.lastIndexOf('<',offset)>masked.lastIndexOf('>',offset))continue;
 const after=osis.slice(offset+marker.length).replace(/<[^>]+>/g,'').trimStart();
 if(!/^[A-Z]/.test(after))continue;
 const before=osis.slice(0,offset).replace(/<[^>]+>/g,'').trimEnd();
 const paragraph=/<div\b[^>]*sID="[^"]+"[^>]*>\s*(?:<[^>]+>\s*)*$/.test(osis.slice(0,offset));
 const boundary=paragraph?'paragraph':/[.!?;:,—–]$/.test(before)?'punctuation':'inline';
 const excerpt=osis.slice(offset).replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim().slice(0,100);
 const anchor=normalize(after).slice(0,40);
 const matches=[];
 for(let p=plain.indexOf(marker,cursor);p>=0;p=plain.indexOf(marker,p+marker.length)){
 if(p>0&&/[\w(.\[]/.test(plain[p-1]))continue;
 if(anchor.length>=15&&normalize(plain.slice(p+marker.length,p+marker.length+250)).startsWith(anchor))matches.push(p);
 }
 const mapped=matches.length===1?matches[0]:null;
 if(mapped!==null)cursor=mapped+marker.length;
 candidates.push({marker,kind:/^[IVXLCDM]/.test(marker)?'roman':/^\d/.test(marker)?'arabic':marker.startsWith('(')?'parenthesized':'bracketed',boundary,osis_offset:offset,reader_offset:mapped,excerpt,status:locked&&mapped!==null?'REVIEW_ONLY':'UNRESOLVED',mapping_matches:matches.length});
 }

 // Keep detection and rendering eligibility separate. Never promote unmatched front matter.
 const stack=[];const rank={roman:0,arabic:1,parenthesized:2,bracketed:3};
 const numeral=m=>{const s=m.replace(/[^IVXLCDM0-9]/g,'');if(/^\d+$/.test(s))return Number(s);const v={I:1,V:5,X:10,L:50,C:100,D:500,M:1000};return [...s].reduce((n,c,i)=>n+(v[c]<(v[s[i+1]]||0)?-v[c]:v[c]),0);};
 for(const c of candidates){
 c.mapping_status=c.reader_offset!==null?'MAPPED':'UNMAPPED';
 c.scope=c.reader_offset===null?'UNRESOLVED_SOURCE_SCOPE':locked?'VERIFIED_PASSAGE':'BOUNDARY_UNVERIFIED';
 c.render_eligible=false;
 c.hierarchy=null;
 if(c.reader_offset===null)continue;
 const n=numeral(c.marker),r=rank[c.kind];
 // Sequence-aware tentative stack: a continuing sibling closes descendants;
 // a restarted numbering series may open a deeper level.
 let sibling=-1;
 for(let i=stack.length-1;i>=0;i--)if(stack[i].kind===c.kind&&stack[i].n+1===n){sibling=i;break;}
 let confidence='TENTATIVE';
 if(sibling>=0){stack.length=sibling;confidence='SEQUENCE_CONTINUATION';}
 else if(n===1){
  if(c.kind==='roman')stack.length=0;
  else if(stack.length&&r<=stack.at(-1).rank)confidence='AMBIGUOUS_RESTART';
 }else{confidence='UNRESOLVED_SEQUENCE';}
 const parent=stack.at(-1);
 c.hierarchy={depth:stack.length,parent_osis_offset:parent?.offset??null,sequence:n,confidence};
 stack.push({kind:c.kind,n,rank:r,offset:c.osis_offset});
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
console.log('SUMMARY',JSON.stringify({reader_mapped:results.reduce((n,x)=>n+x.candidates.filter(y=>y.mapping_status==='MAPPED').length,0),boundary_unverified_mapped:results.reduce((n,x)=>n+x.candidates.filter(y=>y.scope==='BOUNDARY_UNVERIFIED').length,0),unmapped_scope:results.reduce((n,x)=>n+x.candidates.filter(y=>y.scope==='UNRESOLVED_SOURCE_SCOPE').length,0),hierarchy_ambiguous:results.reduce((n,x)=>n+x.candidates.filter(y=>y.hierarchy&&['AMBIGUOUS_RESTART','UNRESOLVED_SEQUENCE'].includes(y.hierarchy.confidence)).length,0),records:results.length,verified_boundaries:results.filter(x=>x.scripture_boundary_verified).length,candidates:results.reduce((n,x)=>n+x.candidates.length,0),mapped:results.reduce((n,x)=>n+x.candidates.filter(y=>y.status==='REVIEW_ONLY').length,0)}));
