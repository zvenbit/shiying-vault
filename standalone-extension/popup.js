'use strict';
const $ = selector => document.querySelector(selector);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const active = new Set(['queued','discovering','downloading','awaiting_login','awaiting_permission']);
const labels = {queued:'排队中',discovering:'读取作品',downloading:'打包下载',awaiting_login:'等待登录 / 验证',awaiting_permission:'等待授权',completed:'已完成',partial:'部分完成',failed:'获取失败',cancelled:'已取消',interrupted:'已暂停'};
let latest = {jobs:[],origins:[]}, selected = null, selectedSignature = '', refreshing = false, noticeTimer, draftTimer;
async function request(operation, data = {}) {
  const response = await chrome.runtime.sendMessage({type:'DIRECT_REQUEST',operation,data});
  if (!response?.ok) throw new Error(response?.error || '扩展暂时没有响应，请重新打开扩展。');
  return response.result;
}
function notice(text, error = false) {
  clearTimeout(noticeTimer);$('#notice').hidden=false;$('#notice').className=`notice${error?' error':''}`;$('#notice').textContent=text;
  noticeTimer=setTimeout(()=>{$('#notice').hidden=true;},10000);
}
function draft() {
  return {source:$('#source').value,limit:Math.max(1,Math.min(200,Number($('#limit').value)||1)),video:$('#video').checked,
    audio:$('#audio').checked,images:true,articles:true,skip_saved:$('#skip-saved').checked};
}
function corePermission() {return chrome.permissions.request({permissions:['downloads'],origins:DirectSettings.origins});}
function title(job) {
  return job.title || (job.items?.find(item=>item.author)?.author ? `${job.items.find(item=>item.author).author}的作品` : /\/user\//.test(job.url)?'博主作品采集':'抖音内容采集');
}
function actions(job) {
  if (active.has(job.status)) return `<button class="text-button" data-action="cancel" data-job="${escapeHtml(job.id)}">取消</button>${job.tabId?`<button class="text-button" data-action="tab" data-tab="${Number(job.tabId)}">打开抖音页面 ↗</button>`:''}`;
  return `${job.finished?`<button class="text-button" data-action="files" data-job="${escapeHtml(job.id)}">显示 ZIP</button>`:''}${job.status!=='completed'?`<button class="text-button" data-action="retry" data-job="${escapeHtml(job.id)}">重试未完成项</button>`:''}`;
}
function renderJobs() {
  $('#job-count').textContent=latest.jobs.length;
  $('#start').disabled=latest.jobs.some(job=>active.has(job.status));
  if (!latest.jobs.length) return;
  $('#jobs').innerHTML=latest.jobs.slice(0,30).map(job=>{
    const total=Number(job.discovered)||0, processed=(Number(job.finished)||0)+(Number(job.failed)||0);
    return `<article class="job"><div class="job-top"><h3 title="${escapeHtml(job.url)}">${escapeHtml(title(job))}</h3><span class="badge ${escapeHtml(job.status)}">${labels[job.status]||'已记录'}</span></div><p>${escapeHtml(job.message)}</p>${active.has(job.status)?`<progress aria-label="采集进度" max="${Math.max(1,total)}" value="${processed}"></progress>`:''}<small>${job.finished||0} 个已保存${job.failed?` · ${job.failed} 个未完成`:''}${total?` · 本次 ${total} 个`:''}</small><div class="job-actions"><button class="text-button" data-action="detail" data-job="${escapeHtml(job.id)}">查看详情</button>${actions(job)}</div></article>`;
  }).join('');
}
async function refresh() {
  if(refreshing)return;refreshing=true;
  try {
    latest=await request('STATUS');
    $('#version').textContent=`v${latest.version}`;
    $('#connection').textContent=latest.authorized?'已授权 · 使用浏览器登录状态':'首次使用，请授权并登录抖音';
    $('#permissions').hidden=!latest.origins.length;
    $('#domain-list').textContent=latest.origins.map(origin=>new URL(origin).hostname).join('、');
    renderJobs();
    if(selected)await showDetail(selected,false);
  } catch(error){notice(error.message,true);}
  finally {refreshing=false;}
}
async function showDetail(id, open = true) {
  const job=await request('GET_JOB',{id});
  if(!open && selected!==id)return;
  const signature=JSON.stringify(job);
  if(!open && selectedSignature===signature)return;
  selectedSignature=signature;
  const scroll=$('#detail-content').scrollTop;
  selected=id;$('#home').hidden=true;$('#detail').hidden=false;
  $('#detail-content').innerHTML=`<h2 class="detail-title">${escapeHtml(title(job))}</h2><p class="detail-source">${escapeHtml(job.url)}</p><span class="badge ${escapeHtml(job.status)}">${labels[job.status]||'已记录'}</span><p class="detail-source">${escapeHtml(job.message)}</p><div class="job-actions">${actions(job)}</div>${(job.items||[]).map(item=>`<article class="detail-item"><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.author)} · ${item.status==='done'?'已保存':'未完整保存'}</p>${item.error?`<p>${escapeHtml(item.error)}</p>`:''}${(item.files||[]).map(file=>`<button class="file-button" data-file="${escapeHtml(file.id)}">${escapeHtml(file.name)}<br>显示本机文件 ↗</button>`).join('')}${item.metadata?.archive_files?.length?`<details><summary>ZIP 内含 ${item.metadata.archive_files.length} 项</summary><ul>${item.metadata.archive_files.map(name=>`<li>${escapeHtml(name)}</li>`).join('')}</ul></details>`:''}${item.metadata?.text?`<details><summary>查看正文</summary><pre>${escapeHtml(item.metadata.text)}</pre></details>`:''}</article>`).join('')||'<p class="detail-source">正在等待读取作品。</p>'}`;
  if(open)window.scrollTo(0,0);else $('#detail-content').scrollTop=scroll;
}
$('#collect-form').addEventListener('input',()=>{clearTimeout(draftTimer);draftTimer=setTimeout(()=>chrome.storage.local.set({draft:draft()}).catch(()=>{}),150);});
$('#collect-form').addEventListener('submit',async event=>{
  event.preventDefault();const values=draft();$('#start').disabled=true;
  try {
    const permission=corePermission(); // Keep the request in the click's user gesture.
    await chrome.storage.local.set({draft:values});
    if(!await permission)throw new Error('需要抖音访问和下载权限，才能开始采集。');
    await request('CREATE_JOB',{source:values.source,options:values});
    notice('任务已开始。关闭此弹窗后仍会继续，可随时点扩展图标查看进度。');await refresh();
  }catch(error){notice(error.message,true);$('#start').disabled=false;}
});
$('#login').addEventListener('click',async()=>{
  try {if(!await corePermission())throw new Error('请先授权抖音访问和下载权限。');await request('OPEN_LOGIN');}
  catch(error){notice(error.message,true);}
});
$('#grant-media').addEventListener('click',async()=>{
  const button=$('#grant-media');button.disabled=true;
  try {if(!latest.origins.length)return;if(!await chrome.permissions.request({origins:latest.origins}))throw new Error('未授权，任务会继续等待。');notice('授权完成，等待中的任务会自动继续。');await refresh();}
  catch(error){notice(error.message,true);}finally{button.disabled=false;}
});
$('#current-link').addEventListener('click',async()=>{
  try {const [tab]=await chrome.tabs.query({active:true,currentWindow:true});const url=new URL(tab?.url||'');
    if(url.protocol!=='https:'||!['douyin.com','iesdouyin.com'].some(host=>url.hostname===host||url.hostname.endsWith(`.${host}`)))throw new Error('请先切换到抖音作品或博主页面，再打开扩展。');
    $('#source').value=url.href;await chrome.storage.local.set({draft:draft()});
  }catch(error){notice(error.message,true);}
});
$('#expand').addEventListener('click',()=>chrome.tabs.create({url:chrome.runtime.getURL('popup.html')}));
$('#refresh').addEventListener('click',refresh);
$('#back').addEventListener('click',()=>{selected=null;$('#detail').hidden=true;$('#home').hidden=false;});
document.addEventListener('click',async event=>{
  const button=event.target.closest('button[data-action],button[data-file]');if(!button)return;
  button.disabled=true;
  try {
    if(button.dataset.file)await request('SHOW_FILE',{fileId:button.dataset.file});
    else if(button.dataset.action==='detail')await showDetail(button.dataset.job);
    else if(button.dataset.action==='tab'){const tab=await chrome.tabs.update(Number(button.dataset.tab),{active:true});await chrome.windows.update(tab.windowId,{focused:true});}
    else {const operation={cancel:'CANCEL_JOB',retry:'RETRY_JOB',files:'SHOW_JOB_FILES'}[button.dataset.action];if(operation)await request(operation,{id:button.dataset.job});await refresh();}
  }catch(error){notice(error.message,true);}finally{button.disabled=false;}
});
async function init() {
  if(typeof chrome==='undefined'||!chrome.runtime?.id){notice('请将这个文件夹作为浏览器扩展安装，再点击工具栏中的拾映直采。',true);$('#start').disabled=true;return;}
  const saved={...DirectSettings.defaults,...(await chrome.storage.local.get('draft')).draft};
  $('#source').value=saved.source;$('#limit').value=saved.limit;$('#video').checked=saved.video;$('#audio').checked=saved.audio;$('#skip-saved').checked=saved.skip_saved;
  await refresh();setInterval(refresh,2000);
}
init().catch(error=>notice(error.message,true));
