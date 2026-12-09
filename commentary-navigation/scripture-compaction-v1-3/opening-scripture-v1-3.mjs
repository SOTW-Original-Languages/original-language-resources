import fs from 'node:fs';
import {classify as exact,normalize,sha256,proveSeparatedTitle} from '../scripture-compaction-v1-2/opening-scripture-v1-2.mjs';
export {sha256,proveSeparatedTitle};
export const VERSION='opening-scripture-v1.3.0';
const registryBytes=fs.readFileSync(new URL('./variant-registry.json',import.meta.url));
export const REGISTRY_SHA256=sha256(registryBytes);
const reg=JSON.parse(registryBytes);
if(reg.variants.length!==26||reg.author!=='matthew-henry')throw Error('registry identity');
const tokens=s=>[...s.matchAll(/\s+|[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*|[^\s]/gu)].map(m=>({v:m[0],start:m.index,end:m.index+m[0].length}));
const eq=(a,i,b)=>b.every((v,j)=>a[i+j]?.v===v);
const rules=reg.variants.map(r=>({...r,a:tokens(r.henry).map(t=>t.v),b:tokens(r.kjv).map(t=>t.v)}));
const next=(a,i)=>a.slice(i).find(t=>t.v!==' ')?.v;
function align(source,verses,scope){
 const a=tokens(source),used=[],bounds=[];let i=0;
 for(const v of verses){
  const ref=v.verse+' '+normalize(v.spans.map(x=>x.text).join('')),b=tokens(ref);let j=0;
  if(a[i]?.v!==String(v.verse))return null;
  const start=a[i].start;
  while(j<b.length){
   if(a[i]?.v===b[j].v){i++;j++;continue;}
   const r=rules.find(r=>eq(a,i,r.a)&&eq(b,j,r.b)&&
    (r.id!=='article_a_an'||(reg.article_following_words.includes(next(a,i+r.a.length))&&(next(a,i+r.a.length)===next(b,j+r.b.length)||next(a,i+r.a.length)==='heretic'&&next(b,j+r.b.length)==='heretick')))&&
    (r.id!=='mount_caps'||next(a,i+r.a.length)==='Sinai'&&next(b,j+r.b.length)==='Sinai')&&
    (r.id!=='but_brackets'||v.id==='1JN.2.23')&&(r.id!=='borne_born'||v.id==='GEN.21.9'));
   if(!r)return null;
   used.push({rule_id:r.id,category:r.category,verse:v.id,source_normalized_start:a[i].start,source_normalized_end:a[i+r.a.length-1].end,comparison_form:source.slice(a[i].start,a[i+r.a.length-1].end),reference_form:r.kjv,previously_observed_scope:r.evidence_scopes.includes(scope)});
   i+=r.a.length;j+=r.b.length;
  }
  bounds.push({reference:v.id,start,end:a[i-1].end,reference_normalized_sha256:sha256(ref)});
  if(v!==verses.at(-1)){if(a[i]?.v!==' ')return null;i++;}
 }
 return i===a.length?{used,bounds}:null;
}
function mapped(s) {
  let text='', ends=[], pending=-1;
  for(let i=0;i<s.length;i++) {
    let c=s[i]; if(c==='¶') continue;
    if(/\s/u.test(c)){if(text)pending=i+1;continue;}
    if(pending>=0){text+=' ';ends.push(pending);pending=-1;}
    text+=/[‘’]/.test(c)?"'":c;ends.push(i+1);
  }
  const keep=[...text.split('').keys()].filter(i=>!(text[i]===' '&&(/[,. ;:!?)]/.test(text[i+1]??'')&&text[i+1]!==' '||text[i-1]==='(')));
  return {text:keep.map(i=>text[i]).join(''),ends:keep.map(i=>ends[i])};
}

