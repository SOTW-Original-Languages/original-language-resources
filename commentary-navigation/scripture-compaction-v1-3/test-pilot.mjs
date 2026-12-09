import assert from 'node:assert/strict';
import {classify,sha256} from './opening-scripture-v1-3.mjs';
const verse=(n,text)=>({id:'TST.1.'+n,verse:n,spans:[{text}]});
const mark=(n,t)=>'<hi type="super">'+n+'</hi> '+t,close=' <div eID="p1" type="x-p"/> <div sID="p2" type="x-p"/> ';
function check(a,b,ref1,ref2,expected=true,opts={}){
 const osis=mark(1,a)+' '+mark(2,b)+close+'Exposition.',readerText='1 '+a+' 2 '+b+' Exposition.';
 const input={author:'matthew-henry',entryId:'synthetic',readerText,osis,book:'TST',chapter:1,from:1,to:2,bible:{edition_id:'KJV1769',book_code:'TST',chapter:1,verses:[verse(1,ref1),verse(2,ref2)]},sourceHash:sha256(osis),...opts};
 const r=classify(input);assert.equal(r.collapse_candidate,expected);
 if(expected){assert.equal(r.range.end,readerText.indexOf(' Exposition.'));assert.equal(r.range.slice_sha256,sha256(readerText.slice(r.range.start,r.range.end)));assert.equal(r.range.final_verse.end,r.range.end);assert.deepEqual(r,classify(input));}
 return r;
}
let n=0;function test(name,fn){fn();n++;console.log('PASS '+name);}
test('exact unchanged',()=>check('A word.','A verse.','A word.','A verse.'));
test('spelling first verse',()=>assert.equal(check('He showed it.','A verse.','He shewed it.','A verse.').range.variant_hits[0].rule_id,'showed_shewed'));
test('spelling final verse length differs',()=>assert.equal(check('A word.','A heretic.','A word.','A heretick.').range.variant_hits[0].original,'heretic'));
test('hyphen and word spacing',()=>check('The first-begotten.','He cannot.','The firstbegotten.','He can not.'));
test('article exact observed context',()=>check('A word.','It is a holy nation.','A word.','It is an holy nation.'));
test('article unseen context rejected',()=>check('A word.','It is a elephant.','A word.','It is an elephant.',false));
test('arbitrary edit rejected',()=>check('He showed it.','A verse.','He shewed them.','A verse.',false));
test('no matching later prose',()=>check('A word. More exposition.','A verse.','A word.','A verse.',false));
test('wrong number rejected',()=>check('He showed it.','A verse.','He shewed it.','A verse.',false,{osis:mark(1,'He showed it.')+' '+mark(3,'A verse.')+close+'Exposition.'}));
test('non-Henry rejected',()=>check('He showed it.','A verse.','He shewed it.','A verse.',false,{author:'john-gill'}));
test('protected rejected',()=>check('He showed it.','A verse.','He shewed it.','A verse.',false,{protectedScope:true}));
test('case not globally folded',()=>check('He Showed it.','A verse.','He shewed it.','A verse.',false));
test('ambiguous borne outside observed verse rejected',()=>check('He had borne.','A verse.','He had born.','A verse.',false));
test('original source mismatch rejected',()=>check('He showed it.','A verse.','He shewed it.','A verse.',false,{readerText:'1 He showed it. 2 Different verse. Exposition.'}));
test('unrecognized markup rejected',()=>check('He showed it.','A verse.','He shewed it.','A verse.',false,{osis:mark(1,'He showed it.<note>Note</note>')+' '+mark(2,'A verse.')+close+'Exposition.'}));
test('unknown substitution diagnostic only',()=>assert.equal(check('He showed it.','A verse.','He shewed them.','A verse.',false).range,null));
console.log(n+'/'+n+' v1.3 synthetic checks passed. No semantic acceptance claimed.');
