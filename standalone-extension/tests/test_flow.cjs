const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

async function collect({login=false,permission=false,cancel=false}={}) {
  let collector,job,finish,reject,grant=!permission,checks=0,cancelled=false;
  const complete=new Promise((resolve,fail)=>{finish=resolve;reject=fail;});
  const statuses=[],items=[],archives=[],tabs=[];
  const store={listAllJobs:async()=>job?[structuredClone(job)]:[],listJobs:async()=>job?[structuredClone(job)]:[],
    getJob:async()=>structuredClone(job),listItems:async()=>items,getItems:async()=>items,
    putItem:async item=>items.push(item),putJob:async value=>{
      job=structuredClone(value);statuses.push(job.status);
      if(cancel && job.status==='awaiting_permission' && !cancelled){cancelled=true;queueMicrotask(()=>collector.handle({operation:'CANCEL_JOB',scope:'direct',data:{id:job.id}}).catch(reject));}
      if(['completed','failed','partial'].includes(job.status)||job.status==='cancelled'&&job.tabId===null)finish(job);
    }};
  const raw=id=>({aweme_id:id,desc:'Example',author:{nickname:'Test'},aweme_type:163,
    article_info:{article_title:'Example article',article_content:{markdown:'Example body'}},images:[{url_list:[`https://p3-sign.douyinpic.com/${id}.jpg`]}]});
  const chrome={permissions:{contains:async()=>grant},offscreen:{createDocument:async()=>{}},
    runtime:{sendMessage:async message=>{if(message.type==='MAKE_ZIP'){archives.push(message.entries);return{url:'blob:local',size:30,files:['文章.md','images/001.jpg'],errors:[]};}return{};}},
    downloads:{download:(_options,callback)=>callback(1),search:async()=>[{state:'complete',filename:'one.zip',fileSize:30}]},
    tabs:{create:async data=>{tabs.push(data);return{id:1};},remove:async()=>{},update:async()=>{},
      get:async()=>{await collector.capture(1,{url:'https://www.douyin.com/aweme/v1/web/aweme/post/',data:{aweme_list:[raw('7000000000000000001'),raw('7000000000000000002')]}});return{status:'complete',url:'https://www.douyin.com/user/example'};},
      sendMessage:async(_id,message)=>message.type==='CHECK_ACCESS'?{blocked:login && checks++<2,reason:'login'}:{anchors:[],end:true}}};
  const context=vm.createContext({chrome,LocalStore:store,URL,DOMException,crypto:require('node:crypto').webcrypto,
    setTimeout:callback=>{queueMicrotask(()=>{if(job?.status==='awaiting_permission'&&!cancel)grant=true;callback();});return 1;},clearTimeout:()=>{}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../collector.js'),'utf8'),context);
  collector=vm.runInContext('LocalCollector',context);
  await collector.handle({operation:'CREATE_JOB',scope:'direct',data:{source:'https://www.douyin.com/user/example',options:{images:true,articles:true,video:true}}});
  const timer=setTimeout(()=>reject(new Error('Flow did not finish')),2000);
  let result;try{result=await complete;}finally{clearTimeout(timer);}
  return{result,statuses,items,archives,tabs};
}
test('first use defaults to one post and continues after the official login prompt disappears',async()=>{
  const result=await collect({login:true});
  assert.ok(result.statuses.includes('awaiting_login'));
  assert.equal(result.result.status,'completed');
  assert.equal(result.result.discovered,1);
  assert.equal(result.items.length,1);
  assert.equal(result.archives.length,1);
  assert.equal(result.tabs.length,1);
});
test('granting observed media permission resumes the same task without a retry or another post',async()=>{
  const result=await collect({permission:true});
  assert.ok(result.statuses.includes('awaiting_permission'));
  assert.equal(result.result.status,'completed');
  assert.equal(result.result.finished,1);
  assert.equal(result.archives.length,1);
  assert.equal(result.result.permissionOrigins.length,0);
  assert.equal(result.tabs.length,1);
});
test('cancellation while waiting for permission creates no archive or download',async()=>{
  const result=await collect({permission:true,cancel:true});
  assert.ok(result.statuses.includes('awaiting_permission'));
  assert.equal(result.result.status,'cancelled');
  assert.equal(result.archives.length,0);
  assert.equal(result.items.length,0);
});
