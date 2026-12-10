// Diagnostic only. Punctuation never selects the fingerprint.
export const VERSION='opening-scripture-v2.1-word-pilot';
export const FLOORS=[0.2,0.3,0.4,0.5];
const tokens=s=>Array.from(s.matchAll(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu),m=>({w:m[0].normalize('NFKC').toLowerCase().replace(/['’]/g,''),start:m.index,end:m.index+m[0].length}));
const words=s=>tokens(s).map(t=>t.w);
function weight(a,b){if(a===b)return 1;if(Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>1)return 0;let p=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let q=[i];for(let j=1;j<=b.length;j++)q[j]=Math.min(p[j]+1,q[j-1]+1,p[j-1]+(a[i-1]!==b[j-1]));p=q;}return p[b.length]<=1?0.75:0;}
function similarity(a,b){let p=new Float64Array(b.length+1);for(const x of a){let q=new Float64Array(b.length+1);for(let j=1;j<=b.length;j++)q[j]=Math.max(p[j],q[j-1],p[j-1]+weight(x,b[j-1]));p=q;}return p[b.length]/Math.max(1,a.length,b.length);}
export function detect({readerText,osis,from,to,verses,protectedScope=false,projectionOverride=false}){
 const blank=reason=>({reason,thresholds:Object.fromEntries(FLOORS.map(f=>[f,{status:'UNCERTAIN',reason}]))});
 if(protectedScope||projectionOverride)return blank('protected or projected scope');
 if(!Array.isArray(verses)||verses.length!==to-from+1)return blank('invalid range');
 const ref=words(verses.join(' ')),last=words(verses.at(-1)),ts=tokens(readerText),w=ts.map(t=>t.w);
 if(ref.length<5||!last.length)return blank('short fingerprint');
 const opening=osis.match(/^(?:\s+|<(?:div|chapter)\b[^>]*\/>|<title\b[^>]*>[\s\S]*?<\/title>)*(?:<hi type="super">(\d+)<\/hi>|(\d+)(?=\s))/u);
 if(Number(opening?.[1]??opening?.[2])!==from)return blank('opening number not corroborated');
 const limit=Math.min(w.length-5,Math.ceil(ref.length*1.7)+50);
 const lengths=[...new Set([10,20,30,45,60].map(n=>Math.min(n,ref.length)))];
 const candidates=[];
 for(let i=0;i<limit;i++){
  if(weight(ref.at(-1),w[i])===0)continue;
  const scores=[];
  for(const n of lengths){const key=ref.slice(-n);let best=0;for(const len of new Set([Math.round(n*.8),n,Math.ceil(n*1.2)])){if(i+1<len)continue;best=Math.max(best,similarity(key,w.slice(i+1-len,i+1)));}const after=similarity(key,w.slice(i+1,i+1+n));scores.push({n,anchor:best,after,drop:best-after});}
  // Full opening corroboration is independent of punctuation and prior endpoints.
  const prefix=similarity(ref,w.slice(0,i+1));
  const end=ts[i+1].start; // exact original offset, including intervening punctuation/space
  candidates.push({end,last_word_end:ts[i].end,word_index:i,prefix,scores});
 }
 const thresholds={};
 for(const f of FLOORS){
  let selected=null;
  for(const n of lengths){
   const matches=candidates.map(c=>({...c,...c.scores.find(s=>s.n===n)})).filter(c=>c.anchor>=f&&c.after<f&&c.drop>=.15&&c.prefix>=.55).sort((a,b)=>(b.anchor+b.prefix-b.after)-(a.anchor+a.prefix-a.after)||a.end-b.end);
   if(!matches.length)continue;
   const a=matches[0],b=matches[1];
   if(b&&(a.anchor+a.prefix-a.after)-(b.anchor+b.prefix-b.after)<.15)continue;
   if(candidates.some(c=>c.end<a.end&&c.prefix>=a.prefix-.05&&c.scores.some(s=>s.n===n&&s.anchor>=a.anchor-.05)))continue;
   selected={status:'SEAM_CANDIDATE',end:a.end,last_word_end:a.last_word_end,anchor:a.anchor,after:a.after,drop:a.drop,prefix:a.prefix,fingerprint_words:n,reason:'ordered word contrast; independent review required'};break;
  }
  thresholds[f]=selected??{status:'UNCERTAIN',reason:'no unique corroborated word anchor'};
 }
 return {reason:'experimental word seam only',reference_words:ref.length,thresholds};
}
