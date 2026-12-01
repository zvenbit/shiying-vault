const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const origin = 'https://shiying.example.com';
const other = 'https://other.example.com';
const scope = (owner, site = origin) => `${site}|${owner}`;
const job = (owner, id = owner, site = origin) => ({id, scope: scope(owner, site), origin: site,
  owner, status: 'completed', created: 1, updated: 1, warnings: []});
const item = (owner, jobId = owner) => ({id: `item-${jobId}`, pk: `item-${jobId}`, jobId,
  job_id: jobId, scope: scope(owner), remote_id: 'synthetic-post', published: 1,
  files: [{id: `file-${jobId}`, downloadId: 27, name: '内容.zip', mime: 'application/zip'}]});

function fixture(jobs = [], items = [], saved = {}) {
  let listener;
  const shown = [], writes = [], storage = {authorizedSites: [origin, other], ...saved};
  const store = {
    listAllJobs: async () => jobs, listAllItems: async () => items,
    listJobs: async value => jobs.filter(row => row.scope === value),
    listItems: async value => items.filter(row => row.scope === value),
    getJob: async id => jobs.find(row => row.id === id),
    getItems: async id => items.filter(row => row.job_id === id),
    putJob: async row => {writes.push(row);}, putItem: async row => {writes.push(row);},
    deleteJob: async id => {writes.push(id);}
  };
  const chrome = {storage: {local: {
    get: async key => ({[key]: storage[key]}), set: async value => Object.assign(storage, value)
  }}, runtime: {
    getManifest: () => ({version: '1.2.0'}), getURL: value => `chrome-extension://fixture/${value}`,
    onMessage: {addListener: callback => {listener = callback;}}, onStartup: {addListener() {}}
  }, tabs: {onRemoved: {addListener() {}}}, downloads: {show: id => shown.push(id)}};
  const context = vm.createContext({chrome, LocalStore: store, URL, console, setTimeout, clearTimeout,
    setInterval, clearInterval, crypto: require('node:crypto').webcrypto, importScripts() {}});
  const load = name => vm.runInContext(fs.readFileSync(path.join(root, 'browser-extension', name), 'utf8'), context);
  load('workspaces.js');
  const spaces = vm.runInContext('LocalWorkspaces', context);
  load('collector.js');
  load('service-worker.js');
  return {spaces, writes, shown, storage,
    request(operation, data = {}, site = origin, sender = {tab: {id: 1}, frameId: 0, url: `${site}/`}) {
      return new Promise(resolve => listener({type: 'APP_REQUEST', origin: site, owner: 'forged-owner', operation, data}, sender, resolve));
    }
  };
}

test('one legacy account remains selected and existing tasks, items and download references are unchanged', async () => {
  const jobs = [job('old-user')], items = [item('old-user')];
  const before = JSON.stringify({jobs, items});
  const env = fixture(jobs, items);
  const info = await env.request('PING');
  assert.ok(info.features.includes('accountless_workspaces_v1'));
  assert.equal(info.workspaces.selected, 'old-user');
  assert.equal((await env.request('LIST_JOBS'))[0].id, jobs[0].id);
  assert.equal((await env.request('LIST_LIBRARY'))[0].id, items[0].id);
  assert.equal((await env.request('GET_JOB', {id: 'old-user'})).items[0].pk, items[0].pk);
  await env.request('SHOW_FILE', {fileId: items[0].files[0].id});
  assert.deepEqual(env.shown, [27]);
  assert.equal(JSON.stringify({jobs, items}), before);
  assert.deepEqual(env.writes, []);
  assert.equal(env.storage[`workspace-selection:${origin}`], 'old-user');
});

test('new browser uses a local workspace and orphaned legacy items remain discoverable', async () => {
  assert.equal((await fixture().spaces.current(origin)).selected, 'browser');
  const env = fixture([], [item('orphan-user')]);
  assert.equal((await env.spaces.current(origin)).selected, 'orphan-user');
  assert.equal((await env.request('LIST_LIBRARY')).length, 1);
});

