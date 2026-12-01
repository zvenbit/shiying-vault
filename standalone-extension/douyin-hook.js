'use strict';

(() => {
  if (window.__shiyingDirectDouyinHook) return;
  Object.defineProperty(window, '__shiyingDirectDouyinHook', {value: true});
  const marker = '__shiying_direct_douyin_response_v1__';
  const relevant = value => {
    try {
      const url = new URL(value, location.href);
      return /\/(?:aweme|article)\//.test(url.pathname) &&
        (url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com') ||
         url.hostname === 'iesdouyin.com' || url.hostname.endsWith('.iesdouyin.com'));
    } catch { return false; }
  };
  const emit = async (url, response) => {
    try {
      if (!relevant(url) || !response?.ok || !/json/i.test(response.headers.get('content-type') || '')) return;
      const length = Number(response.headers.get('content-length') || 0);
      if (length > 8 * 1024 * 1024) return;
      const data = await response.clone().json();
      const encoded = JSON.stringify(data);
      if (encoded.length <= 8 * 1024 * 1024) window.postMessage({marker, url: new URL(url, location.href).href, data}, '*');
    } catch {}
  };
  const nativeFetch = window.fetch;
  window.fetch = function(input, init) {
    const requestUrl = typeof input === 'string' ? input : input?.url || '';
    const promise = nativeFetch.apply(this, arguments);
    // Handle failures on our observer branch; keep the original request result for the page.
    promise.then(response => emit(requestUrl || response.url, response)).catch(() => {});
    return promise;
  };
  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__shiyingRequestUrl = String(url || '');
    return nativeOpen.apply(this, arguments);
  };
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function() {
    this.addEventListener('load', () => {
      try {
        if (!relevant(this.responseURL || this.__shiyingRequestUrl) || this.status < 200 || this.status >= 300) return;
        const type = (this.getResponseHeader('content-type') || '').toLowerCase();
        if (!type.includes('json')) return;
        const data = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
        const encoded = JSON.stringify(data);
        if (encoded.length <= 8 * 1024 * 1024) window.postMessage({marker, url: this.responseURL || this.__shiyingRequestUrl, data}, '*');
      } catch {}
    }, {once: true});
    return nativeSend.apply(this, arguments);
  };
})();
