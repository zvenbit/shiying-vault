const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');

const source = fs.readFileSync(path.join(__dirname, '../browser-extension/douyin-hook.js'), 'utf8');
const postUrl = 'https://www.douyin.com/aweme/v1/web/aweme/post/';
function install(fetch) {
  const messages = [];
  function XMLHttpRequest() {}
  XMLHttpRequest.prototype.open = function() {};
  XMLHttpRequest.prototype.send = function() {};
  const window = {fetch, postMessage: message => messages.push(message)};
  const context = vm.createContext({window, XMLHttpRequest, URL, location: {href: 'https://www.douyin.com/'}});
  vm.runInContext(source, context, {filename: 'douyin-hook.js'});
  return {window, messages, context};
}

if (process.argv[2] === '--rejection-probe') {
  // A separate strict process observes real native Promise rejection handling.
  // The page catches its own request; the hook must not leave a second rejected Promise.
  const error = process.argv[3] === 'abort'
    ? new DOMException('The operation was aborted.', 'AbortError') : new TypeError('Failed to fetch');
  const original = Promise.reject(error);
  const {window, messages} = install(() => original);
  const observed = window.fetch(postUrl);
  assert.strictEqual(observed, original);
  observed.then(() => {throw new Error('request unexpectedly succeeded');}, reason => assert.strictEqual(reason, error));
  setImmediate(() => assert.equal(messages.length, 0));
} else {
  for (const reason of ['network', 'abort']) {
    test(`a ${reason} rejection handled by the page does not become an unhandled hook error`, () => {
      const result = spawnSync(process.execPath, ['--unhandled-rejections=strict', __filename, '--rejection-probe', reason], {encoding: 'utf8'});
      assert.equal(result.status, 0, result.stderr || result.error?.message);
    });
  }

  test('successful capture preserves the original fetch promise, arguments, and readable response body', async () => {
    const data = {aweme_list: [{aweme_id: '7000000000000000001', desc: 'Test post'}]};
    const response = new Response(JSON.stringify(data), {headers: {'content-type': 'application/json'}});
    const original = Promise.resolve(response), args = [postUrl, {method: 'GET'}];
    let receiver, actualArgs;
    const {window, messages} = install(function(...values) {receiver = this; actualArgs = values; return original;});
    const returned = window.fetch(...args);
    assert.strictEqual(returned, original);
    assert.strictEqual(receiver, window);
    assert.deepEqual(actualArgs, args);
    assert.deepEqual(await (await returned).json(), data);
    await new Promise(setImmediate);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].url, postUrl);
    assert.deepEqual(JSON.parse(JSON.stringify(messages[0].data)), data);
  });

  test('invalid capture data does not change a successful page request', async () => {
    const response = new Response('not JSON', {headers: {'content-type': 'application/json'}});
    const original = Promise.resolve(response);
    const {window, messages} = install(() => original);
    assert.strictEqual(window.fetch(postUrl), original);
    assert.equal(await response.text(), 'not JSON');
    await new Promise(setImmediate);
    assert.equal(messages.length, 0);
  });

  test('installing the hook twice does not wrap fetch again', () => {
    const {window, context} = install(() => Promise.resolve());
    const hooked = window.fetch;
    vm.runInContext(source, context);
    assert.strictEqual(window.fetch, hooked);
  });
}
