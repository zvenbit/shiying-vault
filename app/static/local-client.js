'use strict';

(() => {
  const channel = '__shiying_local_extension_v1__';
  const pending = new Map();
  const readyWaiters = new Set();
  let ready = false;

  function hello() {
    window.postMessage({channel, type: 'HELLO'}, location.origin);
  }
  function setReady() {
    ready = true;
    for (const resolve of readyWaiters) resolve(true);
    readyWaiters.clear();
  }
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== channel) return;
    const message = event.data;
    if (message.type === 'READY') { setReady(); return; }
    if (message.type !== 'RESPONSE' || typeof message.id !== 'string') return;
    const request = pending.get(message.id);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(message.id);
    message.error || message.response?.error
      ? request.reject(new Error(message.error || message.response.error))
      : request.resolve(message.response);
  });

  async function waitReady() {
    if (ready) return true;
    hello();
    return new Promise(resolve => {
      const finish = value => { clearTimeout(timer); readyWaiters.delete(finish); resolve(value); };
      const timer = setTimeout(() => finish(false), 1400);
      readyWaiters.add(finish);
    });
  }

  async function request(operation, data = {}) {
    if (!await waitReady()) throw new Error('尚未连接拾映浏览器扩展。请下载并安装扩展，在当前拾映页面授权后刷新。');
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('本机扩展响应超时，请确认扩展已启用并刷新页面。'));
      }, operation === 'CREATE_JOB' ? 15000 : 30000);
      pending.set(id, {resolve, reject, timer});
      window.postMessage({channel, type: 'REQUEST', id, operation, data}, location.origin);
    });
  }

  window.SHIYING_LOCAL = Object.freeze({request, get ready() { return ready; }});
  hello();
})();
