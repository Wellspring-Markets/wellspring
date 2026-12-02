import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, verifyTypedData } from 'ethers';
import { walletProof, giftInstruction, verifyPost, resolveIdentity, verifyGiftInstruction, verifiedGiftDesignation } from '../sdk/gift-proof.mjs';

test('a renamed illustrator authorizes the designated wallet through their stable X ID', async () => {
  const signer = Wallet.createRandom(), wallet = Wallet.createRandom().address;
  const terms = {chainId:99901, chamber:Wallet.createRandom().address, accountId:123n, wallet, nonce:0n, expires:1900000120n, generation:1n};
  const data = walletProof(terms);
  const post = {author_id:'123',text:giftInstruction(terms),created_at:new Date(1900000000*1000).toISOString()};
  assert.match(post.text,/^I authorize my Wellspring Tithe payout\./);
  verifyPost(post, terms, 1900000001);
  const legacy={...post,text:giftInstruction(terms,'legacy')};
  verifyPost(legacy,terms,1900000001);
  assert.throws(()=>verifyPost({...legacy,text:legacy.text+'!'},terms,1900000001));
  for (const bad of [{...post, author_id:'321'}, {...post, text:post.text+'!'}, {...post,created_at:'invalid'}]) {
    assert.throws(()=>verifyPost(bad,terms,1900000001));
  }
  assert.throws(()=>verifyPost(post,terms,1900000130));
  const signature = await signer.signTypedData(data.domain,data.types,data.value);
  assert.equal(verifyTypedData(data.domain,data.types,data.value,signature),signer.address);
  const account = await resolveIdentity('@Illustrator',async()=>({id:'123',username:'illustrator'}));
  assert.deepEqual(account,{accountId:'123',handle:'illustrator'});
});

test('the verified handle carries its X profile photo when available',async()=>{
  const profile={username:'Artist',id:'123',profile_image_url:'https://pbs.twimg.com/profile_images/123/art.jpg'};
  const identity=await resolveIdentity('Artist',async()=>profile);
  assert.equal(identity.profileImageUrl,profile.profile_image_url);
  const other=await resolveIdentity('Artist',async()=>({...profile,profile_image_url:'https://example.org/image.jpg'}));
  assert.equal(other.profileImageUrl,undefined);
});

test('a renamed account keeps the Gift and the next owner of its old handle cannot authorize it',async()=>{
  const original=await resolveIdentity('FirstName',async()=>({username:'FirstName',id:'123'}));
  const renamed=await resolveIdentity(' SecondName ',async()=>({username:'SecondName',id:'123'}));
  const reassigned=await resolveIdentity('FirstName',async()=>({username:'FirstName',id:'987'}));
  const terms={chainId:99901,chamber:Wallet.createRandom().address,accountId:original.accountId,
    wallet:Wallet.createRandom().address,nonce:1n,expires:1900000300,generation:2n};
  const post={text:giftInstruction(terms),created_at:new Date(1900000000*1000).toISOString()};
  verifyPost({...post,author_id:renamed.accountId},terms,1900000001);
  assert.throws(()=>verifyPost({...post,author_id:reassigned.accountId},terms,1900000001));
});

test('the recipient presents only an instruction reconstructed from the wallet and chain',()=>{
  const now=1900000000;
  const terms={chainId:99901n,chamber:Wallet.createRandom().address,accountId:123n,wallet:Wallet.createRandom().address,nonce:2n,generation:3n};
  const expires=now+600;
  const instruction={expires,text:giftInstruction({...terms,expires})};
  verifyGiftInstruction(instruction,terms,now);
  for(const changed of [
    {wallet:terms.chamber},{chamber:terms.wallet},{accountId:124n},{chainId:1n},{nonce:3n},{generation:4n}
  ])assert.throws(()=>verifyGiftInstruction(instruction,{...terms,...changed},now),/differs/);
  assert.throws(()=>verifyGiftInstruction(instruction,terms,expires),/fresh/);
  assert.throws(()=>verifyGiftInstruction({...instruction,expires:expires+1},terms,now),/fresh/);
  assert.throws(()=>verifyGiftInstruction({...instruction,text:instruction.text+' '},terms,now),/differs/);
});

test('transaction args use the reviewed wallet, expiry and current verifier signature',async()=>{
  const signer=Wallet.createRandom(),now=1900000000,expires=now+120;
  const terms={chainId:99901n,chamber:Wallet.createRandom().address,accountId:42n,wallet:Wallet.createRandom().address,nonce:0n,generation:1n};
  const instruction={expires,text:giftInstruction({...terms,expires})};
  async function signed(overrides={}){
    const data=walletProof({...terms,expires,...overrides});
    return signer.signTypedData(data.domain,data.types,data.value);
  }
  const proof={wallet:terms.wallet,expires,signature:await signed()};
  const args=verifiedGiftDesignation(instruction,proof,terms,now,signer.address);
  assert.deepEqual(args,[terms.wallet,expires,proof.signature]);
  assert.throws(()=>verifiedGiftDesignation(instruction,{...proof,wallet:terms.chamber},terms,now,signer.address),/differs/);
  assert.throws(()=>verifiedGiftDesignation(instruction,{...proof,expires:expires+1},terms,now,signer.address),/differs/);
  assert.throws(()=>verifiedGiftDesignation(instruction,proof,terms,now,terms.chamber),/did not sign/);
  assert.throws(()=>verifiedGiftDesignation(instruction,proof,{...terms,nonce:1n},now,signer.address),/differs/);
  for(const overrides of [{wallet:terms.chamber},{chamber:terms.wallet},{chainId:1n},{generation:2n},{accountId:43n},{nonce:1n},{expires:expires+1}]){
    const signature=await signed(overrides);
    assert.throws(()=>verifiedGiftDesignation(instruction,{...proof,signature},terms,now,signer.address),/did not sign/);
  }
});
