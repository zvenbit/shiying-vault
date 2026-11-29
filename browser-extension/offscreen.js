'use strict';

const objectUrls = new Set();
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'MAKE_TEXT_BLOB') {
    const blob = new Blob([String(message.text || '')], {type: String(message.mime || 'text/plain;charset=utf-8')});
    const url = URL.createObjectURL(blob);
    objectUrls.add(url);
    sendResponse({url});
    return false;
  }
  if (message?.type === 'REVOKE_TEXT_BLOB') {
    if (objectUrls.has(message.url)) {
      URL.revokeObjectURL(message.url);
      objectUrls.delete(message.url);
    }
    sendResponse({ok: true});
  }
  return false;
});
