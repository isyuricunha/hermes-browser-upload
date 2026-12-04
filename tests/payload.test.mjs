import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {payloadsFor} from '../engine.mjs';
test('bounded reads and explicit roots, hidden paths and symlinks outside the root',async()=>{
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'browser-upload-'));
 try{
  const root=path.join(base,'approved');await fs.mkdir(root);
  const file=path.join(root,'fixture.txt');await fs.writeFile(file,'authorized sample');
  const [result]=await payloadsFor([file],[root]);assert.equal(result.buffer.toString(),'authorized sample');
  assert.equal(result.name,'fixture.txt');
  await assert.rejects(payloadsFor([file],[]));
  const secret=path.join(base,'outside.txt');await fs.writeFile(secret,'synthetic');
  const link=path.join(root,'link.txt');await fs.symlink(secret,link);
  await assert.rejects(payloadsFor([link],[root]));
  const hidden=path.join(root,'.hidden');await fs.writeFile(hidden,'synthetic');
  await assert.rejects(payloadsFor([hidden],[root]));
  const big=path.join(root,'big.txt');const h=await fs.open(big,'w');await h.truncate(26*1024*1024);await h.close();
  await assert.rejects(payloadsFor([big],[root]));
  await assert.rejects(payloadsFor([root],[root]));
 }finally{await fs.rm(base,{recursive:true,force:true})}
});
