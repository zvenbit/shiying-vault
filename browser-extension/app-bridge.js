'use strict';

(() => {
  const CHANNEL = '__shiying_local_extension_v1__';
  if (window.__shiyingLocalBridgeInstalled) return;
  Object.defineProperty(window, '__shiyingLocalBridgeInstalled', {value: true});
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
      const response = await chrome.runtime.sendMessage({
        type: 'APP_REQUEST', origin: location.origin,
        operation: request.operation, data: request.data || {}
      });
      window.postMessage({channel: CHANNEL, type: 'RESPONSE', id: request.id, response}, location.origin);
    } catch (error) {
      window.postMessage({channel: CHANNEL, type: 'RESPONSE', id: request.id, error: error.message || '本地扩展暂时不可用'}, location.origin);
    }
  });
  window.postMessage({channel: CHANNEL, type: 'READY'}, location.origin);
})();
