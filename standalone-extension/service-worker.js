'use strict';
importScripts('settings.js', 'storage.js', 'collector.js');

const ownPage = sender => sender?.id === chrome.runtime.id &&
  sender.url?.startsWith(chrome.runtime.getURL(''));
const douyinPage = sender => {
  if (sender?.id !== chrome.runtime.id || !sender.tab?.id || sender.frameId !== 0) return false;
  try {
    const url = new URL(sender.url);
    return url.protocol === 'https:' && ['douyin.com', 'iesdouyin.com'].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {return false;}
};
const corePermissions = {permissions: ['downloads'], origins: DirectSettings.origins};
let registration;
function ensureScripts() {
  if (registration) return registration;
  registration = (async () => {
    if (!await chrome.permissions.contains(corePermissions)) throw new Error('请先授权抖音访问和下载权限。');
    const scripts = [
      {id:'shiying-direct-hook', js:['douyin-hook.js'], world:'MAIN'},
      {id:'shiying-direct-content', js:['douyin-content.js'], world:'ISOLATED'}
    ].map(script => ({...script, matches:DirectSettings.origins, runAt:'document_start', persistAcrossSessions:true}));
    const present = new Set((await chrome.scripting.getRegisteredContentScripts()).map(script => script.id));
    const missing = scripts.filter(script => !present.has(script.id));
    if (missing.length) await chrome.scripting.registerContentScripts(missing);
  })().finally(() => {registration = null;});
  return registration;
}
const allowedOperations = new Set(['CREATE_JOB','RETRY_JOB','CANCEL_JOB','GET_JOB','DELETE_JOB','SHOW_FILE','SHOW_JOB_FILES']);
let mutations = Promise.resolve();
function serialize(operation) {
  const next = mutations.then(operation, operation);
  mutations = next.catch(() => {});
  return next;
}
async function request(message) {
  if (message.operation === 'STATUS') {
    await LocalCollector.recoverStaleJobs();
    const jobs = (await LocalStore.listJobs(DirectSettings.scope)).sort((a,b) => b.created-a.created);
    const origins = [...new Set(jobs.filter(job => job.status !== 'completed' && job.status !== 'cancelled').flatMap(job => job.permissionOrigins || []))];
    const missing = [];
    for (const origin of origins) if (!await chrome.permissions.contains({origins:[origin]})) missing.push(origin);
    return {version:chrome.runtime.getManifest().version, authorized:await chrome.permissions.contains(corePermissions), jobs, origins:missing};
  }
  if (message.operation === 'OPEN_LOGIN') {
    await ensureScripts();
    await chrome.tabs.create({url:'https://www.douyin.com/', active:true});
    return {ok:true};
  }
  if (!allowedOperations.has(message.operation)) throw new Error('不支持的扩展操作。');
  if (['CREATE_JOB','RETRY_JOB'].includes(message.operation)) await ensureScripts();
  return LocalCollector.handle({operation:message.operation, data:message.data || {},
    scope:DirectSettings.scope, owner:'local', origin:chrome.runtime.getURL('')});
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'DIRECT_REQUEST') {
    if (!ownPage(sender) || sender.url !== chrome.runtime.getURL('popup.html')) return false;
    const run = () => request(message);
    const operation = ['CREATE_JOB','RETRY_JOB','CANCEL_JOB','DELETE_JOB'].includes(message.operation) ? serialize(run) : run();
    operation.then(result => respond({ok:true,result})).catch(error => respond({ok:false,error:error.message || '操作失败'}));
    return true;
  }
  if (message?.type === 'ZIP_PROGRESS' && ownPage(sender) && sender.url === chrome.runtime.getURL('offscreen.html')) {
    LocalCollector.zipProgress(message.jobId, message.message).catch(() => {});
  }
  if (message?.type === 'DOUYIN_CAPTURE' && douyinPage(sender)) LocalCollector.capture(sender.tab.id, message.payload).catch(() => {});
  if (message?.type === 'DOUYIN_READY' && douyinPage(sender)) LocalCollector.ready(sender.tab.id).catch(() => {});
  return false;
});
chrome.tabs.onRemoved.addListener(id => LocalCollector.tabClosed(id));
chrome.runtime.onStartup.addListener(() => LocalCollector.recoverStaleJobs(true).catch(() => {}));
