import { getAddress, verifyTypedData } from 'ethers';

const fields = names => names.map(([name,type])=>({name,type}));
const domain = (chainId,contract) => ({name:'Wellspring Gift',version:'1',chainId,verifyingContract:getAddress(contract)});
export const proofLifetime = 600;

export function walletProof({chainId,chamber,accountId,wallet,nonce,expires,generation}) {
  return {domain:domain(chainId,chamber),types:{WalletProof:fields([
    ['accountId','uint256'],['wallet','address'],['nonce','uint256'],['expires','uint256'],['generation','uint256']
  ])},value:{accountId,wallet:getAddress(wallet),nonce,expires,generation}};
}

export function identityProof({chainId,verifier,accountId,handle,expires,generation}) {
  return {domain:domain(chainId,verifier),types:{Identity:fields([
    ['accountId','uint256'],['handle','string'],['expires','uint256'],['generation','uint256']
  ])},value:{accountId,handle,expires,generation}};
}

export function giftInstruction(terms,wording='tithe') {
  const {value,domain}=walletProof(terms);
  const title=wording==='legacy'?'Gift':'Tithe';
  return ['I authorize my Wellspring '+title+' payout.', 'Wallet '+value.wallet, 'Chamber '+domain.verifyingContract,
    'Chain '+domain.chainId+' / X ID '+value.accountId,'Nonce '+value.nonce+' / signer generation '+value.generation,
    'Expires '+value.expires].join('\n');
}

// Each version binds the same complete set of payout terms. Existing clients
// and still-valid posts can finish across a website release.
function matchesInstruction(text,terms) {
  return text===giftInstruction(terms) || text===giftInstruction(terms,'legacy');
}

// The recipient supplies terms from the connected wallet and a single on-chain block.
export function verifyGiftInstruction(instruction,terms,now) {
  const expires=instruction?.expires;
  if(!Number.isSafeInteger(expires) || expires<=now || expires>now+proofLifetime)
    throw Error('Request a fresh Tithe instruction.');
  if(!matchesInstruction(instruction.text,{...terms,expires}))
    throw Error('The instruction differs from your wallet or current Tithe terms. Request a new instruction.');
}

export function verifiedGiftDesignation(instruction,proof,terms,now,signer) {
  verifyGiftInstruction(instruction,terms,now);
  const wallet=getAddress(terms.wallet),expires=instruction.expires;
  if(!proof || getAddress(proof.wallet)!==wallet || proof.expires!==expires)
    throw Error('The payout wallet or expiry differs from the instruction you reviewed.');
  const data=walletProof({...terms,expires});
  if(verifyTypedData(data.domain,data.types,data.value,proof.signature)!==getAddress(signer))
    throw Error('The current Tithe verifier did not sign these payout terms.');
  return [wallet,expires,proof.signature];
}

export function verifyPost(post, terms, now) {
  const created=Date.parse(post?.created_at)/1000, expires=Number(terms.expires);
  if (post?.author_id!==String(terms.accountId) || !matchesInstruction(post.text,terms) ||
      !Number.isFinite(created) || created>now+15 || created<expires-proofLifetime-15 ||
      expires<=now || expires>now+proofLifetime || post.referenced_tweets?.length)
    throw Error('Publish the exact fresh instruction from the designated X account.');
}

export function normalizedHandle(input) {
  const handle=String(input).trim().replace(/^@/,'');
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) throw Error('Enter a valid X handle.');
  return handle;
}

export async function resolveIdentity(input, lookup) {
  const handle=normalizedHandle(input);
  const user=await lookup(handle);
  if (!/^[1-9][0-9]{0,19}$/.test(user?.id) || user.username?.toLowerCase()!==handle.toLowerCase())
    throw Error('Could not resolve this handle to an X account.');
  const result={handle:user.username,accountId:user.id};
  if(typeof user.profile_image_url==='string' && /^https:\/\/pbs\.twimg\.com\//i.test(user.profile_image_url))
    result.profileImageUrl=user.profile_image_url;
  return result;
}
