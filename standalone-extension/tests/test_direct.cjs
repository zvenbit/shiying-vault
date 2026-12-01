const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');

function worker() {
  const calls=[],registered=[];let listener;
  const chrome={runtime:{id:'direct-test',getURL:file=>`chrome-extension://direct-test/${file}`,getManifest:()=>({version:'1.0.0'}),onMessage:{addListener:fn=>{listener=fn;}},onStartup:{addListener:()=>{}}},
    permissions:{contains:async()=>true},scripting:{getRegisteredContentScripts:async()=>registered,registerContentScripts:async scripts=>registered.push(...scripts)},
    tabs:{create:async data=>{calls.push({tab:data});return{id:1};},onRemoved:{addListener:()=>{}}}};
  const context=vm.createContext({chrome,URL,LocalStore:{listJobs:async()=>[]},LocalCollector:{recoverStaleJobs:async()=>{},handle:async data=>{calls.push(data);return{id:'job'};},capture:async(...args)=>calls.push({capture:args}),ready:async()=>{},tabClosed:()=>{},zipProgress:async()=>{}}});
  context.importScripts=(...names)=>{for(const name of names)if(name==='settings.js')vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),context);};
  vm.runInContext(fs.readFileSync(path.join(root,'service-worker.js'),'utf8'),context);
  const sender={id:'direct-test',url:'chrome-extension://direct-test/popup.html'};
  return {calls,registered,sender,send:(message,from=sender)=>new Promise(resolve=>{if(listener(message,from,resolve)!==true)resolve(undefined);})};
}
test('only this independent extension UI can create tasks without a website account',async()=>{
  const env=worker();
  const message={type:'DIRECT_REQUEST',operation:'CREATE_JOB',data:{source:'https://v.douyin.com/example/',options:{limit:1,images:true}}};
  const result=await env.send(message);
  assert.equal(result.ok,true);
  assert.equal(env.calls[0].scope,'shiying-direct-only');
  assert.equal(env.calls[0].owner,'local');
  assert.equal(env.registered.length,2);
  assert.ok(env.registered.every(script=>script.matches.every(pattern=>!pattern.includes('localhost'))));
  for(const sender of [{...env.sender,url:'https://www.douyin.com/'},{...env.sender,id:'other-extension'}, {...env.sender,url:'chrome-extension://direct-test/offscreen.html'}]) {
    assert.equal(await env.send(message,sender),undefined);
  }
  assert.equal(env.calls.length,1);
});
test('arbitrary web pages and other extensions cannot inject captured results',async()=>{
  const env=worker(), message={type:'DOUYIN_CAPTURE',payload:{url:'https://www.douyin.com/aweme/detail/',data:{}}};
  await env.send(message,{id:'direct-test',url:'https://example.com/',tab:{id:1},frameId:0});
  await env.send(message,{id:'other-extension',url:'https://www.douyin.com/',tab:{id:1},frameId:0});
  assert.equal(env.calls.length,0);
  await env.send(message,{id:'direct-test',url:'https://www.douyin.com/',tab:{id:1},frameId:0});
  assert.equal(env.calls.length,1);
});
test('login opens the official page after registering only Douyin scripts',async()=>{
  const env=worker();
  assert.equal((await env.send({type:'DIRECT_REQUEST',operation:'OPEN_LOGIN'})).ok,true);
  assert.equal(env.calls[0].tab.url,'https://www.douyin.com/');
  assert.equal(env.registered.length,2);
});
test('standalone hook coexists with the original extension without losing either capture',async()=>{
  const messages=[],response=new Response('{"ok":true}',{headers:{'content-type':'application/json'}});
  function XMLHttpRequest(){};XMLHttpRequest.prototype.open=()=>{};XMLHttpRequest.prototype.send=()=>{};
  const window={fetch:()=>Promise.resolve(response),postMessage:message=>messages.push(message)};
  const context=vm.createContext({window,XMLHttpRequest,URL,location:{href:'https://www.douyin.com/'}});
  const own=fs.readFileSync(path.join(root,'douyin-hook.js'),'utf8');
  // Model the previous extension's independent namespace; no external project is needed.
  const previous=own.replaceAll('__shiyingDirectDouyinHook','__shiyingDouyinHook').replaceAll('__shiying_direct_douyin_response_v1__','__shiying_douyin_response_v1__');
  vm.runInContext(previous,context);vm.runInContext(own,context);
  assert.equal((await window.fetch('https://www.douyin.com/aweme/detail/')).status,200);
  await new Promise(setImmediate);
  assert.equal(messages.length,2);
  assert.equal(new Set(messages.map(message=>message.marker)).size,2);
});
test('manifest and defaults have no server connection or cookies permission',()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
  const context=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(root,'settings.js'),'utf8'),context);
  assert.equal(context.DirectSettings.defaults.limit,1);
  assert.equal(manifest.name,'拾映直采 · 独立版');
  assert.equal(manifest.permissions.includes('cookies'),false);
  assert.equal(manifest.externally_connectable,undefined);
  assert.equal(fs.existsSync(path.join(root,'app-bridge.js')),false);
});
