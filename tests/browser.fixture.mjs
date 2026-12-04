import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright-core';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
test('CDP worker attaches a local file without submitting a form',async()=>{
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'upload-browser-'));
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<form><input type="file" id="file"><button type="submit">Send</button></form><script>window.submitted=0;document.querySelector("form").onsubmit=e=>{e.preventDefault();window.submitted++}</script>');});
 let browser,child;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/';
  const profile=path.join(base,'profile');
  child=spawn(chromium.executablePath(),['--headless','--no-sandbox','--disable-background-networking','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',detached:true});
  let port;
  for(let i=0;i<100;i++){
   try{port=Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);if(port)break}catch{}
   await delay(100);
  }
  assert.ok(port,'Chromium DevTools port');
  const endpoint='http://127.0.0.1:'+port;
  browser=await chromium.connectOverCDP(endpoint);
  const page=await browser.contexts()[0].newPage();
  await page.goto(url);
  const root=path.join(base,'approved');await fs.mkdir(root);
  const file=path.join(root,'fixture.txt');await fs.writeFile(file,'synthetic file');
  async function invoke(args){
   return await new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,['engine.mjs'],{stdio:['pipe','pipe','pipe']});
    let output='';p.stdout.on('data',x=>output+=x);
    p.on('error',reject);p.on('close',code=>resolve({code,rows:output.trim().split('\n').map(JSON.parse)}));
    p.stdin.end(JSON.stringify({args,cdp:endpoint,roots:[root]}));
   });
  }
  const inspected=await invoke({command:'inspect',url,files:[]});assert.equal(inspected.code,0);
  assert.equal(inspected.rows[0].matches,1);
  const result=await invoke({command:'attach',url,selector:'input#file',files:[file]});
  assert.equal(result.code,0,JSON.stringify(result));assert.equal(result.rows[0].verifiedInputEvent,true);
  assert.equal(await page.locator('#file').evaluate(el=>el.files[0].name),'fixture.txt');
  assert.equal(await page.evaluate(()=>window.submitted),0);
 }finally{
  await browser?.close().catch(()=>{});
  if(child){try{process.kill(-child.pid,'SIGTERM')}catch{}
   if(child.exitCode===null&&child.signalCode===null)await Promise.race([new Promise(r=>child.once('exit',r)),delay(3000)]);
   try{process.kill(-child.pid,'SIGKILL')}catch{}
  }
  await new Promise(r=>server.close(r));await fs.rm(base,{recursive:true,force:true,maxRetries:10,retryDelay:150});
 }
});
