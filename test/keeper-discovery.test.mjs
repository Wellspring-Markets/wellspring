import assert from 'node:assert/strict';
import test from 'node:test';
import {Contract, Interface, ZeroHash, getAddress, keccak256, toBeHex} from 'ethers';
import {launchAbi} from '../sdk/index.mjs';
import {discoverVaults} from '../keeper/vault-discovery.mjs';

const address=n=>getAddress(toBeHex(n,20));
const [first,second,keeper,market,creator]=Array.from({length:5},(_,i)=>address(i+1));
const abi=new Interface([
  'function keeper() view returns(address)','function montra() view returns(address)',
  'function vaultCount() view returns(uint256)','function vaultAt(uint256) view returns(address)',
  'function treasury() view returns(address)','function budgetVersion() view returns(uint256)',
  'function releaseVersion() view returns(uint256)'
]);
function fixture() {
  const code='0xab', runtimeHash=keccak256(code), block=90;
  const pins=[{factory:first,runtimeHash,block:10,blockHash:ZeroHash},{factory:second,runtimeHash,block:50,blockHash:ZeroHash},
    {factory:address(900),runtimeHash,block:100}];
  const data={error:Object.assign(Error('missing'),{code:'CALL_EXCEPTION',data:'0x'}),hash:ZeroHash};
  const rpc={
    async getBlock(n){assert([10,50].includes(n));return {hash:data.hash}},
    async getCode(_,n){assert.equal(n,block);return code},
    async call(tx){
      assert.equal(tx.blockTag,block);
      const {name,args}=abi.parseTransaction(tx);
      if (tx.to===first && ['treasury','releaseVersion'].includes(name)) throw data.error;
      const answers={keeper:data.keeper ?? keeper,montra:market,vaultCount:tx.to===first?3:2,vaultAt:address((tx.to===first?20:30)+Number(args.length ? args[0] : 0)),
        treasury:creator,budgetVersion:1,releaseVersion:data.version ?? 5};
      return abi.encodeFunctionResult(name,[answers[name]]);
    }
  };
  return {pins,data,load:()=>discoverVaults({rpc,pad:new Contract(first,launchAbi,rpc),signer:{address:keeper},
    blockTag:block,market,pins})};
}
test('a safe snapshot serves one four-vault window across pinned factory ranges',async()=>{
  const {load}=fixture();
  const inventory=await load();
  assert.equal(inventory.count,5);
  assert.deepEqual(inventory.registry,[{factory:first,vaultCount:3},{factory:second,vaultCount:2}]);
  const window=await Array.fromAsync(inventory.scan(3,4));
  assert.deepEqual(window.map(x=>x.vault.target),[address(30),address(31),address(20),address(21)]);
  assert.deepEqual(window.map(x=>x.execution.execute.name),['runSplit','runSplit','run','run']);
  assert.deepEqual(window.map(x=>x.nextCursor),[4,0,1,2]);
  assert.deepEqual((await Array.fromAsync(inventory.scan(window.at(-1).nextCursor,4))).map(x=>x.index),[2,3,4,0]);
});
test('discovery rejects incorrect pins, a changed anchor and a non-selector RPC failure',async()=>{
  for (const [change,expected] of [
    [f=>{f.pins[0].runtimeHash=ZeroHash},/Unexpected factory deployment/],
    [f=>{f.data.keeper=address(99)},/Unexpected factory roles/],
    [f=>{f.pins.splice(0)},/distinct factory pins/],
    [f=>{f.pins[1].factory=first},/distinct factory pins/],
    [f=>{f.data.version=99},/Unsupported factory generation/],
    [f=>{f.data.hash='0x01'},/release anchor/],
    [f=>{f.data.error=Object.assign(Error('read failed'),{code:'NETWORK_ERROR'})},/read failed/]
  ]){
    const f=fixture();change(f);await assert.rejects(f.load,expected);
  }
});
