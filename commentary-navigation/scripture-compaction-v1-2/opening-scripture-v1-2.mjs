// Isolated deterministic Scripture-boundary pilot. No network, no source writes.
import { createHash } from 'node:crypto';
export const VERSION = 'opening-scripture-v1.2.0';
export const sha256 = s => createHash('sha256').update(s).digest('hex');
// Comparison only: spacing adjacent to existing punctuation, never punctuation substitution.
export const normalize = s => s.replace(/¶/g,'').replace(/[‘’]/g,"'").replace(/\s+/gu,' ').trim().replace(/ +([,.;:!?)])/g,'$1').replace(/([(]) +/g,'$1');
// Each normalized character points back to its exact UTF-16 source offset.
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
export function classify({author,entryId,readerText,osis,book,chapter,from,to,bible,sourceHash,readerHash,protectedScope=false,projectionOverride=false,separatedTitleProof=null}) {
  const base={version:VERSION,author,entry_id:entryId,reader_text_sha256:sha256(readerText),utf16:readerText.length,source_record_sha256:sourceHash??null,range:null,collapse_candidate:false};
  const no=(classification,reason)=>({...base,classification,reason});
  if(readerHash && base.reader_text_sha256!==readerHash) throw Error('reader hash mismatch: '+entryId);
  if(protectedScope||projectionOverride)return no('UNCERTAIN','protected scope or reader projection override');
  if(author!=='matthew-henry')return no('UNCERTAIN','author adapter not calibrated');
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<from||!sourceHash||typeof osis!=='string')return no('UNCERTAIN','missing source identity, markup or scope');
  // Only a numbered block at the beginning, after known structural markup or one original title.
  // Empty superscripts are formatting artifacts; they are not a verse or exposition.
  const lead=osis.match(/^(?:\s+|<(?:div|chapter)\b[^>]*\/>|<hi type="super">\s*<\/hi>|<title\b[^>]*>[\s\S]*?<\/title>)*/u)[0];
  const titles=[...lead.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/g)];
  if(titles.length>1)return no('UNCERTAIN','multiple original titles');
  const opening=osis.slice(lead.length),first=opening.match(/^(?:<hi type="super">(\d+)<\/hi>|\b(\d+)(?=\s))/u);
  if(!first)return no(/<hi type="super">\d+<\/hi>/.test(osis)?'INTERWOVEN_OR_LATER':'IMMEDIATE_COMMENTARY','no opening verse number; later text not searched');
  if(Number(first[1]??first[2])!==from)return no('UNCERTAIN','opening verse number disagrees with entry range');
  if(bible?.edition_id!=='KJV1769'||bible.book_code!==book||bible.chapter!==chapter||!Array.isArray(bible.verses))return no('UNCERTAIN','missing or wrong pinned Bible chapter');
  const verses=bible.verses.filter(v=>v.verse>=from&&v.verse<=to);
  if(verses.length!==to-from+1||verses.some((v,i)=>v.verse!==from+i||v.id!==`${book}.${chapter}.${v.verse}`||!Array.isArray(v.spans)||v.spans.some(s=>typeof s.text!=='string')))return no('UNCERTAIN','reference coverage mismatch');
  const expected=verses.map(v=>v.verse+' '+normalize(v.spans.map(s=>s.text).join(''))).join(' ');
  // The KJV passage is the complete comparison target. Its final verse determines the reader endpoint.
  // OSIS paragraph closures corroborate a complete opening block; missing verse tags do not define the range.
  const plain=x=>x.replace(/<hi type="super">\s*<\/hi>/g,'').replace(/<hi type="super">(\d+)<\/hi>/g,'$1').replace(/<hi type="(?:italic|small-caps)">|<\/hi>/g,'').replace(/<div\b[^>]*\/>/g,' ');
  let readerExpected=null,block=null;
  for(const ending of opening.matchAll(/<div\b[^>]*\beID="[^"]+"[^>]*\/>/g)){
    const candidate=opening.slice(0,ending.index);
    const stripped=plain(candidate);
    if(/[<>]/.test(stripped))break;
    const readerForm=normalize(stripped);
    const bibleForm=normalize(plain(candidate.replace(/<hi type="small-caps">(Lord|God)<\/hi>/g,(_,w)=>w.toUpperCase())));
    if(readerForm===expected||bibleForm===expected){readerExpected=readerForm;block=candidate;break;}
    if(!expected.startsWith(readerForm)&&!expected.startsWith(bibleForm))break;
  }
  if(block===null)return no('UNCERTAIN','complete sequential KJV wording and corroborating opening boundary not established');
  const tagged=[...block.matchAll(/<hi type="super">(\d+)<\/hi>/g)].map(x=>Number(x[1]));
  if(tagged.some((v,i)=>v<from||v>to||(i>0&&v<=tagged[i-1])))return no('UNCERTAIN','invalid tagged verse order inside opening block');
  const literal_numbers=verses.map(v=>v.verse).filter(n=>!tagged.includes(n));
  const m=mapped(readerText); let start=0;
  if(titles.length){const title=titles[0][1];if(/<(?!\/?hi\b)/.test(title))return no('UNCERTAIN','unrecognized title markup');const variants=[normalize(title.replace(/<[^>]*>/g,' ')),normalize(title.replace(/<[^>]*>/g,''))];const t=variants.find(x=>x&&m.text.startsWith(x+' '+readerExpected));if(t)start=t.length+1;else if(!(separatedTitleProof&&separatedTitleProof.title_sha256===sha256(titles[0][0])&&m.text.startsWith(readerExpected+' ')))return no('UNCERTAIN','title/reader prefix mismatch');}
  if(m.text.slice(start,start+readerExpected.length)!==readerExpected||m.text[start+readerExpected.length]!==' ')return no('UNCERTAIN','reader wording or ending boundary differs');
  const a=start===0?0:m.ends[start-1], b=m.ends[start+readerExpected.length-1];
  if(normalize(readerText.slice(a,b))!==readerExpected||!readerText.slice(b).trim())return no('UNCERTAIN','no preserved exposition suffix');
  if(readerText.slice(0,a)+readerText.slice(a,b)+readerText.slice(b)!==readerText)throw Error('reconstruction');
  const finalExpected=to+' '+normalize(verses.at(-1).spans.map(s=>s.text).join(''));
  const lastAt=readerExpected.length-finalExpected.length;
  const finalStart=lastAt===0?a:m.ends[start+lastAt-1];
  const finalOriginal=readerText.slice(finalStart,b);
  if(lastAt<0||!normalize(finalOriginal).startsWith(to+' ')||normalize(finalOriginal)!==readerExpected.slice(lastAt))return no('UNCERTAIN','final verse boundary could not be mapped');
  const final_verse={reference:book+'.'+chapter+'.'+to,start:finalStart,end:b,slice_sha256:sha256(finalOriginal),reference_normalized_sha256:sha256(finalExpected)};
  return {...base,classification:'OPENING_SCRIPTURE',reason:'complete numbered KJV1769 passage; final verse determines exact reader endpoint; source boundary corroborated',collapse_candidate:true,range:{start:a,end:b,slice_sha256:sha256(readerText.slice(a,b)),reference:`${book}.${chapter}.${from}-${to}`,reference_edition:'KJV1769',reference_normalized_sha256:sha256(expected),verse_count:verses.length,exact_printed_edition_established:false,reader_normalized_sha256:sha256(readerExpected),small_caps_comparison:readerExpected!==expected,normalized_spacing_rule:'existing punctuation only',separated_title_proof:separatedTitleProof,final_verse,tagged_verse_numbers:tagged,literal_verse_numbers:literal_numbers}};
}