test('multiple accounts stay separate, selected space persists across worker restart, and deleted last task does not reset it', async () => {
  const jobs = [job('account-a'), job('account-b')], items = [item('account-a'), item('account-b')];
  const env = fixture(jobs, items);
  assert.equal((await env.request('PING')).workspaces.selected, 'browser');
  assert.equal((await env.request('LIST_JOBS')).length, 0);
  assert.equal((await env.request('SELECT_WORKSPACE', {id: 'account-b'})).selected, 'account-b');
  assert.equal((await env.request('LIST_JOBS'))[0].id, 'account-b');
  assert.match((await env.request('GET_JOB', {id: 'account-a'})).error, /不存在/);
  const restarted = fixture(jobs, items, env.storage);
  assert.equal((await restarted.request('PING')).workspaces.selected, 'account-b');
  const empty = fixture([], [], env.storage);
  assert.equal((await empty.request('PING')).workspaces.selected, 'account-b');
  assert.deepEqual(env.writes, []);
});

test('cross-origin records, unregistered sites, subframes and forged owners cannot select another space', async () => {
  const env = fixture([job('mine'), job('theirs', 'other-job', other)], [item('mine')]);
  assert.equal((await env.request('PING')).workspaces.list.some(row => row.id === 'theirs'), false);
  assert.match((await env.request('SELECT_WORKSPACE', {id: 'theirs'})).error, /不存在/);
  assert.equal((await env.request('LIST_JOBS'))[0].owner, 'mine');
  assert.match((await env.request('GET_JOB', {id: 'other-job'})).error, /不存在/);
  assert.match((await env.request('PING', {}, 'https://unregistered.example.com')).error, /授权/);
  assert.match((await env.request('PING', {}, origin, {tab: {id: 1}, frameId: 1, url: origin})).error, /来源/);
  assert.match((await env.request('PING', {}, origin, {tab: {id: 1}, frameId: 0, url: other})).error, /来源/);
});

test('running tasks block workspace switching and stale tabs must refresh before operating', async () => {
  const activeJob = {...job('old-user'), status: 'downloading', updated: Date.now() / 1000};
  const env = fixture([activeJob]);
  assert.match((await env.request('SELECT_WORKSPACE', {id: 'browser'})).error, /采集完成/);
  activeJob.status = 'completed';
  await env.request('SELECT_WORKSPACE', {id: 'browser'});
  assert.match((await env.request('CREATE_JOB', {workspaceId: 'old-user'})).error, /其他页面切换/);
  assert.deepEqual(env.writes, []);
});

test('selection and task operations serialize per site, while unrelated sites can run independently', async () => {
  const {spaces} = fixture();
  const events = [];
  let release;
  const wait = new Promise(resolve => {release = resolve;});
  const first = spaces.run(origin, async () => {events.push('start');await wait;events.push('end');});
  const second = spaces.run(origin, async () => {events.push('next');});
  await spaces.run(other, async () => {events.push('other');});
  assert.equal(events.includes('next'), false);
  release();await Promise.all([first, second]);
  assert.equal(events.at(-1), 'next');
  await assert.rejects(spaces.run(origin, async () => {throw new Error('fixture');}), /fixture/);
  assert.equal(await spaces.run(origin, async () => 'recovered'), 'recovered');
});

test('web bridge relays operations without fetching a site account or accepting cross-origin messages', async () => {
  let listener;
  const forwarded = [], posted = [];
  const window = {addEventListener: (_, fn) => {listener = fn;}, postMessage: value => posted.push(value)};
  const context = vm.createContext({window, location: {origin}, fetch() {throw new Error('account fetch forbidden');},
    chrome: {runtime: {sendMessage: async value => {forwarded.push(value);return {connected: true};}}}});
  vm.runInContext(fs.readFileSync(path.join(root, 'browser-extension/app-bridge.js'), 'utf8'), context);
  const data = {channel: '__shiying_local_extension_v1__', type: 'REQUEST', id: 'one', operation: 'PING'};
  await listener({source: window, origin: other, data});
  assert.equal(forwarded.length, 0);
  await listener({source: window, origin, data});
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].owner, undefined);
  assert.equal(posted.at(-1).response.connected, true);
});
