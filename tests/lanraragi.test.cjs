const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, '../sources/lanraragi.js'), 'utf8');
const ID = 'a'.repeat(40);
const ID2 = 'b'.repeat(40);
const ID3 = 'c'.repeat(40);
const archive = (id = ID) => ({
  arcid: id, title: '测试漫画', filename: 'test.cbz', extension: 'cbz',
  tags: 'artist:Jane Doe, language:chinese, comedy, date_added:123, source:https://example.org',
  pagecount: 3, summary: '简介',
});
const json = value => JSON.parse(JSON.stringify(value));

function load(overrides = {}, handler = () => ({ data: [], recordsFiltered: 0 }), sharedStorage) {
  let source;
  let initializing = true;
  const values = { baseUrl: 'https://lrr.example/library/', apiKey: '秘密-key', ...overrides };
  const storage = sharedStorage || new Map();
  const requests = [];
  class HostError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const guard = () => assert.equal(initializing, false, 'No top-level host calls');
  const context = vm.createContext({
    // Intentionally no URL, TextEncoder, Buffer, btoa, fetch or Node APIs.
    defineSource(value) { assert.equal(source, undefined); source = value; },
    oho: {
      Error: HostError,
      settings: { async get(key) {
        guard();
        if (Object.hasOwn(values, key)) return values[key];
        return source.settings.find(setting => setting.key === key)?.default ?? null;
      } },
      storage: {
        async get(key) { guard(); return storage.get(key) ?? null; },
        async set(key, value) { guard(); storage.set(key, json(value)); },
        async remove(key) { guard(); storage.delete(key); },
      },
      http: { async request(request) {
        guard();
        requests.push(json(request));
        const result = await handler(new URL(request.url), request);
        return result && Object.hasOwn(result, 'status') ? result : { status: 200, body: result };
      } },
    },
  });
  vm.runInContext(code, context, { timeout: 2000 });
  initializing = false;
  return { source, values, storage, requests };
}

async function rejectsCode(fn, code) {
  await assert.rejects(fn, error => error.code === code);
}

