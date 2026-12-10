import assert from 'node:assert/strict';
import {detect} from './word-boundary.mjs';
const verse='The people went unto the city and rejoiced greatly before the king';
const prose='This history reveals an unexpected reversal of fortune and power.';
for(const punctuation of ['.',';',':','!','']){
 const quote=verse+punctuation+' ';
 const input={readerText:quote+prose,osis:'<hi type="super">1</hi> '+quote+prose,from:1,to:1,verses:[verse]};
 const r=detect(input);
 assert.equal(r.thresholds[0.5].status,'SEAM_CANDIDATE');
 assert.equal(r.thresholds[0.5].end,quote.length);
 assert.equal(JSON.stringify(r),JSON.stringify(detect(input)));
 assert.equal(detect({...input,protectedScope:true}).thresholds[0.5].status,'UNCERTAIN');
}
console.log('20 synthetic assertions passed');
