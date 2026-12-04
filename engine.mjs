#!/usr/bin/env node
/**
 * Browser upload bridge: authorized local files to an existing Chromium CDP session.
 * Does NOT click send, navigate, reload, or touch existing chat contents.
 * Commands: inspect, attach. Bundled with the Hermes browser-upload plugin.
 */
import { chromium } from './node_modules/playwright-core/index.mjs';
import { open, realpath } from 'node:fs/promises';
import { constants, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;
const MAX_FILES = 20;
const MIMES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp':'image/webp',
  '.gif': 'image/gif', '.bmp':'image/bmp', '.avif':'image/avif', '.svg':'image/svg+xml',
  '.pdf':'application/pdf', '.txt':'text/plain', '.md':'text/markdown', '.json':'application/json',
  '.csv':'text/csv', '.zip':'application/zip', '.webm':'video/webm', '.mp4':'video/mp4' };
const out = x => console.log(JSON.stringify(x));
const fail = msg => { throw Error(msg); };
function validTarget(a) {
  const raw = a.url || a.origin;
  const u = new URL(raw);
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) fail('invalid target URL');
  if (a.origin && (u.href !== u.origin + '/' || u.pathname !== '/' || u.search || u.hash))
    fail('origin must be a bare origin (https://example.com)');
  return a.origin ? u.origin : u.href;
}
export async function payloadsFor(files, roots) {
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES || !Array.isArray(roots) || !roots.length)
    fail('Invalid attachment list or allowed roots');
  const payloads = []; let total = 0;
  for (const f of files) {
    if (typeof f !== 'string' || !path.isAbsolute(f) || f.split('/').some(x=>x==='..'||(x.startsWith('.')&&x.length>1)))
      fail('Unsafe file path');
    const resolved = await realpath(f);
    if (!roots.some(root => path.isAbsolute(root) && root !== '/' && resolved.startsWith(root+'/'))) fail('File outside allowed roots');
    if (resolved.split('/').some(x=>x.startsWith('.')&&x.length>1)) fail('Hidden paths are blocked');
    if (!process.platform.startsWith('linux')) fail('Linux descriptor verification required');
    const handle=await open(resolved, constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try {
      if (await realpath('/proc/self/fd/'+handle.fd)!==resolved) fail('File identity changed');
      const st=await handle.stat();
      if (!st.isFile()||st.size===0||st.size>MAX_FILE_BYTES) fail('Unsupported file size/type');
      total+=st.size;
      if(total>MAX_TOTAL_BYTES)fail('Total attachment size exceeds 80 MiB');
      const buffer=Buffer.alloc(st.size);
      let offset=0;
      while(offset<buffer.length){
        const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset);
        if(!bytesRead)fail('File changed during read');
        offset+=bytesRead;
      }
      const after=await handle.stat();
      if(after.size!==st.size||after.mtimeMs!==st.mtimeMs||after.ctimeMs!==st.ctimeMs)fail('File changed during read');
      payloads.push({name:path.basename(resolved),mimeType:MIMES[path.extname(resolved).toLowerCase()]||'application/octet-stream',buffer});
    } finally {await handle.close();}
  }
  return payloads;
}
async function inputs(page) {
  return await page.locator('input[type="file"]').evaluateAll(nodes => nodes.map((node,index) => ({
    index,
    id: node.id || '',
    accept: node.accept || '',
    multiple: !!node.multiple,
    disabled: !!node.disabled,
    ariaLabel: node.getAttribute('aria-label') || ''
  })));
}
async function run({args,cdp,roots}) {
  if(!cdp||!args||!['inspect','attach'].includes(args.command)||Boolean(args.origin)===Boolean(args.url))fail('Invalid browser request');
  const target = validTarget(args);
  let browser;
  try {
    browser = await chromium.connectOverCDP(cdp, {timeout: 15000});
    const pages = browser.contexts().flatMap(ctx => ctx.pages()).filter(p=>!p.isClosed());
    const matches = pages.filter(p => {
      try {
        const url = new URL(p.url());
        return args.origin ? url.origin === target : url.href === target;
      } catch {return false;}
    });
    if (args.command === 'inspect') {
      out({success:true, command:'inspect', target, matches: matches.length,
        pages:matches.map(p=>({url:p.url()}))});
      for (const page of matches) {
        const ui = await page.evaluate(() => {
          const hints = Array.from(document.querySelectorAll('[aria-label], [data-testid], img[alt]'))
            .map(e=>({tag:e.tagName.toLowerCase(),label:e.getAttribute('aria-label')||'',testid:e.getAttribute('data-testid')||'',alt:e.getAttribute('alt')||''}))
            .filter(x=>/attach|upload|remove|file|image|enviar|anexo|arquivo|foto/i.test([x.label,x.testid,x.alt].join(' ')))
            .slice(-35);
          return {uploadHints:hints};
        });
        out({success:true,command:'inputs',url:page.url(),inputs:await inputs(page),ui});
      }
      return;
    }
    if (matches.length !== 1) fail('target must match exactly ONE open tab, found '+matches.length);
    const page=matches[0];
    if (args.selector && !args.selector.startsWith('input')) fail('selector must target input[type=file]');
    const selector = args.selector || 'input[type="file"]';
    const loc=page.locator(selector);
    const count=await loc.count();
    if (count !== 1) fail('file selector must match exactly one element (found '+count+'); specify --selector');
    const actualType=await loc.evaluate(el=>el.tagName==='INPUT' && el.type==='file' && !el.disabled);
    if (!actualType) fail('selected element is not an enabled input[type=file]');
    const element=await loc.elementHandle({timeout:5000});
    if(!element)fail('File input unavailable');
    const payloads=await payloadsFor(args.files,roots);
    const isChatGPT = new URL(page.url()).hostname === 'chatgpt.com';
    if (isChatGPT) {
      const names = payloads.map(x=>x.name);
      const existing = await page.locator('button[aria-label^=\"Remove \"]').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
      if (names.some(name => existing.includes('Remove ' + name))) fail('An attachment with this name is already present in the ChatGPT composer');
    }
    if (payloads.length>1 && !(await loc.evaluate(el=>el.multiple))) fail('file input does not allow multiple files');
    // Register synchronously BEFORE setInputFiles. A pending evaluate() promise
    // can race with CDP calls and miss the event, and React may clear input.files.
    const probeKey = '__browser_upload_' + Math.random().toString(36).slice(2);
    await loc.evaluate((el, key) => {
      const win = el.ownerDocument.defaultView;
      const state = {files:[], events:0};
      const capture = ev => {
        if (ev.target !== el) return;
        state.events += 1;
        if (!state.files.length) state.files = Array.from(el.files || []).map(
          f => ({name:f.name,bytes:f.size,type:f.type}));
      };
      win.addEventListener('input', capture, true);
      win.addEventListener('change', capture, true);
      win[key] = {state, stop: () => {
        win.removeEventListener('input', capture, true);
        win.removeEventListener('change', capture, true);
      }};
    }, probeKey);
    let browserCaptured = [];
    try {
      const current=new URL(page.url());
      if((args.origin?current.origin:current.href)!==target || !(await element.evaluate(el=>el.isConnected&&el.tagName==='INPUT'&&el.type==='file'&&!el.disabled)))fail('Target changed before attachment');
      await element.setInputFiles(payloads, {timeout:25000});
    } finally {
      browserCaptured = await page.evaluate(key => {
        const obj = window[key];
        if (!obj) return [];
        obj.stop();
        delete window[key];
        return obj.state.files;
      }, probeKey);
    }
    const inputFiles = await loc.evaluate(el => Array.from(el.files).map(f=>({name:f.name,bytes:f.size,type:f.type})));
    const actual = browserCaptured.length ? browserCaptured : inputFiles;
    const match = actual.length===payloads.length && actual.every((f,i)=>f.name===payloads[i].name && f.bytes===payloads[i].buffer.length);
    let uiConfirmed = false;
    if (isChatGPT) {
      const names = payloads.map(x=>x.name);
      try {
        await page.waitForFunction(names => names.every(name =>
          [...document.querySelectorAll('button[aria-label]')].some(b => b.getAttribute('aria-label') === 'Remove ' + name)),
          names, {timeout:10000});
        uiConfirmed = true;
      } catch { /* UI may be loading, do not claim it accepted the upload */ }
    }
    if (isChatGPT && !uiConfirmed)
      fail('ChatGPT did not confirm the attachment in its composer');
    if (!match && !uiConfirmed)
      fail('Input was cleared before its file metadata could be verified, and no destination UI proof was found');
    out({success:true,command:'attach',target:page.url(),count:payloads.length,
      files:payloads.map(({name,mimeType,buffer}) => ({name,bytes:buffer.length,type:mimeType})),
      verifiedInputEvent:match,siteConfirmed:isChatGPT ? uiConfirmed : null,
      note:'Files were attached to the browser input; no send/submit performed. On other sites, confirm UI acceptance independently.'});
  } finally {
    if (browser) await browser.close().catch(()=>{});
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let payload;
  try{payload=JSON.parse(readFileSync(0,'utf8'));}catch{out({success:false,error:'Invalid browser request'});process.exit(1);}
  run(payload).catch(()=>{out({success:false,error:'Browser upload rejected or failed; inspect the target, file policy, or connection'});process.exitCode=1;});
}