const plain=x=>x.replace(/<hi type="super">\s*<\/hi>/g,'').replace(/<hi type="super">(\d+)<\/hi>/g,'$1').replace(/<hi type="(?:italic|small-caps)">|<\/hi>/g,'').replace(/<div\b[^>]*\/>/g,' ');
// Bounded diagnostic only; never use similarity to approve a quotation.
function diff(source,expected){
 const a=source.split(' '),b=expected.split(' ');if(a.length>1800||b.length>1800||!a.length||!b.length)return null;
 const t=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
 for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)t[i][j]=a[i]===b[j]?1+t[i+1][j+1]:Math.max(t[i+1][j],t[i][j+1]);
 if(t[0][0]/Math.max(a.length,b.length)<0.75)return null;
 let i=0,j=0,x=null,changes=[];
 while(i<a.length||j<b.length){
  if(i<a.length&&j<b.length&&a[i]===b[j]){if(x){changes.push(x);x=null;}i++;j++;}
  else{if(!x)x={context:a.slice(Math.max(0,i-4),i).join(' '),source:[],reference:[]};if(i<a.length&&(j===b.length||t[i+1][j]>=t[i][j+1]))x.source.push(a[i++]);else x.reference.push(b[j++]);}
 }
 if(x)changes.push(x);
 return {diagnostic_only:true,matched_words:t[0][0],source_words:a.length,reference_words:b.length,changes:changes.slice(0,24).map(x=>({...x,source:x.source.slice(0,16),reference:x.reference.slice(0,16)})),change_count:changes.length};
}
export function classify(input){
 const prior=exact(input),base={...prior,version:VERSION,comparison_registry_sha256:REGISTRY_SHA256};
 if(prior.range)return {...base,comparison_mode:'v1.2_exact',range:{...prior.range,comparison_mode:'v1.2_exact',variant_hits:[]}};
 const {author,readerText,osis,book,chapter,from,to,bible,sourceHash,protectedScope,projectionOverride,separatedTitleProof}=input;
 const no=(reason,diagnostic=null)=>({...base,reason,comparison_mode:'not_matched',diagnostic});
 if(author!=='matthew-henry'||protectedScope||projectionOverride||!sourceHash||typeof osis!=='string'||!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<from||bible?.edition_id!=='KJV1769'||bible.book_code!==book||bible.chapter!==chapter||!Array.isArray(bible.verses))return base;
 const scope=book+'.'+chapter+'.'+from+'-'+to,rr=reg.range_exceptions.find(x=>x.scope===scope&&x.reader_hash===base.reader_text_sha256);
 const [lo,hi]=rr?rr.observed:[from,to],verses=bible.verses.filter(v=>v.verse>=lo&&v.verse<=hi);
 if(verses.length!==hi-lo+1||verses.some((v,i)=>v.verse!==lo+i||v.id!==book+'.'+chapter+'.'+v.verse||!Array.isArray(v.spans)||v.spans.some(s=>typeof s.text!=='string')))return base;
 const lead=osis.match(/^(?:\s+|<(?:div|chapter)\b[^>]*\/>|<hi type="super">\s*<\/hi>|<title\b[^>]*>[\s\S]*?<\/title>)*/u)[0];
 const titles=[...lead.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/g)],opening=osis.slice(lead.length),first=opening.match(/^(?:<hi type="super">(\d+)<\/hi>|(\d+)(?=\s))/u);
 if(!first||titles.length>1)return base;
 if(Number(first[1]??first[2])!==lo)return no('opening range discrepancy; manual review',{observed_first:Number(first[1]??first[2]),indexed:[from,to]});
 const expected=verses.map(v=>v.verse+' '+normalize(v.spans.map(s=>s.text).join(''))).join(' ');
 let diagnostic=null;
 for(const close of [...opening.matchAll(/<div\b[^>]*\beID="[^"]+"[^>]*\/>/g)].slice(0,8)){
  const raw=opening.slice(0,close.index);if(raw.length>Math.max(1000,expected.length*4))break;
  let block=raw,markup=[];
  for(const x of reg.markup_exceptions.filter(x=>x.scope===scope&&x.reader_hash===base.reader_text_sha256)){
   if(block.includes(x.original)){block=block.replace(x.original,x.comparison);markup.push({original:x.original,comparison:x.comparison});}
  }
  const rawPlain=plain(block);
  if(/[<>]/.test(rawPlain)){if(!diagnostic)diagnostic={diagnostic_only:true,unrecognized_markup:[...new Set(rawPlain.match(/<[^>]+>/g)??[])].slice(0,10)};break;}
  const readerForm=normalize(rawPlain),capForm=normalize(plain(block.replace(/<hi type="small-caps">(Lord|God)<\/hi>/g,(_,w)=>w.toUpperCase())));
  if(capForm.length!==readerForm.length)throw Error('nonportable smallcaps mapping');
  const match=align(readerForm,verses,scope)??align(capForm,verses,scope);
  if(!match){
   if(!diagnostic&&readerForm.length>=expected.length*0.65&&readerForm.length<=expected.length*1.3)diagnostic=diff(capForm,expected);
   if(readerForm.length>expected.length*1.3)break;
   continue;
  }
  const tagged=[...block.matchAll(/<hi type="super">(\d+)<\/hi>/g)].map(x=>Number(x[1]));
  if(tagged.some((v,i)=>v<lo||v>hi||(i&&v<=tagged[i-1])))return no('invalid tagged order');
  const m=mapped(readerText);let start=0;
  if(titles.length){const t=titles[0][1];if(/<(?!\/?hi\b)/.test(t))return no('unrecognized title markup');
   const title=[normalize(t.replace(/<[^>]*>/g,' ')),normalize(t.replace(/<[^>]*>/g,''))].find(x=>x&&m.text.startsWith(x+' '+readerForm));
   if(title)start=title.length+1;else if(!(separatedTitleProof&&separatedTitleProof.title_sha256===sha256(titles[0][0])&&m.text.startsWith(readerForm+' ')))return no('title/reader prefix mismatch');
  }
  if(m.text.slice(start,start+readerForm.length)!==readerForm||m.text[start+readerForm.length]!==' ')return no('exact source/reader prefix mismatch',diagnostic);
  const a=start===0?0:m.ends[start-1],b=m.ends[start+readerForm.length-1];
  if(normalize(readerText.slice(a,b))!==readerForm||!readerText.slice(b).trim())return no('missing preserved suffix');
  const bounds=match.bounds.map(v=>{const x=v.start===0?a:m.ends[start+v.start-1],y=m.ends[start+v.end-1];return {...v,start:x,end:y,slice_sha256:sha256(readerText.slice(x,y))};});
  const hits=match.used.map(h=>{const x=start+h.source_normalized_start,y=start+h.source_normalized_end,sx=x===0?0:m.ends[x-1],sy=m.ends[y-1];return {...h,reader_start:sx,reader_end:sy,original:readerText.slice(sx,sy)};});
  if(readerText.slice(0,a)+readerText.slice(a,b)+readerText.slice(b)!==readerText)throw Error('reconstruction');
  return {...base,classification:'OPENING_SCRIPTURE',reason:'complete sequential verse alignment with registered variants and exact original reader endpoint',comparison_mode:'controlled_variant_candidate',collapse_candidate:true,range:{start:a,end:b,slice_sha256:sha256(readerText.slice(a,b)),reference:book+'.'+chapter+'.'+lo+'-'+hi,reference_edition:'KJV1769',reference_normalized_sha256:sha256(expected),reader_normalized_sha256:sha256(readerForm),verse_count:verses.length,exact_printed_edition_established:false,comparison_mode:'controlled_variant_candidate',variant_hits:hits,verse_boundaries:bounds,final_verse:bounds.at(-1),indexed_range:[from,to],actual_range:[lo,hi],range_exception:rr??null,markup_exceptions:markup,separated_title_proof:separatedTitleProof,tagged_verse_numbers:tagged,literal_verse_numbers:verses.map(v=>v.verse).filter(n=>!tagged.includes(n))}};
 }
 return no('unresolved opening comparison; leave expanded',diagnostic);
}
