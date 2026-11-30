const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');

function offscreen(assets) {
  const blobs = new Map();
  let listener;
  const context = vm.createContext({Blob, TextEncoder, AbortController, setTimeout, clearTimeout, setInterval, clearInterval,
    URL: {createObjectURL(blob) { const url = `blob:test-${blobs.size}`; blobs.set(url, blob); return url; }, revokeObjectURL(url) { blobs.delete(url); }},
    fetch: async (url, options) => {
      const asset = assets[url];
      if (typeof asset === 'function') return asset(options);
      return {ok: Boolean(asset), status: asset ? 200 : 503, blob: async () => new Blob([asset.data], {type: asset.mime})};
    },
    chrome: {runtime: {sendMessage: async () => ({}), onMessage: {addListener(value) { listener = value; }}}}
  });
  for (const name of ['zip.js', 'offscreen.js']) vm.runInContext(fs.readFileSync(path.join(root, 'browser-extension', name), 'utf8'), context);
  return {
    start(entries) { return new Promise(resolve => listener({type:'MAKE_ZIP',jobId:'test-one-post',entries},{},resolve)); },
    cancel() { listener({type:'CANCEL_ZIP',jobId:'test-one-post'},{},()=>{}); },
    async make(entries) {
      const result = await new Promise(resolve => listener({type: 'MAKE_ZIP', jobId: 'test-one-post', entries}, {}, resolve));
      assert.equal(result.error, undefined, `ZIP generation failed: ${result.error}`);
      return {result, blob: blobs.get(result.url)};
    }
  };
}

async function unpack(blob) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shiying-zip-check-'));
  const filename = path.join(directory, 'one-post.zip');
  try {
    fs.writeFileSync(filename, Buffer.from(await blob.arrayBuffer()));
    return JSON.parse(execFileSync('python3', ['-c',
      'import base64,json,sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.testzip() is None\n assert len(z.namelist())==len(set(z.namelist()))\n print(json.dumps({n:base64.b64encode(z.read(n)).decode() for n in z.namelist()}))', filename], {encoding:'utf8'}));
  } finally { fs.rmSync(directory, {recursive:true, force:true}); }
}

test('one ZIP preserves UTF-8 article text and arbitrary video/image bytes with valid CRCs', async () => {
  const video = Buffer.from(Array.from({length:8193}, (_, index) => index % 256));
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const article = '# 测试正文\n\n![配图](images/001.png)\n';
  const env = offscreen({'https://media.example/video':{data:video,mime:'video/mp4'}, 'https://media.example/image':{data:picture,mime:'image/png'}});
  const {result, blob} = await env.make([
    {type:'text',name:'文章.md',content:article},
    {type:'remote',name:'video.mp4',urls:['https://media.example/video']},
    {type:'remote',name:'images/001.png',urls:['https://media.example/image']}
  ]);
  const files = await unpack(blob);
  assert.deepEqual(Object.keys(files), ['文章.md','video.mp4','images/001.png']);
  assert.equal(Buffer.from(files['文章.md'],'base64').toString(), article);
  assert.deepEqual(Buffer.from(files['video.mp4'],'base64'), video);
  assert.deepEqual(Buffer.from(files['images/001.png'],'base64'), picture);
  assert.equal(result.errors.length, 0);
});

test('an existing capture note and a failed media asset still produce one readable ZIP', async () => {
  const {result, blob} = await offscreen({}).make([
    {type:'text',name:'内容.md',content:'# 一条作品'},
    {type:'text',name:'采集说明.txt',content:'平台未提供独立音频地址\n'},
    {type:'remote',name:'video.mp4',urls:['https://media.example/failure']}
  ]);
  const files = await unpack(blob);
  assert.equal(result.errors.length, 1);
  const note = Buffer.from(files['采集说明.txt'],'base64').toString();
  assert.match(note, /独立音频/);
  assert.match(note, /video\.mp4/);
});

test('the archive uses the actual picture format and updates article image paths', async () => {
  const {blob} = await offscreen({'https://media.example/picture':{data:Buffer.from([1,2,3]),mime:'image/webp'}}).make([
    {type:'text',name:'文章.md',content:'![图](images/001.jpg)'},
    {type:'remote',name:'images/001.jpg',mime:'image/jpeg',urls:['https://media.example/picture']}
  ]);
  const files = await unpack(blob);
  assert.ok(files['images/001.webp']);
  assert.equal(Buffer.from(files['文章.md'],'base64').toString(), '![图](images/001.webp)');
});

test('an upstream HTML error is reported instead of being saved as an MP4', async () => {
  const {result,blob} = await offscreen({'https://media.example/video':{data:'<html>access denied</html>',mime:'text/html'}}).make([
    {type:'text',name:'内容.md',content:'正文'},
    {type:'remote',name:'video.mp4',mime:'video/mp4',urls:['https://media.example/video']}
  ]);
  const files = await unpack(blob);
  assert.equal(files['video.mp4'], undefined);
  assert.equal(result.errors.length, 1);
});

