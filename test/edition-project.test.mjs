import test from 'node:test';
import assert from 'node:assert/strict';
import {Interface} from 'ethers';
import {checkCollection} from '../sdk/edition-project.mjs';

const abi=new Interface(['function supportsInterface(bytes4) view returns(bool)','function name() view returns(string)']);
const address='0x0000000000000000000000000000000000000001';
function reader(ids){
  return {getCode:async()=>'0x1234',call:async({data})=>{
    const {name,args}=abi.parseTransaction({data});
    if(name==='name')throw Error('Optional metadata is unavailable');
    return abi.encodeFunctionResult(name,[ids.includes(args[0])]);
  }};
}
test('an ERC-1155 collection can link without a collection name',async()=>{
  assert.deepEqual(await checkCollection(reader(['0x01ffc9a7','0xd9b67a26']),address),
    {address,standard:'ERC-1155',name:'ERC-1155 collection'});
});
test('a contract that claims the invalid interface cannot be linked',async()=>{
  await assert.rejects(checkCollection(reader(['0x01ffc9a7','0xffffffff','0x80ac58cd']),address),/Choose an ERC-721 or ERC-1155/);
});
