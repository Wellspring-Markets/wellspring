import {UserMessage} from '/app/user-message.js';
import {BrowserProvider,toQuantity} from 'ethers';
import {network} from '../../sdk/index.mjs';
import {signIn} from '/app/session.js';

export async function walletContext() {
  const {wallet,account} = await signIn();
  const chainId = toQuantity(network.chainId);
  if (BigInt(await wallet.request({method:'eth_chainId'})) !== BigInt(network.chainId)) {
    try {
      await wallet.request({method:'wallet_switchEthereumChain',params:[{chainId}]});
    } catch (err) {
      if (err.code !== 4902) throw err;
      await wallet.request({method:'wallet_addEthereumChain',params:[{chainId,chainName:'Kinetiq Elysium',nativeCurrency:{name:'HYPE',symbol:'HYPE',decimals:18},rpcUrls:[network.rpc]}]});
    }
  }
  const provider = new BrowserProvider(wallet, undefined, {cacheTimeout:-1});
  if ((await provider.getNetwork()).chainId !== BigInt(network.chainId)) throw new UserMessage('Switch your wallet to Elysium to continue.');
  return {provider, account};
}
