import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sqrtAtBoundary} from '../website/token/target-depth.js';

test('all 8,873 supported Q96 prices match the frozen boundary sequence',()=>{
  const hash=createHash('sha256');
  let previous=0n;
  for(let tick=-887200;tick<=887200;tick+=200){
    const price=sqrtAtBoundary(tick);
    assert(price>previous);
    hash.update(price.toString()+'\n');
    previous=price;
  }
  assert.equal(sqrtAtBoundary(0),2n**96n);
  assert.equal(hash.digest('hex'),'3545d5589bf9978cde20a0d91935f4310fcb38713da94feaa34768ce7e497413');
  for(const tick of [1,887400,-887400,NaN]) assert.throws(()=>sqrtAtBoundary(tick));
});
