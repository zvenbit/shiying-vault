'use strict';

const $ = selector => document.querySelector(selector);
$('#extension-version').textContent = `版本 ${chrome.runtime.getManifest().version} · 每篇作品一个 ZIP`;
const douyinOrigins = [
  'https://www.douyin.com/*',
  'https://v.douyin.com/*',
  'https://douyin.com/*',
  'https://www.iesdouyin.com/*',
  'https://iesdouyin.com/*'
];

async function showZipPermission() {
  const section = $('#zip-permission');
  try {
    const result = await chrome.runtime.sendMessage({type: 'GET_ZIP_PERMISSION_ORIGINS'});
    section.hidden = !result?.origins?.length;
    section.dataset.origins = JSON.stringify(result?.origins || []);
    $('#zip-domains').textContent = (result?.origins || []).map(origin => new URL(origin).hostname).join('、');
  } catch { section.hidden = true; }
}

$('#authorize-zip').addEventListener('click', async () => {
  const button = $('#authorize-zip');
  const status = $('#status');
  button.disabled = true;
  try {
    const origins = JSON.parse($('#zip-permission').dataset.origins || '[]');
    if (!origins.length) throw new Error('当前没有等待授权的媒体域名。');
    const granted = await chrome.permissions.request({origins});
    if (!granted) throw new Error('未授权媒体域名。回到拾映任务详情即可重新授权或重试。');
    $('#zip-permission').hidden = true;
    status.textContent = '授权完成。请回到拾映任务详情，点击“重试”重新打包。';
  } catch (error) { status.textContent = error.message || '媒体域名授权失败'; }
  finally { button.disabled = false; }
});

$('#connect').addEventListener('click', async () => {
  const button = $('#connect');
  const status = $('#status');
  button.disabled = true;
  status.textContent = '';
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    if (!tab?.id || !tab.url) throw new Error('请先打开你的拾映站点，再点扩展按钮。');
    const page = new URL(tab.url);
    if (!['https:', 'http:'].includes(page.protocol) || page.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(page.hostname)) {
      throw new Error('当前页面不是安全的拾映网址。');
    }
    const sitePattern = `${page.origin}/*`;
    const granted = await chrome.permissions.request({
      permissions: ['downloads'],
      origins: [sitePattern, ...douyinOrigins]
    });
    if (!granted) throw new Error('需要授权拾映站点、抖音网页和本机下载权限。');
    const result = await chrome.runtime.sendMessage({type: 'REGISTER_SITE', origin: page.origin, tabId: tab.id});
    if (!result?.ok) throw new Error(result?.error || '扩展连接失败，请刷新拾映网页后重试。');
    status.textContent = `已连接：${page.host}。刷新网页后即可本地采集。`;
    button.textContent = '已授权当前站点';
  } catch (error) {
    status.textContent = error.message || '连接失败';
  } finally {
    button.disabled = false;
  }
});

showZipPermission();
