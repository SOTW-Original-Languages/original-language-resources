// Isolated deterministic Scripture-boundary pilot. No network, no source writes.
import { createHash } from 'node:crypto';
export const VERSION = 'opening-scripture-v1.1.0';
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
  const markers=[...osis.matchAll(/<hi type="super">(\d+)<\/hi>/g)];
  if(!markers.length)return no('IMMEDIATE_COMMENTARY','no explicit numbered Scripture block; provisional');
  const first=markers[0];
  // Allow source titles and structural div/chapter milestones only before opening verse.
  const lead=osis.slice(0,first.index);
  const titles=[...lead.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/g)];
  const residue=lead.replace(/<title\b[^>]*>[\s\S]*?<\/title>/g,'').replace(/<(?:div|chapter)\b[^>]*\/>/g,'').trim();
  if(residue||titles.length>1)return no('INTERWOVEN_OR_LATER','non-title content precedes numbered quotation');
  if(markers.length!==to-from+1||markers.some((m,i)=>Number(m[1])!==from+i))return no('UNCERTAIN','markers do not equal full sequential entry range');
  if(bible?.edition_id!=='KJV1769'||bible.book_code!==book||bible.chapter!==chapter||!Array.isArray(bible.verses))return no('UNCERTAIN','missing or wrong pinned Bible chapter');
  const verses=bible.verses.filter(v=>v.verse>=from&&v.verse<=to);
  if(verses.length!==to-from+1||verses.some((v,i)=>v.verse!==from+i||v.id!==`${book}.${chapter}.${v.verse}`||!Array.isArray(v.spans)||v.spans.some(s=>typeof s.text!=='string')))return no('UNCERTAIN','reference coverage mismatch');
  const expected=verses.map(v=>v.verse+' '+normalize(v.spans.map(s=>s.text).join(''))).join(' ');
  const last=markers.at(-1),afterLast=last.index+last[0].length;
  const endMarker=/<div\b[^>]*\beID="[^"]+"[^>]*\/>/.exec(osis.slice(afterLast));
  if(!endMarker)return no('UNCERTAIN','no explicit ending paragraph boundary');
  const markupEnd=afterLast+endMarker.index;
  const block=osis.slice(first.index,markupEnd);
  // Only known formatting markup. Any notes, links, or unknown elements fail closed.
  const plain=x=>x.replace(/<hi type="super">(\d+)<\/hi>/g,'$1').replace(/<hi type="(?:italic|small-caps)">|<\/hi>/g,'').replace(/<div\b[^>]*\/>/g,' ');
  const stripped=plain(block);
  // Only source-explicit small caps can justify a case difference, and only LORD/GOD.
  const capBlock=block.replace(/<hi type="small-caps">(Lord|God)<\/hi>/g,(_,w)=>w.toUpperCase());
  const readerExpected=normalize(stripped), bibleExpected=normalize(plain(capBlock));
  if(/[<>]/.test(stripped)||(readerExpected!==expected&&bibleExpected!==expected))return no('UNCERTAIN','markup Scripture wording or block structure differs');
  const m=mapped(readerText); let start=0;
  if(titles.length){const title=titles[0][1];if(/<(?!\/?hi\b)/.test(title))return no('UNCERTAIN','unrecognized title markup');const variants=[normalize(title.replace(/<[^>]*>/g,' ')),normalize(title.replace(/<[^>]*>/g,''))];const t=variants.find(x=>x&&m.text.startsWith(x+' '+readerExpected));if(t)start=t.length+1;else if(!(separatedTitleProof&&separatedTitleProof.title_sha256===sha256(titles[0][0])&&m.text.startsWith(readerExpected+' ')))return no('UNCERTAIN','title/reader prefix mismatch');}
  if(m.text.slice(start,start+readerExpected.length)!==readerExpected||m.text[start+readerExpected.length]!==' ')return no('UNCERTAIN','reader wording or ending boundary differs');
  const a=start===0?0:m.ends[start-1], b=m.ends[start+readerExpected.length-1];
  if(normalize(readerText.slice(a,b))!==readerExpected||!readerText.slice(b).trim())return no('UNCERTAIN','no preserved exposition suffix');
  if(readerText.slice(0,a)+readerText.slice(a,b)+readerText.slice(b)!==readerText)throw Error('reconstruction');
  return {...base,classification:'OPENING_SCRIPTURE',reason:'full sequential KJV1769 wording + OSIS paragraph boundary + reader match (explicit typography only)',collapse_candidate:true,range:{start:a,end:b,slice_sha256:sha256(readerText.slice(a,b)),reference:`${book}.${chapter}.${from}-${to}`,reference_edition:'KJV1769',reference_normalized_sha256:sha256(expected),verse_count:verses.length,exact_printed_edition_established:false,reader_normalized_sha256:sha256(readerExpected),small_caps_comparison:readerExpected!==expected,normalized_spacing_rule:'existing punctuation only',separated_title_proof:separatedTitleProof}};
}

// Prove the exact original title fragment was separately extracted; never infer title omission from a flag alone.
export function proveSeparatedTitle(data,e,osis) {
  if(e.front_matter_separated!==true||typeof e.content_osis!=='string'||!Array.isArray(e.reader_source_character_spans)||!Array.isArray(e.separate_navigation_section_ids))return null;
  const spans=e.reader_source_character_spans,raw=e.content_osis;
  if(spans.length!==2||spans.some(x=>!Array.isArray(x)||x.length!==2||!x.every(Number.isInteger)))return null;
  const [[a,b],[c,d]]=spans;
  if(a!==0||b<=a||c<=b||d!==raw.length)return null;
  const fragment=raw.slice(b,c),title=fragment.match(/^<title\b[^>]*>[\s\S]*?<\/title>$/);
  if(!title)return null;
  const n=(data.navigation_sections??[]).filter(x=>e.separate_navigation_section_ids.includes(x.section_id)&&x.source_entry_id===e.entry_id&&x.role==='passage_heading'&&x.section_display_policy==='separate_from_verse_commentary'&&JSON.stringify(x.source_character_span)===JSON.stringify([b,c])&&x.source_fragment_sha256===sha256(fragment));
  if(n.length!==1||!osis.includes(fragment))return null;
  return {section_id:n[0].section_id,source_character_span:[b,c],title_sha256:sha256(fragment)};
}
