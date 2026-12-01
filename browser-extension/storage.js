'use strict';

const LocalStore = (() => {
  let opening;
  function open() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('shiying-local-v1', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const jobs = db.createObjectStore('jobs', {keyPath: 'id'});
        jobs.createIndex('scope', 'scope', {unique: false});
        jobs.createIndex('created', 'created', {unique: false});
        const items = db.createObjectStore('items', {keyPath: 'pk'});
        items.createIndex('scope', 'scope', {unique: false});
        items.createIndex('jobId', 'jobId', {unique: false});
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('本地内容库无法打开'));
      request.onblocked = () => reject(new Error('本地内容库正在升级，请关闭其他拾映标签页后重试'));
    });
    return opening;
  }
  async function transact(storeName, mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      try { result = operation(store); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result?.result);
      tx.onerror = () => reject(tx.error || new Error('本机保存失败'));
      tx.onabort = () => reject(tx.error || new Error('本机保存已中断'));
    });
  }
  async function queryIndex(storeName, indexName, key) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const request = tx.objectStore(storeName).index(indexName).getAll(key);
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error('本地内容读取失败'));
    });
  }
  async function queryAll(storeName) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const request = tx.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error('本地内容读取失败'));
    });
  }
  const request = (store, method, value) => transact(store, 'readonly', s => s[method](value));
  return {
    putJob: job => transact('jobs', 'readwrite', s => s.put(job)),
    getJob: id => request('jobs', 'get', id),
    listJobs: scope => queryIndex('jobs', 'scope', scope),
    listAllJobs: () => queryAll('jobs'),
    listAllItems: () => queryAll('items'),
    putItem: async item => {
      // A retried post replaces its previous failed record instead of duplicating it in the task list.
      const existing = (await queryIndex('items', 'jobId', item.job_id)).find(row => row.remote_id === item.remote_id);
      const id = existing?.id || item.id;
      return transact('items', 'readwrite', s => s.put({...item, id, pk: existing?.pk || id, jobId: item.job_id}));
    },
    getItems: jobId => queryIndex('items', 'jobId', jobId),
    listItems: scope => queryIndex('items', 'scope', scope),
    deleteJob: async id => {
      const items = await LocalStore.getItems(id);
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(['jobs', 'items'], 'readwrite');
        tx.objectStore('jobs').delete(id);
        for (const item of items) tx.objectStore('items').delete(item.pk);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error('本地任务删除失败'));
      });
    }
  };
})();
