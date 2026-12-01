'use strict';

const objectUrls = new Set();
const zipTasks = new Map();
const MAX_ASSET_BYTES = 700 * 1024 * 1024;
function cancelledError() { return Object.assign(new Error('ZIP 打包已取消'), {name:'AbortError'}); }
function mediaName(name, mime, url) {
  const extensions = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif',
    'video/mp4':'mp4','video/webm':'webm','audio/mpeg':'mp3','audio/mp4':'m4a','audio/aac':'aac','audio/ogg':'ogg','audio/wav':'wav'};
  const extension = extensions[mime] || String(url).split(/[?#]/)[0].match(/\.(mp4|webm|m4a|mp3|aac|ogg|wav|jpg|jpeg|png|webp|gif|avif)$/i)?.[1];
  return extension ? name.replace(/\.[^/.]+$/, '') + '.' + extension.toLowerCase() : name;
}

async function makeZip(message) {
  if (zipTasks.has(message.jobId)) throw new Error('此作品正在打包，请等待或取消后重试');
  const task = new AbortController();
  zipTasks.set(message.jobId, task);
  const requireActive = () => { if (task.signal.aborted) throw cancelledError(); };
  const entries = (message.entries || []).filter(entry => entry.type === 'text').map(entry => ({
    name: entry.name, data: String(entry.content || ''), mime: entry.mime || 'text/plain;charset=utf-8'
  }));
  const errors = [];
  const renamed = new Map();
  let pending = 0;
  for (const entry of message.entries || []) if (entry.type === 'remote') pending += 1;
  let processed = 0;
  async function report() {
    try { await chrome.runtime.sendMessage({type: 'ZIP_PROGRESS', jobId: message.jobId,
      message: `正在打包第 ${processed} / ${pending} 个媒体文件`}); } catch {}
  }
  const heartbeat = setInterval(() => { report().catch(() => {}); }, 15000);
  try {
    for (const entry of message.entries || []) {
      requireActive();
      if (entry.type !== 'remote') continue;
      let lastError;
      for (const url of entry.urls || []) {
        try {
          const controller = new AbortController();
          const abort = () => controller.abort();
          task.signal.addEventListener('abort', abort, {once:true});
          const timeout = setTimeout(() => controller.abort(), 120000);
          try {
            const response = await fetch(url, {credentials: 'include', redirect: 'follow', signal: controller.signal,
              referrer: 'https://www.douyin.com/', referrerPolicy: 'strict-origin-when-cross-origin'});
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const blob = await response.blob();
            if (!blob.size) throw new Error('素材文件为空');
            if (blob.size > MAX_ASSET_BYTES) throw new Error('素材超过 700 MB，已跳过');
            const mime = blob.type.toLowerCase().split(';')[0];
            if (mime.startsWith('text/') || /json|xml/.test(mime)) throw new Error('媒体地址返回了网页或错误信息');
            if (/^(image|audio|video)\//.test(mime) && entry.mime && mime.split('/')[0] !== entry.mime.split('/')[0]) throw new Error('返回的媒体类型与作品不符');
            const name = mediaName(entry.name, mime, url);
            if (name !== entry.name) renamed.set(entry.name, name);
            entries.push({name, data: blob, mime: mime || entry.mime});
            lastError = null;
          } finally { clearTimeout(timeout); task.signal.removeEventListener('abort', abort); }
          if (!lastError) break;
        } catch (error) { requireActive(); lastError = error; }
      }
      processed += 1;
      await report();
      if (lastError) errors.push(`${entry.name}：${lastError.message || '下载失败'}`);
    }
    requireActive();
    for (const entry of entries) if (typeof entry.data === 'string') {
      for (const [before, after] of renamed) entry.data = entry.data.split(before).join(after);
    }
    if (errors.length) {
      const detail = `以下素材未能下载，ZIP 中可能缺少对应文件：\n\n${errors.join('\n')}\n`;
      const note = entries.find(entry => entry.name === '采集说明.txt');
      if (note) note.data = `${note.data}\n${detail}`;
      else entries.push({name:'采集说明.txt', data:detail, mime:'text/plain;charset=utf-8'});
    }
    const blob = await ShiYingZip.pack(entries);
    requireActive();
    const url = URL.createObjectURL(blob);
    objectUrls.add(url);
    return {url, size: blob.size, files: entries.map(entry => entry.name), errors};
  } finally {
    clearInterval(heartbeat);
    zipTasks.delete(message.jobId);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'CANCEL_ZIP') {
    zipTasks.get(message.jobId)?.abort();
    sendResponse({ok:true});
    return false;
  }
  if (message?.type === 'MAKE_ZIP') {
    makeZip(message).then(sendResponse).catch(error => sendResponse({error: error.message || '本机 ZIP 生成失败', cancelled:error.name === 'AbortError'}));
    return true;
  }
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
