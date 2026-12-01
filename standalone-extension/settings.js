'use strict';
globalThis.DirectSettings = Object.freeze({
  scope: 'shiying-direct-only',
  origins: ['https://www.douyin.com/*', 'https://v.douyin.com/*', 'https://douyin.com/*',
    'https://www.iesdouyin.com/*', 'https://iesdouyin.com/*'],
  defaults: {source: '', limit: 1, video: true, audio: false, images: true, articles: true, skip_saved: true}
});
