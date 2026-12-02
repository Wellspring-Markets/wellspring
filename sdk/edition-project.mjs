import {Contract,getAddress,isAddress} from 'ethers';

const explorer='https://elysium.kinetiq.xyz/address/';
const collectionAbi=['function supportsInterface(bytes4) view returns(bool)','function name() view returns(string)'];

export function collectionLink(address){
  return explorer+getAddress(address);
}

export async function checkCollection(provider,input){
  if(!isAddress(input))throw Error('Enter a valid Elysium contract address.');
  const address=getAddress(input);
  if(await provider.getCode(address)==='0x')throw Error('No contract at that address on Elysium.');
  const contract=new Contract(address,collectionAbi,provider);
  let interfaces;
  try{
    interfaces=await Promise.all(['0x01ffc9a7','0xffffffff','0x80ac58cd','0xd9b67a26'].map(id=>contract.supportsInterface(id)));
  }catch(e){
    if(!['CALL_EXCEPTION','BAD_DATA'].includes(e.code))throw e;
  }
  if(!interfaces || !interfaces[0] || interfaces[1] || !(interfaces[2] || interfaces[3]))
    throw Error('Choose an ERC-721 or ERC-1155 collection on Elysium.');
  const name=await contract.name().catch(()=>'');
  const standard=interfaces[2]?'ERC-721':'ERC-1155';
  return {address,standard,name:name.trim().slice(0,80) || standard+' collection'};
}

export async function linkedCollection(provider,token){
  // Montra stores the launch profile on the token, including the creator's extra link.
  const profile=new Contract(token,['function socials() view returns((string telegram,string twitter,string discord,string website,string extra))'],provider);
  const {extra}=await profile.socials();
  if(!extra.startsWith(explorer))return null;
  const address=extra.slice(explorer.length);
  return isAddress(address)?checkCollection(provider,address):null;
}