test('valid manifest, one registration, no top-level I/O, required hooks', () => {
  const manifest = JSON.parse(code.match(/\/\* @oho-source\s*([\s\S]*?)\*\//)[1]);
  assert.equal(manifest.id, 'lanraragi');
  assert.equal(manifest.apiVersion, 1);
  const { source } = load();
  for (const name of ['getComic', 'getChapters', 'getChapter', 'resolveImage']) assert.equal(typeof source[name], 'function');
  assert.equal(new Set(source.settings.map(setting => setting.key)).size, source.settings.length);
  assert.equal(source.settings.find(setting => setting.key === 'apiKey').secret, true);
});

test('UTF-8 Base64 authentication, prefix and server-side pagination including short final page', async () => {
  const { source, requests } = load({}, url => {
    assert.equal(url.pathname, '/library/api/search');
    const start = Number(url.searchParams.get('start'));
    return { data: start === 0 ? [archive(), archive(ID2)] : [archive(ID3)], recordsFiltered: 3 };
  });
  const first = await source.getList({ target: { kind: 'library' }, cursor: null, filters: {} });
  assert.equal(first.items.length, 2);
  assert.equal(first.totalPages, 2);
  assert.equal(JSON.parse(first.nextCursor).start, 2);
  const last = await source.getList({ target: { kind: 'library' }, cursor: first.nextCursor, filters: {} });
  assert.equal(last.items.length, 1);
  assert.equal(last.nextCursor, null);
  assert.equal(last.totalPages, 2);
  for (const request of requests) {
    assert.equal(request.headers.Authorization, 'Bearer ' + Buffer.from('秘密-key').toString('base64'));
    const params = new URL(request.url).searchParams;
    assert.equal(params.get('groupby_tanks'), 'false');
    assert.equal(params.get('sortby'), 'date_added');
    assert.equal(params.get('order'), 'desc');
    assert.notEqual(params.get('start'), '-1');
  }
});

test('parallel searches use independent cursors; changed scope and corrupt cursors are rejected', async () => {
  const { source, values, requests } = load({}, () => ({ data: [archive()], recordsFiltered: 3 }));
  const [one, two] = await Promise.all([
    source.search({ query: 'one' }), source.search({ query: 'two' }),
  ]);
  await source.search({ query: 'one', cursor: one.nextCursor });
  await source.search({ query: 'two', cursor: two.nextCursor });
  assert.deepEqual(requests.map(request => new URL(request.url).searchParams.get('start')), ['0', '0', '1', '1']);
  await rejectsCode(() => source.search({ query: 'two', cursor: one.nextCursor }), 'invalidData');
  await rejectsCode(() => source.search({ query: 'one', cursor: 'not JSON' }), 'invalidData');
  await rejectsCode(() => source.search({ query: 'one', cursor: 'null' }), 'invalidData');
  values.category = 'another';
  await rejectsCode(() => source.search({ query: 'one', cursor: one.nextCursor }), 'invalidData');
});

test('empty results stop pagination, including inconsistent server totals', async () => {
  const { source } = load({}, () => ({ data: [], recordsFiltered: 100 }));
  const result = await source.search({ query: '' });
  assert.deepEqual(json(result.items), []);
  assert.equal(result.nextCursor, null);
});

test('category, filters and query are correctly encoded and shared by browse/search', async () => {
  const { source, requests } = load({ category: 'cat-123', sort: 'title:asc', newOnly: true, untaggedOnly: true });
  await source.search({ query: ' artist:"张 三" & ? ' });
  await source.getList({ target: { kind: 'library' }, filters: { sort: 'title:desc' } });
  const first = new URL(requests[0].url).searchParams;
  assert.equal(first.get('filter'), 'artist:"张 三" & ?');
  assert.equal(first.get('category'), 'cat-123');
  assert.equal(first.get('newonly'), 'true');
  assert.equal(first.get('untaggedonly'), 'true');
  assert.equal(first.get('sortby'), 'title');
  assert.equal(first.get('order'), 'asc');
  assert.equal(new URL(requests[1].url).searchParams.get('order'), 'desc');
  await rejectsCode(() => source.search({ query: '', filters: { sort: 'bad' } }), 'invalidData');
  await rejectsCode(() => source.getList({ target: { kind: 'unknown' } }), 'unsupported');
});

test('metadata, namespaced tags, exact tag search, cover authentication and one chapter', async () => {
  const { source } = load({}, url => url.pathname.endsWith('/metadata') ? archive() : { data: [], recordsFiltered: 0 });
  const comic = await source.getComic({ comicId: ID });
  assert.equal(comic.title, '测试漫画');
  assert.equal(comic.description, '简介\n页数：3\n格式：cbz');
  assert.equal(comic.tags.length, 3);
  assert.equal(comic.tags[0].kind, 'author');
  assert.equal(comic.tags[0].name, 'Jane Doe');
  assert.equal(comic.tags[0].target.query, '"artist:Jane Doe$"');
  const result = await source.getList({ target: comic.tags[0].target });
  assert.equal(result.nextCursor, null);
  const cover = await source.resolveCover({ url: comic.coverUrl });
  assert.equal(cover.url, 'https://lrr.example/library/api/archives/' + ID + '/thumbnail');
  assert.ok(cover.headers.Authorization);
  const chapters = await source.getChapters({ comicId: ID, cursor: null });
  assert.deepEqual(json(chapters), { items: [{ id: 'main', title: comic.title, order: 1 }], nextCursor: null, totalPages: 1 });
  await rejectsCode(() => source.getChapters({ comicId: ID, cursor: 'unexpected' }), 'invalidData');
  const fresh = load({}, () => archive());
  assert.deepEqual(json(await fresh.source.getChapters({ comicId: ID })), json(chapters));
});

test('reading preserves page order and works after runtime recreation, without a prior directory request', async () => {
  const paths = [
    '/api/archives/' + ID + '/page?path=001%20a.jpg',
    'api/archives/' + ID + '/page?path=002.jpg',
    'https://lrr.example/library/api/archives/' + ID + '/page?path=003.jpg',
  ];
  const { source } = load({}, url => {
    assert.equal(url.searchParams.get('force'), 'false');
    return { pages: paths, job: 1 };
  });
  const chapter = await source.getChapter({ comicId: ID, chapterId: 'main' });
  assert.deepEqual(json(chapter.pages.map(page => page.id)), ['page-1', 'page-2', 'page-3']);
  const fresh = load({ apiKey: 'updated-key' });
  for (let index = 0; index < chapter.pages.length; index++) {
    const image = await fresh.source.resolveImage({ comicId: ID, chapterId: 'main', pageIndex: index, page: chapter.pages[index] });
    assert.equal(image.url, 'https://lrr.example/library/api/archives/' + ID + '/page?path=' + ['001%20a.jpg', '002.jpg', '003.jpg'][index]);
    assert.equal(image.headers.Authorization, 'Bearer ' + Buffer.from('updated-key').toString('base64'));
  }
  await rejectsCode(() => source.getChapter({ comicId: ID, chapterId: 'other' }), 'notFound');
  await rejectsCode(() => source.getComic({ comicId: 'TANK_1234567890' }), 'notFound');
});

test('settings load offline; connection test refreshes and persists only category dropdown entries', async () => {
  const { source, storage, values, requests } = load({}, url => url.pathname.endsWith('/categories')
    ? [{ id: 'cat-1', name: '收藏', archives: [ID] }, { id: 'cat-1' }, { id: 'cat-2', name: '动态分类', search: 'artist:foo' }]
    : { data: [], recordsFiltered: 0 });
  assert.equal((await source.getSettings()).find(setting => setting.key === 'category').options.length, 1);
  assert.equal(requests.length, 0);
  const result = await source.onAction({ key: 'connect' });
  assert.match(result.message, /2 个分类/);
  assert.deepEqual(storage.get('categories').items, [{ value: 'cat-1', label: '收藏' }, { value: 'cat-2', label: '动态分类' }]);
  assert.equal(JSON.stringify([...storage]).includes('秘密'), false);
  assert.equal(JSON.stringify([...storage]).includes(ID), false);
  const fresh = load({}, undefined, storage);
  assert.equal((await fresh.source.getSettings()).find(setting => setting.key === 'category').options.length, 3);
  const anotherServer = load({ baseUrl: 'https://other.example' }, undefined, storage);
  assert.equal((await anotherServer.source.getSettings()).find(setting => setting.key === 'category').options.length, 1);
  values.category = 'removed-category';
  assert.equal((await source.getSettings()).find(setting => setting.key === 'category').options.at(-1).value, 'removed-category');
  await source.onSettingChanged({ key: 'baseUrl', value: 'https://other.example' });
  assert.equal(storage.has('categories'), false);
  await rejectsCode(() => source.onAction({ key: 'unknown' }), 'unsupported');
});

test('failed category refresh preserves previous cache, and malformed category results fail explicitly', async () => {
  const old = { base: 'https://lrr.example/library', items: [{ value: 'saved', label: 'Saved' }] };
  for (const response of [{ status: 401, body: {} }, { status: 200, body: {} }]) {
    const store = new Map([['categories', old]]);
    const { source } = load({}, url => url.pathname.endsWith('/categories') ? response : { data: [], recordsFiltered: 0 }, store);
    await assert.rejects(() => source.onAction({ key: 'connect' }));
    assert.deepEqual(store.get('categories'), old);
  }
});

test('anonymous public access sends no authorization, empty base URL does not prevent opening settings', async () => {
  const { source, requests } = load({ apiKey: '' });
  await source.search({ query: '' });
  assert.deepEqual(requests[0].headers, {});
  const unset = load({ baseUrl: '' });
  await unset.source.getSettings();
  await rejectsCode(() => unset.source.search({ query: '' }), 'requestFailed');
  assert.equal(unset.requests.length, 0);
});

test('ASCII Base64 padding and IPv6, HTTP, default ports, non-default ports', async () => {
  for (const key of ['a', 'ab', 'abc', 'abcd', 'HEATHEN', '🙂']) {
    const { source, requests } = load({ baseUrl: 'HTTP://[::1]:8080/', apiKey: key });
    await source.search({ query: '' });
    assert.equal(requests[0].headers.Authorization, 'Bearer ' + Buffer.from(key).toString('base64'));
    assert.equal(new URL(requests[0].url).origin, 'http://[::1]:8080');
  }
  const { source } = load({ baseUrl: 'https://LRR.example:443' });
  assert.equal((await source.resolveCover({ url: 'https://lrr.example/api/cover' })).url, 'https://lrr.example/api/cover');
});

test('invalid configuration is rejected before HTTP', async () => {
  for (const baseUrl of ['example.org', 'file:///tmp', 'https://user:pass@lrr.example', 'https://lrr.example/api',
    'https://lrr.example/?token=secret', 'https://lrr.example/#secret', 'https://lrr.example/../bad', 'https://lrr.example:99999', 'https://lrr.example/%2e%2e']) {
    const { source, requests } = load({ baseUrl });
    await rejectsCode(() => source.search({ query: '' }), 'requestFailed');
    assert.equal(requests.length, 0, baseUrl);
  }
});

test('image URLs never send credentials to another origin, path prefix or stale server', async () => {
  const { source, requests } = load();
  for (const url of ['https://evil.example/api/image', '//evil.example/image', 'javascript:alert(1)',
    'https://lrr.example:8443/library/image', 'http://lrr.example/library/image',
    'https://user:pass@lrr.example/library/image', '/outside/image', '../image',
    '/library/../outside/image', 'https://lrr.example/library/%2e%2e/image',
    'https://lrr.example/library%2f../image', 'https://lrr.example/library/evil\\image', '', null]) {
    await rejectsCode(() => source.resolveCover({ url }), 'invalidData');
    await rejectsCode(() => source.resolveImage({ comicId: ID, chapterId: 'main', page: { path: url } }), 'invalidData');
  }
  assert.equal(requests.length, 0);
});

test('HTTP errors and API failures use host errors without leaking server data', async () => {
  for (const [status, expected] of [[401, 'loginRequired'], [403, 'loginRequired'], [404, 'notFound'], [204, 'requestFailed'], [500, 'requestFailed']]) {
    const { source } = load({}, () => ({ status, body: { error: 'server leaked secret' } }));
    await assert.rejects(() => source.search({ query: '' }), error => error.code === expected && !error.message.includes('secret'));
  }
  for (const body of [{ success: 0 }, { error: 'server leaked secret' }]) {
    const { source } = load({}, () => body);
    await rejectsCode(() => source.search({ query: '' }), 'requestFailed');
  }
});

test('malformed data is rejected rather than silently returning an empty library or dropping pages', async () => {
  for (const body of ['<html>login</html>', {}, { data: [], recordsFiltered: -1 }, { data: [], recordsFiltered: '10' }]) {
    const { source } = load({}, () => body);
    await rejectsCode(() => source.search({ query: '' }), 'invalidData');
  }
  for (const pages of [[], null, [''], ['/api/page', null]]) {
    const { source } = load({}, () => ({ pages }));
    await rejectsCode(() => source.getChapter({ comicId: ID, chapterId: 'main' }), 'invalidData');
  }
  const { source } = load({}, () => archive(ID2));
  await rejectsCode(() => source.getComic({ comicId: ID }), 'invalidData');
});