// Prove the exact original title fragment was separately extracted; never infer title omission from a flag alone.
export function proveSeparatedTitle(data,e,osis) {
  if(e.front_matter_separated!==true||typeof e.content_osis!=='string'||!Array.isArray(e.separate_navigation_section_ids))return null;
  const raw=e.content_osis,spans=e.reader_source_character_spans;
  let b,c,role;
  if(Array.isArray(spans)&&spans.length===2&&spans.every(x=>Array.isArray(x)&&x.length===2&&x.every(Number.isInteger))){
    const [[a,end],[start,d]]=spans;
    if(a!==0||end<=a||start<=end||d!==raw.length)return null;
    b=end;c=start;role='passage_heading';
  }else if(Array.isArray(e.reader_source_character_span)&&e.reader_source_character_span.length===2&&e.reader_source_character_span.every(Number.isInteger)){
    const [start,end]=e.reader_source_character_span;
    if(start<=0||end!==raw.length)return null;
    b=0;c=start;role='chapter_heading';
  }else return null;
  const fragment=raw.slice(b,c),titles=[...fragment.matchAll(/<title\b[^>]*>[\s\S]*?<\/title>/g)];
  if(titles.length!==1||fragment.replace(titles[0][0],'').replace(/<(?:div|chapter)\b[^>]*\/>/g,'').trim())return null;
  const n=(data.navigation_sections??[]).filter(x=>e.separate_navigation_section_ids.includes(x.section_id)&&x.source_entry_id===e.entry_id&&x.role===role&&x.section_display_policy==='separate_from_verse_commentary'&&JSON.stringify(x.source_character_span)===JSON.stringify([b,c])&&x.source_fragment_sha256===sha256(fragment));
  if(n.length!==1||!osis.includes(fragment))return null;
  return {section_id:n[0].section_id,source_character_span:[b,c],title_sha256:sha256(titles[0][0]),source_fragment_sha256:sha256(fragment)};
}
