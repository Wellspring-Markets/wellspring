import {Interface} from 'ethers';
import {launchAbi} from '../../sdk/index.mjs';
import {prepareWebsiteLaunch} from './transaction.js';
import {UserMessage} from '/app/user-message.js';

// Two read-only calls replay the same launch through Multicall3, then read the
// tokens it received. Only the direct Wellspring transaction is ever signed.
const multicall='0xcA11bde05977b3631167028862bE2a173976CA11';
const batch=new Interface(['function aggregate3Value((address target,bool allowFailure,uint256 value,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])']);
const token=new Interface(['function balanceOf(address) view returns(uint256)']);
async function quoteFirstBuy(provider,account,tx){
  const blockTag=await provider.getBlockNumber();
  const launch={target:tx.to,allowFailure:false,value:tx.value,callData:tx.data};
  async function simulate(calls){
    const data=batch.encodeFunctionData('aggregate3Value',[calls]);
    const result=await provider.call({from:account,to:multicall,value:tx.value,data,blockTag});
    return batch.decodeFunctionResult('aggregate3Value',result)[0];
  }
  const [created]=await simulate([launch]);
  // Both factory launch methods return (address token, address vault).
  const [address]=new Interface(launchAbi).decodeFunctionResult('launch',created.returnData);
  const [,balance]=await simulate([launch,{target:address,allowFailure:false,value:0n,callData:token.encodeFunctionData('balanceOf',[multicall])}]);
  const [amount]=token.decodeFunctionResult('balanceOf',balance.returnData);
  if (!amount) throw new UserMessage('The opening buy returned zero tokens. Try a different amount.');
  return amount;
}

export async function prepareLaunchReview(provider, factory, request, account) {
  let minimum = request.minFirstBuy, estimate;
  if (request.firstBuy && !minimum) {
    const probe = await prepareWebsiteLaunch(provider, factory, {...request, minFirstBuy:1n});
    estimate = await quoteFirstBuy(provider, account, probe);
    // Round up to a whole token base unit so the signed minimum is at least 99%.
    minimum = (estimate * 99n + 99n) / 100n;
  }
  const tx = await prepareWebsiteLaunch(provider, factory, {...request, minFirstBuy:minimum});
  const simulation = {...tx, from:account};
  await provider.call(simulation);
  const gas = await provider.estimateGas(simulation);
  return {account, minimum, tx, estimate, gas};
}
