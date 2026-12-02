import {Contract,formatEther,parseEther,ZeroAddress,MaxUint256} from 'ethers';
import {ready,sessionEvents,signedAddress,signIn,refreshWalletChain} from '/app/session.js';
import {walletContext} from '../app/wallet-context.js';
import {holderTransaction} from '../app/holder-transaction.js';
import {broadcastWalletCall} from '../app/wallet-broadcast.js';
import {provider} from '../tokens/chain.js';
import stakingAbi from '../../sdk/WeeklyStaking.json';
import feeAbi from '../../sdk/CreatorFeeBudget.json';

const el=name=>document.getElementById('staking-'+name);
const tokenAbi=['event Approval(address indexed owner,address indexed spender,uint256 value)','function balanceOf(address) view returns(uint256)','function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)'];
const format=n=>Number(formatEther(n)).toLocaleString(undefined,{maximumSignificantDigits:7});
const weekSeconds=604800n;
let market,configuring=false,busy=null,recovery,version=0,state=null;
const controls=['stake','unstake','claim'];
function buttons() {
  const wallet=signedAddress();
  const wrongChain=!!wallet && !!recovery && !recovery.active();
  el('connect').hidden=!!wallet && !wrongChain;
  el('connect').textContent=wrongChain?'Connect to Elysium':'Sign in';
  el('account').hidden=!wallet;
  const continuation=recovery?.continuation();
  el('next').hidden=!continuation;
  if(continuation)el('intent').textContent='Approved to stake '+formatEther(continuation.data.amount)+' '+market.symbol+'.';
  const blocked=!!busy || !recovery?.active() || !!recovery?.pending();
  el('continue').disabled=el('cancel').disabled=!!busy;
  const loaded=!!wallet && !!state && state.wallet===wallet;
  const stake=loaded && state.rate>0n && state.walletBalance>0n;
  const unstake=loaded && state.staked>0n;
  el('entry').hidden=!(stake || unstake);
  el('stake').hidden=!stake;
  el('unstake').hidden=!unstake;
  el('claim-row').hidden=!loaded || !state.advance;
  for(const action of controls) el(action).disabled=blocked;
  el('input').disabled=blocked;
  let hint='Sign in to see your balance and rewards.';
  if(wallet) {
    if(recovery && !recovery.active())hint='Switch your wallet to Elysium to manage your stake.';
    else if(!loaded) hint='Reading your position…';
    else if(!state.rate) hint='The creator currently directs 0% of fees to staking.';
    else if(!stake && !unstake) hint='You need tokens in this wallet to stake.';
    else hint='';
  }
  el('hint').textContent=hint;
  el('hint').hidden=!hint;
}
export async function configureStaking(token,vault,symbol,open) {
  if(market || configuring) return;
  configuring=true;
  try {
    const strategy=new Contract(vault,['function creatorBudget() view returns(address)'],provider);
    const budget=await strategy.creatorBudget();
    if(budget===ZeroAddress)return;
    const fees=new Contract(budget,feeAbi,provider);
    const address=await fees.staking();
    market={address,fees,symbol,pool:new Contract(address,stakingAbi,provider),token:new Contract(token,tokenAbi,provider)};
    recovery=holderTransaction({operation:'staking',token,contract:address,actions:el('actions'),status:el('status'),
      receiptLine:el('receipt'),controls:el('recovery'),retainConfirmed:action=>action.label==='Approval',
      changed(){busy=null;el('input').value='';el('next').hidden=true;},
      showPrior(action){
        const hash=action?.data?.approvalHash,line=el('approval');
        line.replaceChildren();
        if(!/^0x[0-9a-f]{64}$/i.test(hash || ''))return;
        const link=document.createElement('a');link.href='https://elysium.kinetiq.xyz/tx/'+hash;link.textContent=hash;
        line.append('Token approval · ',link);
      },
      destination:action=>action.label==='Approval'?token:address,
      receiptDetails(receipt,action){
        const approval=action.label==='Approval';
        if(receipt.to?.toLowerCase()!==(approval?token:address).toLowerCase())throw Error('Unexpected receipt destination.');
        if(approval && receipt.status===1){
          const amount=BigInt(action.data?.amount);
          const approved=receipt.logs.some(log=>{
            if(log.address.toLowerCase()!==token.toLowerCase())return false;
            const event=market.token.interface.parseLog(log);
            return event?.name==='Approval' && event.args.owner===action.sender && event.args.spender===address && event.args.value===amount;
          });
          if(!approved || amount<=0n || amount>MaxUint256)throw Error('Unverified approval.');
        }
      },
      async refresh(block){buttons();await refreshStaking(block);}
    });
    recovery.sync();
    el('tab').hidden=false;
    el('contract').href='https://elysium.kinetiq.xyz/address/'+address;el('contract').hidden=false;
    if(new URLSearchParams(location.search).get('view')==='staking') open();
  } catch {el('tab').hidden=false;el('status').textContent='Could not read the staking contract. Refresh the token to retry.';}
  finally {configuring=false;}
}
export async function refreshStaking(minBlock=0) {
  if(!market || document.hidden || el('view').hidden)return;
  const id=++version,wallet=signedAddress();
  try {
    const {pool,fees,token,symbol}=market;
    const opts={blockTag:Math.max(await provider.getBlockNumber(),Number.isSafeInteger(minBlock)?minBlock:0)};
    const week=await pool.weekStart(opts);
    const [rate,total,current,last,paid,personal]=await Promise.all([
      fees.rewardBps(opts),pool.totalStaked(opts),pool.allocated(week,opts),
      pool.allocated(week-weekSeconds,opts),pool.paidInWeek(week-weekSeconds,opts),
      wallet?Promise.all([token.balanceOf(wallet,opts),pool.balanceOf(wallet,opts),pool.previewClaim(wallet,opts),pool.cursor(wallet,opts)]):[]
    ]);
    if(id!==version || signedAddress()!==wallet)return;
    const [walletBalance,staked,preview,cursor]=personal;
    state={wallet,rate,walletBalance,staked,advance:preview && preview[1]>cursor};
    el('rate').textContent=Number(rate)/100+'%';
    for(const [key,amount] of [['current',current],['last',last],['paid',paid]])el(key).textContent=format(amount)+' HYPE';
    el('total').textContent=format(total)+' '+symbol;
    if(wallet){
      el('balances').textContent=format(walletBalance)+' '+symbol+' in wallet · '+format(staked)+' staked';
      el('earned').textContent=format(preview[0])+' HYPE claimable';
      el('claim').textContent=state.advance && !preview[0]?'Process closed weeks':'Claim HYPE';
    }
    if(el('status').dataset.readError){
      if(el('status').textContent==='Staking data unavailable. Retrying…')el('status').textContent='';
      delete el('status').dataset.readError;
    }
  } catch {
    if(id!==version)return;
    state=null;
    if(!busy && !recovery?.pending()){el('status').textContent='Staking data unavailable. Retrying…';el('status').dataset.readError='1';}
  } finally {buttons();}
}
async function transact(action,continuation) {
  if(busy || !state || !market || !recovery.active())return;
  const attempt={};
  busy=attempt;buttons();
  const status=el('status');
  try {
    const amount=action==='claim'?0n:continuation?BigInt(continuation.data.amount):parseEther(el('input').value.trim());
    if(action!=='claim' && (amount<=0n || amount>MaxUint256))throw Error('Enter a positive token amount.');
    const wallet=signedAddress(),pool=market.address;
    const checkActive=()=>{if(attempt!==busy || el('view').hidden || signedAddress()!==wallet || !recovery.active())throw Error('Wallet or network changed.');};
    const connection=await walletContext();
    checkActive();
    if(connection.account!==wallet)throw Error('Wallet changed. Sign in again.');
    const signer=await connection.provider.getSigner(wallet);
    const asset=market.token.connect(signer),staking=market.pool.connect(signer);
    let write=staking[action],args=[action==='claim'?wallet:amount],label={stake:'Stake',unstake:'Unstake',claim:'Reward claim'}[action];
    if(action==='stake'){
      const [balance,allowance]=await Promise.all([asset.balanceOf(wallet),asset.allowance(wallet,pool)]);
      if(balance<amount)throw Error('Your wallet balance is below the intended stake.');
      if(allowance<amount){
        if(continuation)throw Error('The allowance is below the intended stake. Cancel this stake to review a new approval.');
        write=asset.approve;args=[pool,amount];label='Approval';
      }
    }else if(action==='unstake' && await staking.balanceOf(wallet)<amount)throw Error('Enter an amount within your staked balance.');
    checkActive();
    await recovery.submit(label,{amount:amount.toString(),...(continuation && {approvalHash:continuation.hash})},async(_,check)=>{
      try {await write.staticCall(...args);}
      catch {throw Error('Could not simulate this '+label.toLowerCase()+'. Refresh your position and try again.');}
      check();checkActive();
      status.textContent='Confirm '+label.toLowerCase()+' in your wallet.';
      return broadcastWalletCall(signer,write,args,()=>{check();checkActive();});
    },{continueHash:continuation?.hash});
    if(attempt===busy && recovery.pending())el('input').value='';
  }catch(error){
    if(attempt===busy)status.textContent=error.code==='ACTION_REJECTED'?'Cancelled in your wallet.':error.shortMessage || error.message || 'Refresh and retry.';
  }finally{if(attempt===busy)busy=null;buttons();}
}
for(const action of controls)el(action).onclick=()=>transact(action);
el('continue').onclick=()=>{const intent=recovery.continuation();if(intent)transact('stake',intent);};
el('cancel').onclick=()=>{recovery.cancel();buttons();};
el('connect').onclick=async()=>{
  try{
    if(signedAddress()){await walletContext();await refreshWalletChain();}
    else await signIn();
  }catch{el('status').textContent='Connect your wallet to Elysium to manage your stake.';}
};
function accountChanged(){version++;state=null;recovery?.sync();el('balances').textContent=el('earned').textContent='';buttons();refreshStaking();}
ready.then(accountChanged);
for(const event of ['change','chainchange'])sessionEvents.addEventListener(event,accountChanged);
document.addEventListener('visibilitychange',refreshStaking);setInterval(refreshStaking,30000);
