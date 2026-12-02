import test from 'node:test';
import assert from 'node:assert/strict';
import {launchChecklist} from '../website/chambers/launch-checklist.js';

function evaluate(changes = {}, context = {}) {
  const draft = {
    name:'Olive', symbol:'OLV', logo:'', image:'', website:'', twitter:'', telegram:'', discord:'',
    pair:'HYPE', buy:'', fee:3, share:false, kind:0, gift:{}, collectionInput:'',
    editionCap:'100', editionCost:'100000', dedication:'50', floor:'80', ...changes
  };
  return launchChecklist(draft, {seen:new Set(['identity', 'market', 'vault']), artworkUrl:'',
    imageBusy:false, mediaError:'', ...context});
}

test('optional terms stay pending until their screen has been shown', () => {
  const result = evaluate({name:'', symbol:'', fee:null, share:null}, {seen:new Set()});
  assert.equal(result.progressText, '0 of 8 complete');
  assert.deepEqual(result.items.filter(item => item.status === 'pending').map(item => item.key),
    ['links', 'pair', 'buy', 'vault']);
  const market = evaluate({}, {seen:new Set(['market'])});
  assert.equal(market.items.find(item => item.key === 'buy').value, 'Skipped · optional');
  assert.equal(market.readyToReview, false);
  assert.equal(evaluate().readyToReview, true);
});

test('artwork, social fields and first-buy errors block review', () => {
  for (const context of [{imageBusy:true}, {mediaError:'Upload failed'}]) {
    assert.equal(evaluate({}, context).readyToReview, false);
  }
  assert.equal(evaluate({logo:'invalid'}).readyToReview, false);
  const links = evaluate({website:'http://example.com', twitter:'missing-scheme'});
  assert.equal(links.invalidLink, 'twitter');
  assert.equal(links.readyToReview, false);
  assert.equal(evaluate({buy:'.000000000000000001'}).readyToReview, true);
  const invalid = evaluate({buy:'.0000000000000000001'});
  assert.equal(invalid.readyToReview, false);
  assert.equal(invalid.buyError, invalid.items.find(item => item.key === 'buy').value);
  assert.equal(evaluate({buy:'1'.repeat(80)}).readyToReview, false);
  assert.equal(evaluate({pair:'EQTSLA', buy:'.000000001'}).readyToReview, false);
});

test('completed checklist still requires the selected Chamber terms', () => {
  const tithe = {kind:2, gift:{valid:true}};
  const relics = {kind:1, image:'data:image/png;base64,abc'};
  assert.equal(evaluate({kind:2}).progressText, 'Finish your Chamber settings');
  assert.equal(evaluate(tithe).readyToReview, true);
  assert.equal(evaluate({...tithe, fee:2}).readyToReview, false);
  assert.equal(evaluate({kind:1}).readyToReview, false);
  assert.equal(evaluate(relics).readyToReview, true);
  assert.equal(evaluate({...relics, editionCost:'0'}).readyToReview, false);
  assert.equal(evaluate({...relics, collectionInput:'collection'}).readyToReview, false);
  assert.equal(evaluate({...relics, collectionInput:'collection', collection:{name:'Olive'}}).readyToReview, true);
});
