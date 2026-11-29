'use strict';

(() => {
  const CHANNEL = '__shiying_local_extension_v1__';
  if (window.__shiyingLocalBridgeInstalled) return;
  Object.defineProperty(window, '__shiyingLocalBridgeInstalled', {value: true});
  let ownerCache = '';
  let ownerCacheUntil = 0;

  async function currentOwner() {
    if (ownerCache && Date.now() < ownerCacheUntil) return ownerCache;
    const response = await fetch(new URL('/api/me', location.origin), {
      credentials: 'include', cache: 'no-store', headers: {'Accept': 'application/json'}
    });
    if (!response.ok) throw new Error('拾映登录已失效，请重新登录后继续。');
    const user = await response.json();
    if (typeof user.id !== 'string' || !user.id) throw new Error('无法确认当前拾映账号，请重新登录。');
    ownerCache = user.id;
    ownerCacheUntil = Date.now() + 2500;
    return ownerCache;
  }

  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const request = event.data;
    if (request?.channel === CHANNEL && request.type === 'HELLO') {
      window.postMessage({channel: CHANNEL, type: 'READY'}, location.origin);
      return;
    }
    if (!request || request.channel !== CHANNEL || request.type !== 'REQUEST' ||
        typeof request.id !== 'string' || typeof request.operation !== 'string') return;
    try {
      const owner = await currentOwner();
      const response = await chrome.runtime.sendMessage({
        type: 'APP_REQUEST', origin: location.origin, owner,
        operation: request.operation, data: request.data || {}
      });
      window.postMessage({channel: CHANNEL, type: 'RESPONSE', id: request.id, response}, location.origin);
    } catch (error) {
      window.postMessage({channel: CHANNEL, type: 'RESPONSE', id: request.id, error: error.message || '本地扩展暂时不可用'}, location.origin);
    }
  });
  window.postMessage({channel: CHANNEL, type: 'READY'}, location.origin);
})();
