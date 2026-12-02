import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';

const fields='chainId week end seconds token first last closeHash headerCount holders transfers transferSha256 rehearsalAllocationWei root totalTokenSeconds'.split(' ');
const expected=JSON.parse(await readFile('evidence/holder-archive-week-replay.json','utf8'));
let stdout;
try {
  ({stdout}=await promisify(execFile)(process.execPath,['scripts/prove-gift-archive-week.mjs'],{maxBuffer:16*1024*1024}));
} catch {
  // Archive transports can include credential-bearing request URLs in their errors.
  throw Error('Historical replay failed. Check archive access and available historical receipts.');
}
const actual=JSON.parse(stdout);
for (const field of fields) assert.equal(actual[field],expected[field],'Historical replay mismatch: '+field);
await writeFile(process.argv[2],JSON.stringify(Object.fromEntries(fields.map(f=>[f,actual[f]])),null,2)+'\n');
console.log('Matched all 15 historical fields.');
