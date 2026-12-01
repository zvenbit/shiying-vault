'use strict';

importScripts('storage.js', 'workspaces.js', 'collector.js');

const SITE_KEY = 'authorizedSites';
const DOUYIN_MATCHES = [
  'https://www.douyin.com/*', 'https://v.douyin.com/*', 'https://douyin.com/*',
  'https://www.iesdouyin.com/*', 'https://iesdouyin.com/*'
];
const DO_CONTENT_ID = 'shiying-douyin-content-v1';
const DO_HOOK_ID = 'shiying-douyin-hook-v1';

async function authorizedSites() {
  const result = await chrome.storage.local.get(SITE_KEY);
  return result[SITE_KEY] || [];
}

async function registerScript(script) {
  try { await chrome.scripting.unregisterContentScripts({ids: [script.id]}); } catch {}
  await chrome.scripting.registerContentScripts([script]);
}

function originScriptId(origin) {
  let first = 2166136261, second = 2246822519;
  for (const char of origin) {
    const point = char.codePointAt(0);
    first = Math.imul(first ^ point, 16777619);
    second = Math.imul(second ^ point, 3266489917);
  }
  return `shiying-app-${(first >>> 0).toString(16)}-${(second >>> 0).toString(16)}`;
}

async function registerSite(origin, tabId) {
  const url = new URL(origin);
  if (!['https:', 'http:'].includes(url.protocol) ||
      url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('拾映站点地址无效。');
  }
  const hostPattern = `${url.origin}/*`;
  const required = {permissions: ['downloads'], origins: [hostPattern, ...DOUYIN_MATCHES]};
  if (!await chrome.permissions.contains(required)) throw new Error('尚未授权拾映站点、抖音网页和下载权限。');

  const siteId = originScriptId(url.origin);
  await registerScript({id: siteId, matches: [hostPattern], js: ['app-bridge.js'], runAt: 'document_start', persistAcrossSessions: true});
  await registerScript({id: DO_HOOK_ID, matches: DOUYIN_MATCHES, js: ['douyin-hook.js'], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: true});
  await registerScript({id: DO_CONTENT_ID, matches: DOUYIN_MATCHES, js: ['douyin-content.js'], runAt: 'document_start', world: 'ISOLATED', persistAcrossSessions: true});
  const sites = new Set(await authorizedSites());
  sites.add(url.origin);
  await chrome.storage.local.set({[SITE_KEY]: [...sites]});
  if (tabId) await chrome.scripting.executeScript({target: {tabId}, files: ['app-bridge.js']});
  return {ok: true, origin: url.origin};
}

function trustedAppMessage(message, sender) {
  if (!message?.origin || !sender?.tab?.id || sender.frameId !== 0) return false;
  try {
    const senderOrigin = new URL(sender.url).origin;
    return senderOrigin === message.origin;
  } catch { return false; }
}

async function handleAppMessage(message, sender) {
  if (!trustedAppMessage(message, sender)) throw new Error('拾映本地连接来源无效。');
  const sites = await authorizedSites();
  if (!sites.includes(message.origin)) throw new Error('请先从扩展菜单授权当前拾映站点。');
  // Serialize selection and task creation so another tab cannot change the active
  // workspace between a scope check and writing the new task.
  return LocalWorkspaces.run(message.origin, async () => {
    await LocalCollector.recoverStaleJobs();
    const state = await LocalWorkspaces.current(message.origin);
    const data = message.data || {};
    if (data.workspaceId && data.workspaceId !== state.selected) {
      throw new Error('本机空间已在其他页面切换，请刷新后重试。');
    }
    if (message.operation === 'LIST_WORKSPACES') return state;
    if (message.operation === 'SELECT_WORKSPACE') return LocalWorkspaces.select(message.origin, data.id);
    const owner = state.selected;
    const result = await LocalCollector.handle({operation: message.operation, data,
      scope: `${message.origin}|${owner}`, origin: message.origin, owner, tabId: sender.tab.id});
    if (message.operation === 'PING') return {...result,
      features: [...result.features, 'accountless_workspaces_v1'], workspaces: state};
    return result;
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'GET_ZIP_PERMISSION_ORIGINS') {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    (async () => {
      const origins = [...new Set((await LocalStore.listAllJobs()).flatMap(job => job.permissionOrigins || []))];
      const missing = [];
      for (const origin of origins) if (!await chrome.permissions.contains({origins: [origin]})) missing.push(origin);
      return missing;
    })().then(origins => sendResponse({origins})).catch(error => sendResponse({error: error.message}));
    return true;
  }
  if (message?.type === 'ZIP_PROGRESS') {
    if (sender.url?.startsWith(chrome.runtime.getURL(''))) LocalCollector.zipProgress(message.jobId, message.message).catch(() => {});
    return false;
  }
  if (message?.type === 'REGISTER_SITE') {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    registerSite(message.origin, message.tabId).then(sendResponse).catch(error => sendResponse({ok: false, error: error.message}));
    return true;
  }
  if (message?.type === 'DOUYIN_CAPTURE') {
    LocalCollector.capture(sender.tab?.id, message.payload).catch(() => {});
    return false;
  }
  if (message?.type === 'DOUYIN_READY') {
    LocalCollector.ready(sender.tab?.id).catch(() => {});
    return false;
  }
  if (message?.type === 'APP_REQUEST') {
    handleAppMessage(message, sender).then(sendResponse).catch(error => sendResponse({error: error.message}));
    return true;
  }
  return false;
});

chrome.tabs.onRemoved.addListener(tabId => LocalCollector.tabClosed(tabId));
chrome.runtime.onStartup.addListener(() => {
  LocalCollector.recoverStaleJobs(true).catch(() => {});
});