test('extension handshake identifies the loaded version and per-post ZIP support', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root,'browser-extension/manifest.json'),'utf8'));
  const context = vm.createContext({LocalStore:{listAllJobs:async()=>[]}, chrome:{runtime:{getManifest:()=>manifest}}});
  vm.runInContext(fs.readFileSync(path.join(root,'browser-extension/collector.js'),'utf8'), context);
  const result = await vm.runInContext("LocalCollector.handle({operation:'PING', origin:'http://127.0.0.1:8765'})", context);
  assert.equal(result.version, manifest.version);
  assert.ok(result.features.includes('post_zip_v1'));
});

test('cancelling a ZIP task aborts its in-flight media request', async () => {
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const env = offscreen({'https://media.example/slow':({signal}) => new Promise((resolve,reject) => {
    const timer = setTimeout(() => resolve({ok:true, blob:async()=>new Blob(['media'])}), 500);
    signal.addEventListener('abort', () => { clearTimeout(timer); const error=new Error('cancelled');error.name='AbortError';reject(error); }, {once:true});
    markStarted();
  })});
  const result = env.start([{type:'text',name:'内容.md',content:'正文'}, {type:'remote',name:'video.mp4',urls:['https://media.example/slow']}]);
  await started;
  env.cancel();
  assert.equal((await result).cancelled, true);
});

test('retry keeps the original two posts and downloads only the failed one, even if the profile changes', async () => {
  const first = '7000000000000000001', second = '7000000000000000002', newer = '7000000000000000003';
  const original = {id:'retry-two',scope:'local-test',url:'https://www.douyin.com/user/test',
    status:'partial',options:{limit:2,images:true,articles:true,skip_saved:true},finished:1,failed:1,discovered:2};
  const items = [{job_id:original.id,remote_id:first,status:'done',files:[{name:'existing.zip'}]},
    {job_id:original.id,remote_id:second,status:'failed',kind:'article',files:[]}];
  let job = structuredClone(original), finish, fail;
  const completed = new Promise((resolve,reject) => {finish=resolve;fail=reject;});
  const packed = [], visited = [];
  const store = {
    listAllJobs:async()=>[structuredClone(job)],getJob:async()=>structuredClone(job),
    listItems:async()=>structuredClone(items),getItems:async()=>structuredClone(items),
    putJob:async value=>{job=structuredClone(value);if(['completed','partial','failed'].includes(job.status)) finish(job);},
    putItem:async value=>{const index=items.findIndex(item=>item.remote_id===value.remote_id);if(index<0) items.push(value);else items[index]=value;}
  };
  const raw = id => ({aweme_id:id,desc:`Post ${id}`,author:{nickname:'Test'},aweme_type:163,
    article_info:{article_title:`Post ${id}`,article_content:{markdown:'Article body'}},
    images:[{url_list:[`https://p3-sign.douyinpic.com/${id}.jpg`]}]});
  const chrome = {
    permissions:{contains:async()=>true},offscreen:{createDocument:async()=>{}},
    runtime:{sendMessage:async message=>{if(message.type!=='MAKE_ZIP') return {};packed.push(message.entries);return {url:'blob:test',size:20,files:[],errors:[]};}},
    downloads:{download:(_options,callback)=>callback(1),search:async()=>[{state:'complete',filename:'post.zip',fileSize:20}]},
    tabs:{create:async()=>({id:1}),remove:async()=>{},
      get:async()=>{await collector.capture(1,{url:'https://www.douyin.com/aweme/v1/web/aweme/post/',data:{aweme_list:[raw(newer),raw(first),raw(second)]}});return {status:'complete',url:original.url};},
      sendMessage:async()=>({anchors:[],end:true}),
      update:async(_id,{url})=>{visited.push(url);return {};}}
  };
  const context = vm.createContext({LocalStore:store,chrome,URL,crypto:require('node:crypto').webcrypto,DOMException,
    setTimeout:callback=>{queueMicrotask(()=>{try{callback();}catch(error){fail(error);}});return 1;},clearTimeout:()=>{}});
  vm.runInContext(fs.readFileSync(path.join(root,'browser-extension/collector.js'),'utf8'),context);
  const collector=vm.runInContext('LocalCollector',context);
  await collector.handle({operation:'RETRY_JOB',data:{id:original.id},scope:original.scope});
  const timer=setTimeout(()=>fail(new Error('retry did not finish')),2000);
  let result;
  try {result=await completed;} finally {clearTimeout(timer);}
  assert.equal(packed.length,1,'must not collect another post to refill the limit');
  assert.match(packed[0][0].content,new RegExp(second));
  assert.equal(items.length,2);
  assert.equal(items[0].files[0].name,'existing.zip');
  assert.equal(result.status,'completed');
  assert.equal(result.discovered,2);
  assert.equal(result.finished,2);
  assert.equal(result.failed,0);
  assert.ok(visited.every(url=>!url.includes(newer)));
});
