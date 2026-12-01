'use strict';

const LocalWorkspaces = (() => {
  const active = new Set(['queued', 'discovering', 'downloading']);
  const queues = new Map();
  const key = origin => `workspace-selection:${origin}`;

  async function current(origin) {
    const [jobs, items, saved] = await Promise.all([
      LocalStore.listAllJobs(), LocalStore.listAllItems(), chrome.storage.local.get(key(origin))
    ]);
    const prefix = `${origin}|`;
    const spaces = new Map();
    const add = id => {
      if (!spaces.has(id)) spaces.set(id, {id, jobs: 0, items: 0, active: false});
      return spaces.get(id);
    };
    add('browser');
    for (const [records, counter] of [[jobs, 'jobs'], [items, 'items']]) {
      for (const row of records) {
        if (!row.scope?.startsWith(prefix) || row.origin && row.origin !== origin) continue;
        const id = row.scope.slice(prefix.length);
        if (!id || id.includes('|')) continue;
        const space = add(id);
        space[counter]++;
        if (counter === 'jobs' && active.has(row.status)) space.active = true;
      }
    }
    let selected = saved[key(origin)];
    if (typeof selected !== 'string' || !selected || selected.includes('|')) {
      const populated = [...spaces.values()].filter(space => space.jobs || space.items);
      // Reuse the sole existing scope verbatim. No rewriting IDs, moving records,
      // deleting data or changing download references during this upgrade.
      selected = populated.length === 1 ? populated[0].id : 'browser';
      await chrome.storage.local.set({[key(origin)]: selected});
    }
    // Keep the chosen space usable even after its final task is explicitly deleted.
    add(selected);
    const legacyIds = [...spaces.keys()].filter(id => id !== 'browser').sort();
    const list = ['browser', ...legacyIds].map(id => ({...spaces.get(id),
      label: id === 'browser' ? '本机空间' : `历史空间 ${legacyIds.indexOf(id) + 1}`}));
    return {selected, list};
  }

  async function select(origin, id) {
    const state = await current(origin);
    if (!state.list.some(space => space.id === id)) throw new Error('本机空间不存在，请刷新页面。');
    if (id !== state.selected && state.list.some(space => space.active)) {
      throw new Error('请等待当前站点的采集完成或取消任务后，再切换本机空间。');
    }
    await chrome.storage.local.set({[key(origin)]: id});
    return {...state, selected: id};
  }

  function run(origin, operation) {
    const next = (queues.get(origin) || Promise.resolve()).then(operation);
    const settled = next.catch(() => {});
    queues.set(origin, settled);
    settled.then(() => {if (queues.get(origin) === settled) queues.delete(origin);});
    return next;
  }
  return {current, select, run};
})();
