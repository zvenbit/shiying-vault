'use strict';

const LocalCollector = (() => {
  const sessions = new Map();
  const jobsByTab = new Map();
  const ID = /^\d{15,25}$/;
  const mediaDomains = ['douyin.com', 'iesdouyin.com', 'douyincdn.com', 'douyinvod.com', 'douyinpic.com', 'byteimg.com',
    'douyinstatic.com', 'bytegoofy.com', 'bytecdn.cn', 'bytecdn.com', 'zjcdn.com', 'snssdk.com', 'amemv.com', 'pstatp.com',
    'bytedance.com', 'bytednsdoc.com', 'bytegecko.com', 'bytetos.com', 'ibytedtos.com', 'volccdn.com', 'toutiao.com',
    'toutiaoimg.com', 'ixigua.com', 'bdstatic.com'];
  const mediaHosts = new Set(['lf-cdn-tos.bytescm.com', 'lf-rc1.yhgfb-cn-static.com', 'lf-rc2.yhgfb-cn-static.com',
    'lf-ucenter-web.yhgfb-cn-static.com', 'vcs.zijieapi.com', 'auth.zijieapi.com']);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const hostAllowed = host => host === 'douyin.com' || host.endsWith('.douyin.com') || host === 'iesdouyin.com' || host.endsWith('.iesdouyin.com');
  const unique = values => [...new Set(values)];

  function extractUrl(value) {
    const text = String(value || '').replace(/\\\//g, '/').replace(/\\:/g, ':').replace(/&amp;/g, '&');
    const match = text.match(/https?:\/\/[^\s<>"\u3000]+/i);
    if (!match) throw new Error('请粘贴包含抖音链接的分享文案或主页链接。');
    const url = new URL(match[0].replace(/[，。；！）)\]}》]+$/g, ''));
    if (url.protocol !== 'https:' || !hostAllowed(url.hostname) || url.username || url.password || url.port && url.port !== '443') {
      throw new Error('仅支持 HTTPS 抖音分享、作品或博主主页链接。');
    }
    return url.href;
  }

  function postId(value) {
    try {
      const url = new URL(value);
      const match = url.pathname.match(/\/(?:video|note|article)\/(\d{15,25})/);
      const id = match?.[1] || url.searchParams.get('modal_id') || '';
      return ID.test(id) ? id : '';
    } catch { return ''; }
  }

  function urls(value) {
    if (typeof value === 'string') {
      const normalized = value.startsWith('http://') ? 'https://' + value.slice(7) : value;
      try {
        const url = new URL(normalized);
        const host = url.hostname.toLowerCase();
        const allowed = url.protocol === 'https:' && !url.username && !url.password && (!url.port || url.port === '443') &&
          (mediaHosts.has(host) || mediaDomains.some(domain => host === domain || host.endsWith(`.${domain}`)));
        return allowed ? [url.href] : [];
      } catch { return []; }
    }
    if (Array.isArray(value)) return value.flatMap(urls);
    if (value && typeof value === 'object') return urls(value.url_list || value.urlList || value.url || value.src || []);
    return [];
  }

  function walkPosts(data, out = [], depth = 0) {
    if (depth > 12 || data == null) return out;
    if (Array.isArray(data)) {
      for (const value of data) walkPosts(value, out, depth + 1);
      return out;
    }
    if (typeof data !== 'object') return out;
    const id = String(data.aweme_id || data.awemeId || '');
    if (ID.test(id) && ['desc', 'video', 'images', 'article_info', 'articleInfo'].some(key => key in data)) {
      out.push(data);
      return out;
    }
    for (const value of Object.values(data)) if (value && typeof value === 'object') walkPosts(value, out, depth + 1);
    return out;
  }

  function normalize(raw) {
    const id = String(raw.aweme_id || raw.awemeId || '');
    const author = raw.author || {};
    const article = raw.article_info || raw.articleInfo || {};
    const images = raw.images || raw.image_post_info?.images || [];
    const video = raw.video || {};
    const kind = article.article_content || article.articleContent || article.article_title || raw.aweme_type === 163
      ? 'article' : images.length ? 'image' : 'video';
    const variants = [...(video.bit_rate || video.bitRate || [])].sort((a, b) => (b.bit_rate || b.bitRate || 0) - (a.bit_rate || a.bitRate || 0));
    const videoUrls = variants.flatMap(v => urls(v.play_addr || v.playAddr));
    videoUrls.push(...urls(video.play_addr || video.playAddr || video.play_addr_h264));
    const music = raw.music || {};
    let body = article.article_content || article.articleContent || {};
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const text = typeof body?.markdown === 'string' ? body.markdown : '';
    const articleImages = [...text.matchAll(/!\[[^\]]*\]\((https:\/\/[^\s)]+)(?:\s+[^)]*)?\)/g)].map(m => m[1]);
    const title = article.article_title || article.articleTitle || raw.desc || `作品 ${id}`;
    const rawImageGroups = images.filter(x => x && typeof x === 'object').map(x => urls(x.display_image || x)).filter(x => x.length);
    const articleImageGroups = unique(articleImages).map(url => urls(url)).filter(x => x.length);
    const orderedImageGroups = kind === 'article' ? [...articleImageGroups, ...rawImageGroups] : rawImageGroups;
    const seenImageUrls = new Set();
    const imageGroups = orderedImageGroups.filter(group => {
      if (group.some(url => seenImageUrls.has(url))) return false;
      group.forEach(url => seenImageUrls.add(url));
      return true;
    });
    return {
      id, title: String(title), author: String(author.nickname || ''),
      kind, published: Number(raw.create_time || raw.createTime || 0),
      url: `https://www.douyin.com/${kind === 'article' ? 'article' : kind === 'image' ? 'note' : 'video'}/${id}`,
      video_urls: unique(videoUrls).slice(0, 4), images: imageGroups, audio_urls: urls(music.play_url || music.playUrl),
      cover_urls: urls(video.cover || video.origin_cover), text,
      article_has_more: article.has_more === true, statistics: raw.statistics || {}
    };
  }

  async function save(job) {
    await LocalStore.putJob(job);
    const waiting = ['awaiting_login', 'awaiting_permission'].includes(job.status);
    try {
      await chrome.action?.setBadgeText({text:waiting?'!':job.status==='completed'?'✓':job.status==='failed'?'!':['queued','discovering','downloading'].includes(job.status)?'…':''});
      await chrome.action?.setBadgeBackgroundColor({color:waiting?'#b76b12':'#5753ce'});
    } catch {}
  }
  function update(job, values) { Object.assign(job, values, {updated: Date.now() / 1000}); return save(job); }

  async function tabMessage(tabId, message) {
    try { return await chrome.tabs.sendMessage(tabId, message); }
    catch { throw new Error('抖音页面脚本未就绪，请刷新抖音标签页后重试。'); }
  }

  async function waitComplete(tabId, timeout = 45000) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('抖音页面加载超时。')), timeout);
      const listener = (id, change) => { if (id === tabId && change.status === 'complete') finish(); };
      function finish(error) {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        error ? reject(error) : resolve();
      }
      chrome.tabs.onUpdated.addListener(listener);
    });
  }

  function sessionFor(tabId) {
    if (!sessions.has(tabId)) sessions.set(tabId, {posts: new Map(), links: new Map(), detailIds: new Set(), detailProblems: new Map(), hasMore: null, ready: false, currentDetail: ''});
    return sessions.get(tabId);
  }

  async function capture(tabId, payload) {
    const session = sessions.get(tabId);
    if (!session || !payload?.data || !payload?.url) return;
    let url;
    try { url = new URL(payload.url); } catch { return; }
    if (!hostAllowed(url.hostname) || !/(?:\/aweme\/|\/article\/)/.test(url.pathname)) return;
    const isPost = url.pathname.includes('/aweme/post/');
    const isDetail = url.pathname.includes('/aweme/detail/') || url.pathname.includes('/article/') && /detail/i.test(url.pathname);
    if (isPost && typeof payload.data.has_more === 'boolean') session.hasMore = payload.data.has_more;
    for (const raw of walkPosts(payload.data)) {
      const post = normalize(raw);
      if (!ID.test(post.id) || session.currentDetail && isDetail && post.id !== session.currentDetail) continue;
      session.posts.set(post.id, post);
      if (isDetail) session.detailIds.add(post.id);
    }
  }

  async function ready(tabId) { if (sessions.has(tabId)) sessions.get(tabId).ready = true; }
  function tabClosed(tabId) {
    const jobId = jobsByTab.get(tabId);
    if (jobId) cancelWork(jobId).catch(() => {});
    sessions.delete(tabId);
    jobsByTab.delete(tabId);
  }

  const runState = {cancelled: new Set(), downloads: new Map(), running: new Set()};
  async function waitForAccess(job, tabId) {
    const previous = job.status;
    for (let attempt = 0; attempt < 200; attempt++) {
      if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
      const access = await tabMessage(tabId, {type:'CHECK_ACCESS'});
      if (!access?.blocked) {
        if (job.status === 'awaiting_login') await update(job, {status:previous, message:'登录或验证已完成，继续采集'});
        return;
      }
      await update(job, {status:'awaiting_login', message:access.reason === 'verification'
        ? '请在抖音标签页完成安全验证，完成后自动继续（最多等待 10 分钟）'
        : '请在抖音标签页登录，完成后自动继续（最多等待 10 分钟）'});
      await delay(3000);
    }
    throw new Error('等待抖音登录或验证超时；完成后请重试此任务。');
  }
  async function cancelWork(jobId) {
    runState.cancelled.add(jobId);
    const downloadId = runState.downloads.get(jobId);
    if (downloadId !== undefined) await chrome.downloads.cancel(downloadId).catch(() => {});
    await chrome.runtime.sendMessage({type:'CANCEL_ZIP',jobId}).catch(() => {});
  }
  async function collectIds(job, tabId, resolvedUrl, priorIds) {
    const session = sessions.get(tabId);
    const singleId = postId(resolvedUrl);
    if (singleId) return {ids: priorIds.has(singleId) ? [] : [singleId], warnings: [], filtered: priorIds.has(singleId) ? 1 : 0};
    if (!new URL(resolvedUrl).pathname.includes('/user/')) throw new Error('分享链接没有跳转到作品或博主主页。');
    let previousCount = -1, stagnant = 0, ended = false, links = new Map();
    const limit = Math.max(1, Math.min(200, Number(job.options.limit) || 1));
    for (let step = 0; step < 80; step++) {
      if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
      await waitForAccess(job, tabId);
      const page = await tabMessage(tabId, {type: 'SCROLL_PROFILE'});
      for (const link of page?.anchors || []) {
        const id = postId(link.url);
        if (id) links.set(id, link);
      }
      const observed = unique([...session.posts.keys(), ...links.keys()]);
      const filtered = observed.filter(id => priorIds.has(id)).length;
      const ids = observed.filter(id => !priorIds.has(id));
      await update(job, {status: 'discovering', discovered: ids.length, filtered, message: `正在读取作品列表，已过滤 ${filtered} 个本机已保存作品`});
      if (ids.length >= limit) return {ids: ids.slice(0, limit), warnings: ['已达到本次设置的数量上限；不代表博主全部作品。'], filtered, links};
      ended = session.hasMore === false || Boolean(page?.end);
      if (ended) break;
      stagnant = observed.length === previousCount ? stagnant + 1 : 0;
      if (stagnant >= 5) break;
      previousCount = observed.length;
      if (page?.blocked) throw new Error('抖音要求登录或安全验证。请在新打开的抖音标签页完成后重试。');
      await delay(1600);
    }
    const observed = unique([...session.posts.keys(), ...links.keys()]);
    const ids = observed.filter(id => !priorIds.has(id));
    if (!ids.length && !observed.some(id => priorIds.has(id))) throw new Error('未读取到公开作品。请确认已经登录抖音，或稍后重试。');
    return {ids: ids.slice(0, limit), warnings: ended ? [] : ['列表已停止继续加载；无法确认已读到该博主的全部作品。'], filtered: observed.filter(id => priorIds.has(id)).length, links};
  }

  function safeName(value, max = 60) {
    return String(value || '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim().replace(/[ .]+$/g, '').slice(0, max) || '未命名';
  }
  function download(url, filename) {
    const options = {url, filename, saveAs: false, conflictAction: 'uniquify'};
    return new Promise((resolve, reject) => {
      chrome.downloads.download(options, id => {
        const error = chrome.runtime.lastError;
        error ? reject(new Error(error.message || '浏览器下载失败')) : resolve(id);
      });
    });
  }
  async function waitDownload(id, timeout = 120000, job = null) {
    const check = async () => (await chrome.downloads.search({id}))[0];
    const first = await check();
    if (!first) throw new Error('浏览器未创建下载任务');
    if (first.state === 'complete') return first;
    if (first.state === 'interrupted') throw new Error('下载中断：' + (first.error || '未知原因'));
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => finish(new Error('下载超时')), timeout);
      // Periodic Downloads API calls keep this MV3 worker active during long transfers.
      const heartbeat = setInterval(async () => {
        try {
          if (job && runState.cancelled.has(job.id)) { await chrome.downloads.cancel(id).catch(() => {}); finish(new DOMException('已取消', 'AbortError')); return; }
          const item = await check();
          if (item?.state === 'complete') { finish(null, item); return; }
          if (item?.state === 'interrupted') { finish(new Error('下载中断：' + (item.error || '未知原因'))); return; }
          if (job) await update(job, {message: item?.totalBytes > 0 && item?.bytesReceived >= 0
            ? `正在下载本机文件（${Math.min(99, Math.floor(item.bytesReceived / item.totalBytes * 100))}%）`
            : '正在下载本机文件'});
        } catch {}
      }, 10000);
      const listener = delta => {
        if (delta.id !== id) return;
        if (delta.state?.current === 'complete') check().then(item => finish(null, item));
        if (delta.state?.current === 'interrupted') check().then(item => finish(new Error('下载中断：' + (item?.error || '未知原因'))));
      };
      function finish(error, item) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(heartbeat);
        chrome.downloads.onChanged.removeListener(listener);
        error ? reject(error) : resolve(item);
      }
      chrome.downloads.onChanged.addListener(listener);
    });
  }
  async function ensureOffscreen() {
    try {
      await chrome.offscreen.createDocument({url: 'offscreen.html', reasons: ['BLOBS'], justification: 'Create one local ZIP archive for each Douyin post'});
    } catch (error) {
      if (!/single offscreen document/i.test(error.message || '')) throw error;
    }
  }
  function requiredOrigins(entries) {
    return unique(entries.filter(entry => entry.type === 'remote').flatMap(entry => entry.urls || [])
      .map(url => { try { return `${new URL(url).origin}/*`; } catch { return ''; } }).filter(Boolean));
  }
  async function saveZip(job, post, entries) {
    if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
    const origins = requiredOrigins(entries);
    const missing = [];
    for (const origin of origins) {
      if (!await chrome.permissions.contains({origins: [origin]})) missing.push(origin);
    }
    if (missing.length) {
      await update(job, {status:'awaiting_permission', permissionOrigins:missing,
        message:'请点扩展图标，授权本次素材域名，授权后自动继续'});
      for (let attempt = 0; attempt < 400 && missing.length; attempt++) {
        if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
        await delay(1500);
        for (let index = missing.length-1; index >= 0; index--) {
          if (await chrome.permissions.contains({origins:[missing[index]]})) missing.splice(index,1);
        }
        if (attempt % 10 === 0) await update(job, {permissionOrigins:[...missing]});
      }
      if (!missing.length) await update(job, {status:'downloading', permissionOrigins:[], message:'媒体域名已授权，继续打包'});
    }
    if (missing.length) {
      const error = new Error(`请打开浏览器工具栏的「拾映直采」扩展，点击“授权 ZIP 媒体域名”，然后重试任务。需要访问：${missing.map(value => value.replace(/^https:\/\//, '').replace(/\/\*$/, '')).join('、')}`);
      error.permissionOrigins = missing;
      throw error;
    }
    await ensureOffscreen();
    const archive = await chrome.runtime.sendMessage({type: 'MAKE_ZIP', jobId: job.id, entries});
    if (archive?.cancelled || runState.cancelled.has(job.id)) {
      if (archive?.url) await chrome.runtime.sendMessage({type:'REVOKE_TEXT_BLOB',url:archive.url}).catch(() => {});
      throw new DOMException('已取消', 'AbortError');
    }
    if (archive?.error || !archive?.url?.startsWith('blob:')) throw new Error(archive?.error || '本机 ZIP 文件生成失败');
    const folder = `拾映直采/${safeName(post.author)}`;
    const filename = `${safeName(post.title)}_${post.id}.zip`;
    try {
      const id = await download(archive.url, `${folder}/${filename}`);
      runState.downloads.set(job.id, id);
      if (runState.cancelled.has(job.id)) { await chrome.downloads.cancel(id).catch(() => {}); throw new DOMException('已取消', 'AbortError'); }
      const downloaded = await waitDownload(id, 120000, job);
      return {file: {id: crypto.randomUUID(), name: downloaded.filename.split(/[\\/]/).pop(),
        size: Math.max(0, downloaded.fileSize || archive.size || 0), mime: 'application/zip',
        downloadId: id, local: true}, archiveFiles: archive.files || [], errors: archive.errors || []};
    } finally {
      runState.downloads.delete(job.id);
      await chrome.runtime.sendMessage({type: 'REVOKE_TEXT_BLOB', url: archive.url}).catch(() => {});
    }
  }
  function articleText(post) {
    let text = post.text || '';
    const replacements = post._imageNames || {};
    for (const [url, name] of Object.entries(replacements)) text = text.split(url).join(name);
    const unreferenced = [...new Set(Object.values(replacements))].filter(name => !text.includes(name));
    if (unreferenced.length) text += `\n\n## 配图\n\n${unreferenced.map((name, index) => `![配图 ${index + 1}](${name})`).join('\n\n')}`;
    return `# ${post.title.replace(/[\r\n]+/g, ' ')}\n\n作者：${post.author}\n\n来源：${post.url}\n\n${text}\n`;
  }
  async function savePost(job, tabId, post) {
    const entries = [], replacements = {}, kind = post.kind;
    const addMedia = (urlsList, name, mime) => { if (urlsList?.length) entries.push({type: 'remote', urls: urlsList, name, mime}); };
    if (kind === 'video') {
      if (job.options.video) addMedia(post.video_urls, 'video.mp4', 'video/mp4');
      if (job.options.audio) {
        if (post.audio_urls?.length) addMedia(post.audio_urls, 'audio.m4a', 'audio/mp4');
        else post._packageErrors = ['平台未提供独立音频地址；本地扩展暂不能从视频转码提取 MP3。'];
      }
      addMedia(post.cover_urls, 'cover.jpg', 'image/jpeg');
      entries.unshift({type: 'text', name: '内容.md', content: `# ${post.title}\n\n作者：${post.author}\n\n来源：${post.url}\n\n${post.text || post.title}\n`});
    } else if (kind === 'image' || kind === 'article') {
      if (kind === 'article' || job.options.images) {
        for (let index = 0; index < post.images.length; index++) {
          const name = `images/${String(index + 1).padStart(3, '0')}.jpg`;
          addMedia(post.images[index], name, 'image/jpeg');
          for (const url of post.images[index]) replacements[url] = name;
        }
      }
      if (kind === 'article') {
        post._imageNames = replacements;
        entries.unshift({type: 'text', name: '文章.md', content: articleText(post)});
      } else {
        const imageList = (job.options.images ? post.images : []).map((group, index) => group?.length
          ? `![配图 ${index + 1}](images/${String(index + 1).padStart(3, '0')}.jpg)` : '').filter(Boolean).join('\n\n');
        entries.unshift({type: 'text', name: '内容.md', content: `# ${post.title}\n\n作者：${post.author}\n\n来源：${post.url}\n\n${imageList}`});
        if (job.options.audio) addMedia(post.audio_urls, 'music.m4a', 'audio/mp4');
      }
    }
    if (!entries.length) throw new Error('没有可打包的文章或媒体内容');
    if (post._packageErrors?.length) entries.push({type: 'text', name: '采集说明.txt', content: `${post._packageErrors.join('\n')}\n`});
    job.message = '正在准备本机 ZIP 文件';
    await save(job);
    const result = await saveZip(job, post, entries);
    const errors = [...(post._packageErrors || []), ...result.errors];
    const files = [result.file];
    const metadata = {id: post.id, title: post.title, author: post.author, kind: post.kind, published: post.published,
      url: post.url, statistics: post.statistics, text_source: post.text_source, text: post.text,
      preview_urls: post.images.map(group => group[0]).filter(Boolean), cover_preview: post.cover_urls[0] || '',
      video_preview: post.video_urls[0] || '', audio_preview: post.audio_urls[0] || '',
      archive_files: result.archiveFiles, errors, files: files.map(file => file.name), captured_at: Date.now() / 1000};
    return {id: crypto.randomUUID(), job_id: job.id, remote_id: post.id, title: post.title, author: post.author,
      kind: post.kind, published: post.published, status: errors.length ? 'failed' : 'done',
      error: errors.join('；'), metadata, files, scope: job.scope};
  }

  async function getPostForId(job, session, tabId, id, link) {
    let post = session.posts.get(id);
    if (post?.kind !== 'article' && (post?.video_urls?.length || post?.images?.length)) return post;
    const url = link?.url || post?.url || `https://www.douyin.com/video/${id}`;
    session.currentDetail = id;
    session.detailIds.delete(id);
    await chrome.tabs.update(tabId, {url});
    await waitComplete(tabId);
    await waitForAccess(job, tabId);
    for (let i = 0; i < 8; i++) {
      await delay(800);
      post = session.posts.get(id);
      if (session.detailIds.has(id) && post?.text && !post.article_has_more) break;
      if (post?.video_urls?.length || post?.images?.length) break;
    }
    post = session.posts.get(id) || post;
    if (post?.kind === 'article' && (!post.text || post.article_has_more)) {
      const article = await tabMessage(tabId, {type: 'READ_ARTICLE'});
      if (!article?.text || article.text.length < 200) throw new Error('未能读取文章完整正文，已拒绝保存列表摘要。');
      post = {...post, text: article.text, images: article.images.flatMap(url => urls(url).map(safeUrl => [safeUrl])), text_source: 'article_dom'};
      session.posts.set(id, post);
    }
    if (!post || !(post.video_urls?.length || post.images?.length || post.kind === 'article' && post.text)) throw new Error('抖音详情页未返回可保存的内容。');
    return post;
  }

  async function runJob(job, source, retry = false) {
    const prior = await LocalStore.listItems(job.scope);
    const priorIds = new Set(job.options.skip_saved === false ? [] : prior.filter(item => item.status === 'done').map(item => item.remote_id));
    const previousItems = retry ? await LocalStore.getItems(job.id) : [];
    // Pin retries to the original selection. Older jobs can recover it from their item records.
    const targets = retry ? job.targets || previousItems.map(item => ({id: item.remote_id,
      url: item.metadata?.url || `https://www.douyin.com/${item.kind === 'article' ? 'article' : item.kind === 'image' ? 'note' : 'video'}/${item.remote_id}`})) : null;
    const completedIds = new Set(previousItems.filter(item => item.status === 'done').map(item => item.remote_id));
    await update(job, {status: 'discovering', message: '正在打开本机抖音浏览器'});
    const tab = await chrome.tabs.create({url: source, active: true});
    const tabId = tab.id;
    const session = sessionFor(tabId);
    jobsByTab.set(tabId, job.id);
    job.tabId = tabId;
    await save(job);
    try {
      await waitComplete(tabId);
      await delay(2600);
      await waitForAccess(job, tabId);
      const resolved = (await chrome.tabs.get(tabId)).url || source;
      const result = targets?.length ? {
        ids: targets.map(target => target.id).filter(id => !completedIds.has(id)),
        links: new Map(targets.map(target => [target.id, target])), warnings: job.warnings || [], filtered: job.filtered || 0
      } : await collectIds(job, tabId, resolved, priorIds);
      job.warnings = result.warnings;
      job.filtered = result.filtered;
      job.targets = targets?.length ? targets : result.ids.map(id => ({id,
        url: result.links?.get(id)?.url || session.posts.get(id)?.url || `https://www.douyin.com/video/${id}`}));
      const alreadyFinished = job.targets.filter(target => completedIds.has(target.id)).length;
      if (!result.ids.length) {
        await update(job, {status: 'completed', discovered: job.targets.length, finished: alreadyFinished, failed: 0,
          message: alreadyFinished ? '本次任务的作品均已保存，无需重复下载。' : `没有新作品，已过滤 ${result.filtered} 个本机已保存作品。`});
        await chrome.tabs.remove(tabId).catch(() => {});
        return;
      }
      await update(job, {status: 'downloading', discovered: job.targets.length, finished: alreadyFinished, failed: 0, message: `开始保存 ${result.ids.length} 个作品`});
      for (let index = 0; index < result.ids.length; index++) {
        if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
        const id = result.ids[index];
        try {
          const post = await getPostForId(job, session, tabId, id, result.links?.get(id));
          const item = await savePost(job, tabId, post);
          await LocalStore.putItem(item);
          if (item.status === 'failed') job.failed += 1;
          else job.finished += 1;
        } catch (error) {
          if (error.name === 'AbortError' || runState.cancelled.has(job.id)) throw error;
          job.failed += 1;
          if (error.permissionOrigins?.length) job.permissionOrigins = unique([...(job.permissionOrigins || []), ...error.permissionOrigins]);
          const item = {id: crypto.randomUUID(), job_id: job.id, remote_id: id, title: session.posts.get(id)?.title || `作品 ${id}`,
            author: session.posts.get(id)?.author || '', kind: session.posts.get(id)?.kind || 'unknown', published: 0,
            status: 'failed', error: error.message || '作品处理失败', metadata: {}, files: [], scope: job.scope};
          await LocalStore.putItem(item);
        }
        if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
        await update(job, {status: 'downloading', message: `正在保存第 ${index + 1} / ${result.ids.length} 个作品`});
      }
      const status = job.failed ? 'partial' : 'completed';
      const permissionHint = job.permissionOrigins?.length ? '请在扩展菜单授权 ZIP 媒体域名后重试。' : '';
      await update(job, {status, message: job.failed ? `完成 ${job.finished} 个，${job.failed} 个未完整保存。${permissionHint}` : '采集完成，每篇作品已打包为 ZIP 并保存在本机下载目录。'});
      await chrome.tabs.remove(tabId).catch(() => {});
    } catch (error) {
      const cancelled = error?.name === 'AbortError' || runState.cancelled.has(job.id);
      await update(job, {status: cancelled ? 'cancelled' : 'failed', message: cancelled ? '任务已取消，本机已下载文件保留。' : error.message || '本机采集失败。'});
      if (cancelled) await chrome.tabs.remove(tabId).catch(() => {});
    } finally {
      sessions.delete(tabId);
      jobsByTab.delete(tabId);
      runState.cancelled.delete(job.id);
      job.tabId = null;
      await save(job);
    }
  }

  async function recoverStaleJobs(force = false) {
    const now = Date.now() / 1000;
    const active = new Set(['queued', 'discovering', 'downloading', 'awaiting_login', 'awaiting_permission']);
    for (const job of await LocalStore.listAllJobs()) {
      if (runState.running.has(job.id)) continue;
      if (!active.has(job.status) || !force && now - Number(job.updated || job.created) < 60) continue;
      await update(job, {status: 'interrupted', tabId: null,
        message: '浏览器暂停了本机任务；可重试未完成的作品。'});
    }
  }

  async function zipProgress(jobId, message) {
    if (runState.cancelled.has(jobId)) return;
    const job = await LocalStore.getJob(jobId);
    if (!job || !['queued', 'discovering', 'downloading'].includes(job.status)) return;
    await update(job, {message: String(message || '正在生成本机 ZIP')});
  }

  async function createJob({scope, origin, owner, source, options}) {
    const url = extractUrl(source);
    if (!['video', 'audio', 'images', 'articles'].some(key => options?.[key])) throw new Error('至少选择一种内容类型。');
    const duplicate = runState.running.size || (await LocalStore.listJobs(scope)).find(job => ['queued','discovering','downloading','awaiting_login','awaiting_permission'].includes(job.status));
    if (duplicate) throw new Error('已有本地采集任务正在运行，请等待完成后再创建。');
    const job = {id: crypto.randomUUID(), owner, origin, scope, url, options: {...options, limit: Math.max(1, Math.min(200, Number(options.limit) || 1))},
      status: 'queued', message: '已加入本机浏览器队列', discovered: 0, finished: 0, failed: 0, filtered: 0, warnings: [],
      created: Date.now() / 1000, updated: Date.now() / 1000, tabId: null};
    await save(job);
    launch(job, url);
    return job;
  }

  function launch(job, url, retry = false) {
    runState.running.add(job.id);
    runJob(job, url, retry).catch(error => update(job, {status:'failed', message:error.message || '本机任务启动失败'}))
      .catch(() => {}).finally(() => runState.running.delete(job.id));
  }

  async function handle({operation, data, scope, origin, owner, tabId}) {
    await recoverStaleJobs();
    switch (operation) {
      case 'PING': return {connected: true, origin, version: chrome.runtime.getManifest().version, features:['post_zip_v1', 'fixed_retry_targets_v1']};
      case 'OPEN_DOUYIN': return chrome.tabs.create({url: 'https://www.douyin.com/', active: true}).then(() => ({ok: true}));
      case 'CREATE_JOB': return createJob({scope, origin, owner, source: data.source, options: data.options || {}});
      case 'LIST_JOBS': return (await LocalStore.listJobs(scope)).sort((a,b) => b.created - a.created);
      case 'GET_JOB': {
        const job = await LocalStore.getJob(data.id);
        if (!job || job.scope !== scope) throw new Error('任务不存在');
        return {...job, items: (await LocalStore.getItems(job.id)).sort((a,b) => b.published - a.published)};
      }
      case 'LIST_LIBRARY': return (await LocalStore.listItems(scope)).filter(item => item.files?.length).sort((a,b) => b.published - a.published);
      case 'CANCEL_JOB': {
        const job = await LocalStore.getJob(data.id);
        if (!job || job.scope !== scope) throw new Error('任务不存在');
        runState.cancelled.add(job.id);
        await update(job, {status: 'cancelled', message: '正在停止本机任务'});
        await cancelWork(job.id);
        return {ok: true};
      }
      case 'RETRY_JOB': {
        const job = await LocalStore.getJob(data.id);
        if (!job || job.scope !== scope) throw new Error('任务不存在');
        if (runState.running.size || (await LocalStore.listJobs(scope)).some(row => ['queued','discovering','downloading','awaiting_login','awaiting_permission'].includes(row.status))) throw new Error('已有任务正在运行，请等待完成或先取消。');
        job.failed = 0; job.finished = 0; job.warnings = []; job.permissionOrigins = [];
        await update(job, {status: 'queued', message: '已加入本机重试队列'});
        launch(job, job.url, true);
        return {ok: true};
      }
      case 'DELETE_JOB': {
        const job = await LocalStore.getJob(data.id);
        if (!job || job.scope !== scope) throw new Error('任务不存在');
        if (runState.running.has(job.id) || ['queued', 'discovering', 'downloading','awaiting_login','awaiting_permission'].includes(job.status)) throw new Error('请先取消并等待任务停止');
        await LocalStore.deleteJob(job.id);
        return {ok: true};
      }
      case 'SHOW_JOB_FILES': {
        const job = await LocalStore.getJob(data.id);
        if (!job || job.scope !== scope) throw new Error('任务不存在');
        const items = await LocalStore.getItems(job.id);
        const file = items.flatMap(item => item.files || []).find(item => item.downloadId);
        if (!file) throw new Error('此任务没有可显示的下载文件');
        chrome.downloads.show(file.downloadId);
        return {ok: true};
      }
      case 'SHOW_FILE': {
        const item = (await LocalStore.listItems(scope)).find(row => row.files?.some(file => file.id === data.fileId));
        const file = item?.files?.find(row => row.id === data.fileId);
        if (!file?.downloadId) throw new Error('本机下载记录不存在');
        chrome.downloads.show(file.downloadId);
        return {ok: true};
      }
      default: throw new Error('未知的本机扩展操作。');
    }
  }

  return {handle, capture, ready, tabClosed, recoverStaleJobs, zipProgress};
})();
