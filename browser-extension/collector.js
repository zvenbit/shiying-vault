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
    const imageGroups = images.filter(x => x && typeof x === 'object').map(x => urls(x.display_image || x)).filter(x => x.length);
    imageGroups.push(...unique(articleImages).flatMap(url => urls(url).map(safeUrl => [safeUrl])));
    return {
      id, title: String(title), author: String(author.nickname || ''),
      kind, published: Number(raw.create_time || raw.createTime || 0),
      url: `https://www.douyin.com/${kind === 'article' ? 'article' : kind === 'image' ? 'note' : 'video'}/${id}`,
      video_urls: unique(videoUrls), images: imageGroups, audio_urls: urls(music.play_url || music.playUrl),
      cover_urls: urls(video.cover || video.origin_cover), text,
      article_has_more: article.has_more === true, statistics: raw.statistics || {}
    };
  }

  async function save(job) { await LocalStore.putJob(job); }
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
    if (jobId) runState.cancelled.add(jobId);
    sessions.delete(tabId);
    jobsByTab.delete(tabId);
  }

  const runState = {cancelled: new Set()};
  async function collectIds(job, tabId, resolvedUrl, priorIds) {
    const session = sessions.get(tabId);
    const singleId = postId(resolvedUrl);
    if (singleId) return {ids: priorIds.has(singleId) ? [] : [singleId], warnings: [], filtered: priorIds.has(singleId) ? 1 : 0};
    if (!new URL(resolvedUrl).pathname.includes('/user/')) throw new Error('分享链接没有跳转到作品或博主主页。');
    let previousCount = -1, stagnant = 0, ended = false, links = new Map();
    const limit = Math.max(1, Math.min(200, Number(job.options.limit) || 50));
    for (let step = 0; step < 80; step++) {
      if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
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

  function extFromUrl(url, fallback) {
    try {
      const ext = new URL(url).pathname.match(/\.(mp4|m4a|mp3|aac|webm|jpg|jpeg|png|webp|gif)(?:$|\?)/i)?.[1];
      if (ext) return `.${ext.toLowerCase()}`;
    } catch {}
    return fallback;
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
  async function saveAsset(job, post, urlList, name, mimeFallback) {
    if (!urlList?.length) throw new Error('作品没有可下载的资源链接');
    const folder = `拾映/${safeName(post.author)}/${safeName(post.title)}_${post.id}`;
    const firstExt = extFromUrl(urlList[0], '');
    const baseName = firstExt ? name.replace(/\.[^.]+$/, '') + firstExt : name;
    let lastError;
    for (const url of urlList) {
      try {
        const id = await download(url, `${folder}/${baseName}`);
        const item = await waitDownload(id, 120000, job);
        return {id: crypto.randomUUID(), name: item.filename.split(/[\\/]/).pop(), size: Math.max(0, item.fileSize || 0), mime: item.mime || mimeFallback,
          url, downloadId: id, local: true};
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error('浏览器无法下载该文件');
  }
  async function saveText(job, post, filename, text, mime) {
    try {
      await chrome.offscreen.createDocument({url: 'offscreen.html', reasons: ['BLOBS'], justification: 'Create local text files for the user to download'});
    } catch (error) {
      if (!/single offscreen document/i.test(error.message || '')) throw error;
    }
    const blob = await chrome.runtime.sendMessage({type: 'MAKE_TEXT_BLOB', text: String(text || ''), mime});
    if (!blob?.url?.startsWith('blob:')) throw new Error('本机文本文件生成失败');
    const folder = `拾映/${safeName(post.author)}/${safeName(post.title)}_${post.id}`;
    try {
      const id = await download(blob.url, `${folder}/${filename}`);
      const downloaded = await waitDownload(id, 120000, job);
      return {id: crypto.randomUUID(), name: downloaded.filename.split(/[\\/]/).pop(),
        size: Math.max(0, downloaded.fileSize || 0), mime: mime.split(';')[0], downloadId: id, local: true};
    } finally {
      await chrome.runtime.sendMessage({type: 'REVOKE_TEXT_BLOB', url: blob.url}).catch(() => {});
    }
  }
  function articleText(post) {
    let text = post.text || '';
    const replacements = post._imageNames || {};
    for (const [url, name] of Object.entries(replacements)) text = text.split(url).join(name);
    return `# ${post.title.replace(/[\r\n]+/g, ' ')}\n\n作者：${post.author}\n\n来源：${post.url}\n\n${text}\n`;
  }
  async function savePost(job, tabId, post) {
    const errors = [], files = [];
    const kind = post.kind;
    if (kind === 'video') {
      let videoFile = null;
      if (job.options.video) {
        try { videoFile = await saveAsset(job, post, post.video_urls, 'video.mp4', 'video/mp4'); files.push(videoFile); }
        catch (error) { errors.push(error.message); }
      }
      if (job.options.audio) {
        if (post.audio_urls?.length) {
          try { files.push(await saveAsset(job, post, post.audio_urls, 'audio.m4a', 'audio/mp4')); }
          catch (error) { errors.push(`音频：${error.message}`); }
        } else errors.push('平台未提供独立音频地址；本地扩展暂不能从视频转码提取 MP3。');
      }
      if (post.cover_urls?.length) {
        try { files.push(await saveAsset(job, post, post.cover_urls, 'cover.jpg', 'image/jpeg')); } catch {}
      }
      files.push(await saveText(job, post, `${safeName(post.title)}_${post.id}.txt`, post.title, 'text/plain;charset=utf-8'));
    } else if (kind === 'image' || kind === 'article') {
      const replacements = {};
      if (kind === 'article' || job.options.images) {
        for (let index = 0; index < post.images.length; index++) {
          try {
            const file = await saveAsset(job, post, post.images[index], `image_${String(index + 1).padStart(3, '0')}.jpg`, 'image/jpeg');
            files.push(file);
            for (const url of post.images[index]) replacements[url] = file.name;
          } catch (error) { errors.push(`图片 ${index + 1}：${error.message}`); }
        }
      }
      if (kind === 'article') {
        post._imageNames = replacements;
        const markdown = articleText(post);
        files.push(await saveText(job, post, `${safeName(post.title)}_${post.id}.md`, markdown, 'text/markdown;charset=utf-8'));
        files.push(await saveText(job, post, `${safeName(post.title)}_${post.id}.txt`, post.text, 'text/plain;charset=utf-8'));
      } else {
        files.push(await saveText(job, post, `${safeName(post.title)}_${post.id}.txt`, post.title, 'text/plain;charset=utf-8'));
        if (job.options.audio && post.audio_urls?.length) {
          try { files.push(await saveAsset(job, post, post.audio_urls, 'music.m4a', 'audio/mp4')); }
          catch (error) { errors.push(`配乐：${error.message}`); }
        }
      }
    }
    const metadata = {id: post.id, title: post.title, author: post.author, kind: post.kind, published: post.published,
      url: post.url, statistics: post.statistics, text_source: post.text_source, text: post.text,
      preview_urls: post.images.flat(), video_preview: post.video_urls[0] || '', audio_preview: post.audio_urls[0] || '',
      errors, files: files.map(file => file.name), captured_at: Date.now() / 1000};
    return {id: crypto.randomUUID(), job_id: job.id, remote_id: post.id, title: post.title, author: post.author,
      kind: post.kind, published: post.published, status: errors.length ? (files.length ? 'failed' : 'failed') : 'done',
      error: errors.join('；'), metadata, files, scope: job.scope};
  }

  async function getPostForId(session, tabId, id, link) {
    let post = session.posts.get(id);
    if (post?.kind !== 'article' && (post?.video_urls?.length || post?.images?.length)) return post;
    const url = link?.url || post?.url || `https://www.douyin.com/video/${id}`;
    session.currentDetail = id;
    session.detailIds.delete(id);
    await chrome.tabs.update(tabId, {url});
    await waitComplete(tabId);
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

  async function runJob(job, source) {
    const prior = await LocalStore.listItems(job.scope);
    const priorIds = new Set(job.options.skip_saved === false ? [] : prior.filter(item => item.status === 'done').map(item => item.remote_id));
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
      const resolved = (await chrome.tabs.get(tabId)).url || source;
      const result = await collectIds(job, tabId, resolved, priorIds);
      job.warnings = result.warnings;
      job.filtered = result.filtered;
      if (!result.ids.length) {
        await update(job, {status: 'completed', discovered: 0, finished: 0, failed: 0, message: `没有新作品，已过滤 ${result.filtered} 个本机已保存作品。`});
        await chrome.tabs.remove(tabId).catch(() => {});
        return;
      }
      await update(job, {status: 'downloading', discovered: result.ids.length, finished: 0, failed: 0, message: `开始保存 ${result.ids.length} 个作品`});
      for (let index = 0; index < result.ids.length; index++) {
        if (runState.cancelled.has(job.id)) throw new DOMException('已取消', 'AbortError');
        const id = result.ids[index];
        try {
          const post = await getPostForId(session, tabId, id, result.links?.get(id));
          const item = await savePost(job, tabId, post);
          await LocalStore.putItem(item);
          job.finished += 1;
          if (item.status === 'failed') job.failed += 1;
        } catch (error) {
          job.failed += 1;
          const item = {id: crypto.randomUUID(), job_id: job.id, remote_id: id, title: session.posts.get(id)?.title || `作品 ${id}`,
            author: session.posts.get(id)?.author || '', kind: session.posts.get(id)?.kind || 'unknown', published: 0,
            status: 'failed', error: error.message || '作品处理失败', metadata: {}, files: [], scope: job.scope};
          await LocalStore.putItem(item);
        }
        await update(job, {status: 'downloading', message: `正在保存第 ${index + 1} / ${result.ids.length} 个作品`});
      }
      const status = job.failed ? 'partial' : 'completed';
      await update(job, {status, message: job.failed ? `完成 ${job.finished} 个，${job.failed} 个未完整保存。` : '采集完成，文件已保存在本机下载目录。'});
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
    const active = new Set(['queued', 'discovering', 'downloading']);
    for (const job of await LocalStore.listAllJobs()) {
      if (!active.has(job.status) || !force && now - Number(job.updated || job.created) < 60) continue;
      await update(job, {status: 'interrupted', tabId: null,
        message: '浏览器暂停了本机任务；可重试未完成的作品。'});
    }
  }

  async function createJob({scope, origin, owner, source, options}) {
    const url = extractUrl(source);
    if (!['video', 'audio', 'images', 'articles'].some(key => options?.[key])) throw new Error('至少选择一种内容类型。');
    const duplicate = (await LocalStore.listJobs(scope)).find(job => job.status === 'queued' || job.status === 'discovering' || job.status === 'downloading');
    if (duplicate) throw new Error('已有本地采集任务正在运行，请等待完成后再创建。');
    const job = {id: crypto.randomUUID(), owner, origin, scope, url, options: {...options, limit: Math.max(1, Math.min(200, Number(options.limit) || 50))},
      status: 'queued', message: '已加入本机浏览器队列', discovered: 0, finished: 0, failed: 0, filtered: 0, warnings: [],
      created: Date.now() / 1000, updated: Date.now() / 1000, tabId: null};
    await save(job);
    runJob(job, url);
    return job;
  }

  async function handle({operation, data, scope, origin, owner, tabId}) {
    await recoverStaleJobs();
    switch (operation) {
      case 'PING': return {connected: true, origin};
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
        return {ok: true};
      }
      case 'RETRY_JOB': {
        const job = await LocalStore.getJob(data.id);
        if (!job || job.scope !== scope) throw new Error('任务不存在');
        if (['queued', 'discovering', 'downloading'].includes(job.status)) throw new Error('任务仍在运行');
        job.failed = 0; job.finished = 0; job.warnings = [];
        await update(job, {status: 'queued', message: '已加入本机重试队列'});
        runJob(job, job.url);
        return {ok: true};
      }
      case 'DELETE_JOB': {
        const job = await LocalStore.getJob(data.id);
        if (!job || job.scope !== scope) throw new Error('任务不存在');
        if (['queued', 'discovering', 'downloading'].includes(job.status)) throw new Error('请先取消并等待任务停止');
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

  return {handle, capture, ready, tabClosed, recoverStaleJobs};
})();
