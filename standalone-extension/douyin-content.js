'use strict';

(() => {
  const marker = '__shiying_direct_douyin_response_v1__';
  const postMessage = message => {
    try { chrome.runtime.sendMessage(message, () => {void chrome.runtime.lastError;}); } catch {}
  };
  window.addEventListener('message', event => {
    if (event.source !== window || !event.data || event.data.marker !== marker ||
        typeof event.data.url !== 'string' || !event.data.data || typeof event.data.data !== 'object') return;
    try {
      const url = new URL(event.data.url);
      if (!(url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com') ||
            url.hostname === 'iesdouyin.com' || url.hostname.endsWith('.iesdouyin.com'))) return;
      postMessage({type: 'DOUYIN_CAPTURE', payload: {url: url.href, data: event.data.data}});
    } catch {}
  });
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'CHECK_ACCESS') {
      const text = document.body?.innerText || '';
      const verification = ['请完成下方验证', '拖动滑块', '安全验证', '访问过于频繁'].some(value => text.includes(value));
      const login = ['扫码登录', '登录后查看完整', '登录后查看作品', '登录后即可观看'].some(value => text.includes(value));
      sendResponse({blocked: verification || login, reason: verification ? 'verification' : login ? 'login' : ''});
      return false;
    }
    if (message?.type === 'SCROLL_PROFILE') {
      window.scrollTo({top: document.documentElement.scrollHeight, behavior: 'instant'});
      const anchors = [...document.querySelectorAll('[id^="semiTabPanel"] a[href], #user_detail_element a[href], [data-e2e="user-post-list"] a[href]')]
        .map(a => ({url: a.href, title: a.innerText || a.getAttribute('aria-label') || ''}))
        .filter(a => a.url.startsWith('https://www.douyin.com/'));
      const body = document.body?.innerText || '';
      sendResponse({anchors, end: ['暂时没有更多了', '没有更多作品', '已加载全部'].some(text => body.includes(text)), blocked: ['请完成下方验证', '拖动滑块', '安全验证', '访问过于频繁'].some(text => body.includes(text))});
      return false;
    }
    if (message?.type === 'READ_ARTICLE') {
      const selectors = ['article', '[data-e2e="article-content"]', '[class*="article-content"]', '[class*="articleContent"]'];
      const candidates = selectors.flatMap(selector => [...document.querySelectorAll(selector)]);
      const article = candidates.map(node => ({text: node.innerText || '', images: [...node.querySelectorAll('img')].map(img => img.currentSrc || img.src)}))
        .filter(item => item.text.length > 200).sort((a,b) => b.text.length - a.text.length)[0];
      sendResponse(article || null);
      return false;
    }
    return false;
  });
  postMessage({type: 'DOUYIN_READY'});
})();
