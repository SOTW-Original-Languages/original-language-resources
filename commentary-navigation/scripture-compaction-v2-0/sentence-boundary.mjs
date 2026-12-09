// Experimental Henry-only seam detection. No source rewriting, no variant dictionary.
export const VERSION='opening-scripture-v2.0-sentence-pilot';
export const FLOORS=[0.20,0.30,0.40,0.50];
const wordList=s=>[...s.normalize('NFKC').toLowerCase().matchAll(/[\p{L}]+(?:['’][\p{L}]+)*/gu)].map(m=>m[0].replace(/’/g,"'"));
const round=n=>Math.round(n*10000)/10000;
function edit(a,b){
 let prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const cur=[i];for(let j=1;j<=b.length;j++)cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]!==b[j-1]));prev=cur;}
 return prev[b.length];
}
const weights=new Map();
function weight(a,b){
 if(a===b)return 1;
 if(Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>2)return 0;
 const k=a+'\0'+b;if(weights.has(k))return weights.get(k);
 const d=edit(a,b),w=d<=(Math.min(a.length,b.length)>=7?2:1)?0.75:0;
 if(weights.size>100000)weights.clear();weights.set(k,w);return w;
}
// Weighted ordered subsequence; intervening insertions/deletions lower the score.
export function similarity(a,b){
 if(!a.length||!b.length)return 0;
 let prev=new Float64Array(b.length+1);
 for(const x of a){const cur=new Float64Array(b.length+1);for(let j=1;j<=b.length;j++)cur[j]=Math.max(prev[j],cur[j-1],prev[j-1]+weight(x,b[j-1]));prev=cur;}
 return prev[b.length]/Math.max(a.length,b.length);
}
export function sentences(s){
 const out=[];let start=0;
 const push=(end,terminal)=>{const raw=s.slice(start,end),lead=raw.search(/\S/u);if(lead>=0){const v=raw.trim();if(terminal&&/^(?:[IVXLCDM]+|[a-z]|\d+)\.$/i.test(v))return false;out.push({start:start+lead,end:start+raw.trimEnd().length,text:v,terminal});}start=end;return true;};
 for(const m of s.matchAll(/[.!?]+(?:["'’”)\]]*)?(?=\s|$)/gu))push(m.index+m[0].length,true);
 if(start<s.length)push(s.length,false);return out;
}
function edgeScore(ref,words,end){
 if(!ref.length||!words.length)return 0;
 const n=ref.length, lens=[Math.max(1,Math.round(n*.75)),n,Math.ceil(n*1.25)];
 let best=0;
 for(const len of new Set(lens.map(x=>Math.min(x,words.length))))best=Math.max(best,similarity(ref,end?words.slice(-len):words.slice(0,len)));
 return best;
}
function openingNumber(osis){
 const lead=osis.match(/^(?:\s+|<(?:div|chapter)\b[^>]*\/>|<hi type="super">\s*<\/hi>|<title\b[^>]*>[\s\S]*?<\/title>)*/u)?.[0]??'';
 const m=osis.slice(lead.length).match(/^(?:<hi type="super">(\d+)<\/hi>|(\d+)(?=\s))/u);
 return m?Number(m[1]??m[2]):null;
}
function paragraphSupport(osis,prefix){
 const close=osis.match(/<div\b[^>]*\beID="[^"]+"[^>]*\/>/u);
 if(!close)return false;
 const block=osis.slice(0,close.index);
 const p=wordList(prefix).join(' ');
 const plain=x=>wordList(x.replace(/<[^>]*>/g,'')).join(' ');
 return p===plain(block)||p===plain(block.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gu,''));
}
export function detect({readerText,osis,from,to,verses,protectedScope=false,projectionOverride=false}){
 const blank=reason=>({reason,opening_number:null,reference_words:0,full_verse_words:0,thresholds:Object.fromEntries(FLOORS.map(f=>[f,{status:'UNCERTAIN',reason}]))});
 if(protectedScope||projectionOverride)return blank('protected or projected scope; separate verification required');
 if(typeof readerText!=='string'||typeof osis!=='string'||!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<from||verses.length!==to-from+1)return blank('invalid source or range');
 const last=verses.at(-1),refSent=sentences(last).at(-1),ref=wordList(refSent?.text??''),full=wordList(last);
 if(!ref.length||!full.length)return blank('no final sentence');
 const opening=openingNumber(osis),expected=verses.join(' ').length;
 // Fixed conservative search envelope, independent of old seam coordinates.
 const limit=Math.min(readerText.length,Math.max(600,Math.ceil(expected*1.7)+250));
 // Include the following complete sentence even if its start is near the envelope edge.
 const scan=readerText.slice(0,Math.min(readerText.length,limit+3000)),ss=sentences(scan),candidates=[];
 for(let i=0;i+1<ss.length;i++){
  const a=ss[i],b=ss[i+1];if(a.end>limit)break;if(!a.terminal||(!b.terminal&&scan.length<readerText.length))continue;
  const aw=wordList(a.text),bw=wordList(b.text);
  if(!aw.length||!bw.length)continue;
  const anchor=Math.max(similarity(ref,aw),edgeScore(ref,aw,true));
  if(anchor<0.20)continue;
  const preceding=wordList(scan.slice(Math.max(0,a.end-Math.max(500,last.length*3)),a.end));
  const locator=edgeScore(full,preceding,true),after=Math.max(similarity(ref,bw),edgeScore(ref,bw,false));
  const drop=anchor-after;
  candidates.push({end:a.end,sentence_start:a.start,following_start:b.start,following_end:b.end,anchor:round(anchor),after:round(after),drop:round(drop),locator:round(locator),rank:round((anchor+locator)/2-after/2)});
 }
 candidates.sort((a,b)=>b.rank-a.rank||b.anchor-a.anchor||a.end-b.end);
 const results={};
 for(const floor of FLOORS){
  const matches=candidates.filter(c=>c.anchor>=floor&&c.locator>=floor&&c.after<floor&&c.drop>=0.15);
  const best=matches[0],runner=matches[1];
  if(!best){results[floor]={status:'UNCERTAIN',reason:'no qualifying adjacent-sentence contrast'};continue;}
  const support=paragraphSupport(osis,readerText.slice(0,best.end));
  const detail={...best,source_first_paragraph_word_match:support,runner_up:runner??null};
  const earlier=candidates.find(c=>c.end<best.end&&c.anchor>=Math.max(floor,best.anchor-0.10)&&c.locator>=Math.max(floor,best.locator-0.15));
  const reason=opening!==from?'opening number not independently corroborated':ref.length<5&&(!support||best.locator<0.7)?'short fingerprint':earlier&&!support?'earlier comparable verse anchor; possible commentary repetition':runner&&best.rank-runner.rank<0.10?'competing anchors':null;
  results[floor]={status:reason?'UNCERTAIN':'SEAM_CANDIDATE',reason:reason??'ordered final sentence followed by lower similarity; review required',...detail};
 }
 return {reason:'experimental diagnostics only',opening_number:opening,reference_words:ref.length,full_verse_words:full.length,search_limit_utf16:limit,reference_sentence_terminal:refSent.terminal,ranked_anchors:candidates.slice(0,5),thresholds:results};
}
