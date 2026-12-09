// Isolated deterministic Scripture-boundary pilot. No network, no source writes.
import { createHash } from 'node:crypto';
export const VERSION = 'opening-scripture-v1.0.0';
export const sha256 = s => createHash('sha256').update(s).digest('hex');
export const normalize = s => s.replace(/¶/g,'').replace(/[‘’]/g,"'").replace(/\s+/gu,' ').trim();
// Each normalized character points back to its exact UTF-16 source offset.
function mapped(s) {
  let text='', ends=[], pending=-1;
  for(let i=0;i<s.length;i++) {
    let c=s[i]; if(c==='¶') continue;
    if(/\s/u.test(c)){if(text)pending=i+1;continue;}
    if(pending>=0){text+=' ';ends.push(pending);pending=-1;}
    text+=/[‘’]/.test(c)?"'":c;ends.push(i+1);
  }
  return {text,ends};
}
export function classify({author,entryId,readerText,osis,book,chapter,from,to,bible,sourceHash,readerHash,protectedScope=false,projectionOverride=false}) {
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
  const stripped=block.replace(/<hi type="super">(\d+)<\/hi>/g,'$1').replace(/<hi type="(?:italic|small-caps)">|<\/hi>/g,'').replace(/<div\b[^>]*\/>/g,' ');
  if(/[<>]/.test(stripped)||normalize(stripped)!==expected)return no('UNCERTAIN','markup Scripture wording or block structure differs');
  const m=mapped(readerText); let start=0;
  if(titles.length){const title=titles[0][1];if(/<(?!\/?hi\b)/.test(title))return no('UNCERTAIN','unrecognized title markup');const variants=[normalize(title.replace(/<[^>]*>/g,' ')),normalize(title.replace(/<[^>]*>/g,''))];const t=variants.find(x=>x&&m.text.startsWith(x+' '+expected));if(!t)return no('UNCERTAIN','title/reader prefix mismatch');start=t.length+1;}
  if(m.text.slice(start,start+expected.length)!==expected||m.text[start+expected.length]!==' ')return no('UNCERTAIN','reader wording or ending boundary differs');
  const a=start===0?0:m.ends[start-1], b=m.ends[start+expected.length-1];
  if(normalize(readerText.slice(a,b))!==expected||!readerText.slice(b).trim())return no('UNCERTAIN','no preserved exposition suffix');
  if(readerText.slice(0,a)+readerText.slice(a,b)+readerText.slice(b)!==readerText)throw Error('reconstruction');
  return {...base,classification:'OPENING_SCRIPTURE',reason:'full sequential KJV1769 wording + OSIS paragraph boundary + reader match',collapse_candidate:true,range:{start:a,end:b,slice_sha256:sha256(readerText.slice(a,b)),reference:`${book}.${chapter}.${from}-${to}`,reference_edition:'KJV1769',reference_normalized_sha256:sha256(expected),verse_count:verses.length,exact_printed_edition_established:false}};
}
