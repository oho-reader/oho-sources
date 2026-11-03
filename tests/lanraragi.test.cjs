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
  tags: 'artist:Jane Doe, language:汉语, comedy, date_added:123, source:https://example.org',
  pagecount: 3, summary: '简介',
});
const json = value => JSON.parse(JSON.stringify(value));

function load(overrides = {}, handler = () => ({ data: [], recordsFiltered: 0 }), sharedStorage, serverInfo = { archives_per_page: 2 }) {
  let source;
  let initializing = true;
  const values = { baseUrl: 'https://lrr.example/library/', apiKey: '秘密-key', ...overrides };
  const storage = sharedStorage || new Map();
  const requests = [];
  const infoRequests = [];
  class HostError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const guard = () => assert.equal(initializing, false, 'No top-level host calls');
  const context = vm.createContext({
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
        const url = new URL(request.url);
        if (url.pathname.endsWith('/api/info')) {
          infoRequests.push(json(request));
          return { status: 200, body: serverInfo };
        }
        requests.push(json(request));
        const result = await handler(url, request);
        return result && Object.hasOwn(result, 'status') ? result : { status: 200, body: result };
      } },
    },
  });
  vm.runInContext(code, context, { timeout: 2000 });
  initializing = false;
  return { source, values, storage, requests, infoRequests };
}

async function rejectsCode(fn, code) {
  await assert.rejects(fn, error => error.code === code);
}

const library = { kind: 'library' };

test('valid manifest, one registration, no top-level I/O, required hooks', () => {
  const manifest = JSON.parse(code.match(/\/\* @oho-source\s*([\s\S]*?)\*\//)[1]);
  assert.equal(manifest.id, 'lanraragi');
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.apiVersion, 1);
  const { source } = load();
  for (const name of ['getComic', 'getChapters', 'getChapter', 'resolveImage']) assert.equal(typeof source[name], 'function');
  assert.equal(new Set(source.settings.map(setting => setting.key)).size, source.settings.length);
  assert.equal(source.settings.find(setting => setting.key === 'apiKey').secret, true);
});

test('UTF-8 authentication, prefix and direct page requests including short final page', async () => {
  const { source, requests } = load({}, url => {
    assert.equal(url.pathname, '/library/api/search');
    const start = Number(url.searchParams.get('start'));
    return { data: start === 0 ? [archive(), archive(ID2)] : [archive(ID3)], recordsFiltered: 3 };
  });
  const last = await source.getList({ target: library, page: 2, filters: {} });
  assert.equal(last.items.length, 1);
  assert.equal(last.totalPages, 2);
  assert.equal(Object.hasOwn(last, 'nextCursor'), false);
  assert.equal(requests.length, 1, 'no intermediate search requests');
  const first = await source.getList({ target: library, page: 1, filters: {} });
  assert.equal(first.items.length, 2);
  assert.equal(first.totalPages, 2);
  assert.deepEqual(requests.map(request => new URL(request.url).searchParams.get('start')), ['2', '0']);
  for (const request of requests) {
    assert.equal(request.headers.Authorization, 'Bearer ' + Buffer.from('秘密-key').toString('base64'));
    const params = new URL(request.url).searchParams;
    assert.equal(params.get('groupby_tanks'), 'true');
    assert.equal(params.get('sortby'), 'date_added');
    assert.equal(params.get('order'), 'desc');
  }
});

test('parallel searches directly address independent pages without prior requests', async () => {
  const { source, requests } = load({}, () => ({ data: [archive()], recordsFiltered: 100 }));
  await Promise.all([
    source.search({ query: 'one', page: 12 }), source.search({ query: 'two', page: 4 }),
  ]);
  assert.deepEqual(requests.map(request => new URL(request.url).searchParams.get('start')), ['22', '6']);
  assert.deepEqual(requests.map(request => new URL(request.url).searchParams.get('filter')), ['one', 'two']);
});

test('page must be a positive safe integer and offsets must not overflow', async () => {
  for (const page of [undefined, null, 0, -1, 1.5, '2', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const { source, requests, infoRequests } = load();
    await rejectsCode(() => source.search({ query: '', page }), 'invalidData');
    assert.equal(requests.length + infoRequests.length, 0);
  }
  const { source, requests } = load();
  await rejectsCode(() => source.getList({ target: library, page: Number.MAX_SAFE_INTEGER }), 'invalidData');
  assert.equal(requests.length, 0);
});

test('single-page totals use server capacity rather than returned item count', async () => {
  for (const target of [library, { kind: 'category', id: 'group-wadamemo' }]) {
    const { source } = load({}, () => ({ data: [archive(), archive(ID2)], recordsFiltered: 4 }), undefined, { archives_per_page: 100 });
    const result = await source.getList({ target, page: 1 });
    assert.equal(result.items.length, 2);
    assert.equal(result.totalPages, 1);
  }
});

test('missing archive files do not shrink page capacity or repeat the server window', async () => {
  const { source, requests, infoRequests } = load({}, () => ({ data: [archive()], recordsFiltered: 4 }));
  const first = await source.getList({ target: library, page: 1 });
  const second = await source.getList({ target: library, page: 2 });
  assert.equal(first.totalPages, 2);
  assert.equal(second.totalPages, 2);
  assert.equal(new URL(requests[1].url).searchParams.get('start'), '2');
  assert.equal(infoRequests.length, 2, 'each page works independently of runtime state');
});

test('invalid server capacity fails explicitly instead of guessing', async () => {
  for (const archives_per_page of [undefined, null, 0, -1, '100', 1.5]) {
    const { source, requests } = load({}, undefined, undefined, { archives_per_page });
    await rejectsCode(() => source.getList({ target: library, page: 1 }), 'invalidData');
    assert.equal(requests.length, 0);
  }
});

test('empty out-of-range page preserves server total and does not redirect', async () => {
  const { source, requests } = load({}, () => ({ data: [], recordsFiltered: 100 }));
  const result = await source.search({ query: '', page: 99 });
  assert.deepEqual(json(result.items), []);
  assert.equal(result.totalPages, 50);
  assert.equal(new URL(requests[0].url).searchParams.get('start'), '196');
});

test('category, filters and query are correctly encoded and shared by browse/search', async () => {
  const { source, requests } = load({ category: 'cat-123', sort: 'title:asc', newOnly: true, untaggedOnly: true });
  await source.search({ query: ' artist:"张 三" & ? ', page: 1, filters: { sort: 'title:asc', newOnly: 'true', untaggedOnly: 'true' } });
  await source.getList({ target: library, page: 1, filters: { sort: 'title:desc' } });
  const first = new URL(requests[0].url).searchParams;
  assert.equal(first.get('filter'), 'artist:"张 三" & ?');
  assert.equal(first.has('category'), false, 'saved global category must not affect search');
  assert.equal(first.get('newonly'), 'true');
  assert.equal(first.get('untaggedonly'), 'true');
  assert.equal(first.get('sortby'), 'title');
  assert.equal(first.get('order'), 'asc');
  assert.equal(new URL(requests[1].url).searchParams.get('order'), 'desc');
  await rejectsCode(() => source.search({ query: '', page: 1, filters: { sort: 'bad' } }), 'invalidData');
  await rejectsCode(() => source.getList({ target: { kind: 'unknown' }, page: 1 }), 'unsupported');
});

test('metadata, quoted exact tag searches, cover authentication and unchanged chapter cursor', async () => {
  const { source, requests } = load({}, url => {
    if (url.pathname.endsWith('/metadata')) return archive();
    const matches = archive().tags.split(',').map(tag => '"' + tag.trim() + '"').includes(url.searchParams.get('filter'));
    return { data: matches ? [archive()] : [], recordsFiltered: matches ? 1 : 0 };
  });
  const comic = await source.getComic({ comicId: ID });
  assert.equal(comic.title, '测试漫画');
  assert.equal(comic.description, '简介');
  assert.equal(comic.tags.length, 5);
  assert.equal(comic.footer, '3P | cbz');
  assert.equal(comic.listHiddenTagGroups, undefined);
  assert.equal(comic.addedAt, '1970-01-01T00:02:03.000Z');
  assert.deepEqual(json(comic.tags.slice(3)), [{ kind: 'metadata', group: '页数', name: '3' }, { kind: 'metadata', group: '文件类型', name: 'cbz' }]);
  assert.equal(comic.tags[0].kind, 'author');
  assert.deepEqual(json(comic.tags.map(tag => tag.group ?? null)), ['artist', 'language', null, '页数', '文件类型']);
  assert.equal(comic.tags[0].name, 'Jane Doe');
  assert.deepEqual(json(comic.tags.slice(0, 3).map(tag => tag.searchQuery)), ['"artist:Jane Doe"', '"language:汉语"', '"comedy"']);
  assert.ok(comic.tags.every(tag => !Object.hasOwn(tag, 'target')));
  for (const tag of comic.tags.slice(0, 3)) {
    const result = await source.search({ query: tag.searchQuery, page: 1 });
    assert.deepEqual(json(result.items.map(item => item.id)), [ID]);
    assert.equal(new URL(requests.at(-1).url).searchParams.get('filter'), tag.searchQuery);
  }
  const cover = await source.resolveCover({ url: comic.coverUrl });
  assert.equal(cover.url, 'https://lrr.example/library/api/archives/' + ID + '/thumbnail');
  assert.ok(cover.headers.Authorization);
  const chapters = await source.getChapters({ comicId: ID, cursor: null });
  assert.deepEqual(json(chapters), { items: [{ id: 'main', title: comic.title, order: 1 }], nextCursor: null, totalPages: 1 });
  await rejectsCode(() => source.getChapters({ comicId: ID, cursor: 'unexpected' }), 'invalidData');
  const fresh = load({}, () => archive());
  assert.deepEqual(json(await fresh.source.getChapters({ comicId: ID })), json(chapters));
});

test('description only uses a nonblank summary and clears absent summaries', async () => {
  for (const summary of [undefined, null, '', '  \n ', 42, '  Server summary\nSecond line  ']) {
    const item = { ...archive(), summary };
    const { source } = load({}, url => url.pathname.endsWith('/metadata')
      ? item : { data: [item], recordsFiltered: 1 });
    const expected = typeof summary === 'string' && summary.trim() ? summary.trim() : null;
    const detail = await source.getComic({ comicId: ID });
    const listed = (await source.search({ query: '', page: 1 })).items[0];
    for (const comic of [detail, listed]) {
      assert.equal(comic.description, expected);
      assert.deepEqual(json(comic.tags.filter(tag => tag.kind === 'metadata')), [
        { kind: 'metadata', group: '页数', name: '3' },
        { kind: 'metadata', group: '文件类型', name: 'cbz' },
      ]);
    }
  }
});

test('missing archive facts do not create synthetic description or metadata tags', async () => {
  const { source } = load({}, () => ({ ...archive(), summary: null, pagecount: undefined, extension: '  ' }));
  const comic = await source.getComic({ comicId: ID });
  assert.equal(comic.description, null);
  assert.equal(comic.tags.some(tag => tag.kind === 'metadata'), false);
});

test('reading preserves page order and works after runtime recreation', async () => {
  const paths = ['/api/archives/' + ID + '/page?path=001%20a.jpg', 'api/archives/' + ID + '/page?path=002.jpg', 'https://lrr.example/library/api/archives/' + ID + '/page?path=003.jpg'];
  const { source } = load({}, url => {
    if (url.pathname.endsWith('/metadata')) return archive();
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
  await rejectsCode(() => source.getComic({ comicId: 'TANK_invalid' }), 'notFound');
});

test('settings contain only connection fields; testing never fetches categories or changes storage', async () => {
  const { source, storage, requests } = load({}, url => {
    assert.equal(url.pathname, '/library/api/search');
    return { data: [], recordsFiltered: 0 };
  });
  assert.deepEqual(json(source.settings.map(setting => [setting.key, setting.label])), [
    ['baseUrl', '服务器地址'], ['apiKey', 'API Key'], ['connect', '测试连接'],
  ]);
  assert.equal(requests.length, 0);
  assert.equal((await source.onAction({ key: 'connect' })).message, '连接成功');
  assert.equal(requests.length, 1);
  assert.equal(storage.size, 0);
  assert.deepEqual(json(source.searchFilters), json(source.listFilters));
  assert.deepEqual(json(source.listFilters.map(filter => filter.key)), ['sort', 'newOnly', 'untaggedOnly']);
  await rejectsCode(() => source.onAction({ key: 'unknown' }), 'unsupported');
});

test('category directory preserves order without storing a cache, and empty directory still offers All', async () => {
  let categories = [{ id: 'static-cat', name: '收藏', archives: [ID] }, { id: 'dynamic-cat', name: ' 动态分类 ' }, { id: 'static-cat' }, { id: 'unnamed', name: ' ' }, { id: 'all' }, null, { id: ' ' }, {}];
  const { source, requests, storage } = load({}, () => categories);
  assert.deepEqual(json(await source.getCategories({})), [
    { title: '书库', items: [{ title: '全部', target: { kind: 'category', id: 'all' } }] },
    { title: '分类', items: [
      { title: '收藏', target: { kind: 'category', id: 'static-cat' } },
      { title: '动态分类', target: { kind: 'category', id: 'dynamic-cat' } },
      { title: 'unnamed', target: { kind: 'category', id: 'unnamed' } },
    ] },
  ]);
  assert.equal(requests.length, 1);
  assert.equal(storage.size, 0);
  categories = [{ id: 'new-cat', name: '新分类' }];
  assert.equal((await source.getCategories({}))[1].items[0].title, '新分类');
  categories = [];
  assert.equal((await source.getCategories({})).length, 1);
});

test('category failures do not mutate storage and do not affect connection testing', async () => {
  const old = { base: 'https://lrr.example/library', items: [{ value: 'saved', label: 'Saved' }] };
  for (const [response, expected] of [[{ status: 401, body: {} }, 'loginRequired'], [{ status: 500, body: {} }, 'requestFailed'], [{ status: 200, body: {} }, 'invalidData']]) {
    for (const method of ['getCategories', 'onAction']) {
      const store = new Map([['categories', old]]);
      const { source } = load({}, url => url.pathname.endsWith('/categories') ? response : { data: [], recordsFiltered: 0 }, store);
      if (method === 'getCategories') await rejectsCode(() => source[method]({ key: 'connect' }), expected);
      else assert.equal((await source.onAction({ key: 'connect' })).message, '连接成功');
      assert.deepEqual(store.get('categories'), old);
    }
  }
});

test('category entry overrides saved category and directly addresses pages after runtime recreation', async () => {
  const { source, values, requests } = load({ category: 'saved-cat', sort: 'title:desc' }, () => ({ data: [archive()], recordsFiltered: 100 }));
  const target = { kind: 'category', id: 'chosen & 中文' };
  const fresh = load({ category: 'different-saved-cat', sort: 'title:desc' });
  await fresh.source.getList({ target, page: 12, filters: { sort: 'title:desc' } });
  const params = new URL(fresh.requests[0].url).searchParams;
  assert.equal(params.get('category'), target.id);
  assert.equal(params.get('start'), '22');
  assert.equal(params.get('sortby'), 'title');
  assert.equal(params.get('order'), 'desc');
  values.category = 'changed-saved-cat';
  await source.getList({ target, page: 2 });
  await source.getList({ target: { kind: 'category', id: 'all' }, page: 1 });
  assert.equal(new URL(requests.at(-1).url).searchParams.has('category'), false);
  await source.getList({ target: library, page: 1 });
  assert.equal(new URL(requests.at(-1).url).searchParams.has('category'), false);
  assert.equal(new URL(requests.at(-1).url).searchParams.get('sortby'), 'date_added', 'saved global sort is ignored');
  for (const id of [undefined, null, '', ' ', 42]) {
    await rejectsCode(() => source.getList({ target: { kind: 'category', id }, page: 1 }), 'invalidData');
  }
});

test('anonymous access, UTF-8 Base64 padding, IPv6 and HTTP ports', async () => {
  const { source, requests } = load({ apiKey: '' });
  await source.search({ query: '', page: 1 });
  assert.deepEqual(requests[0].headers, {});
  for (const key of ['a', 'ab', 'abc', 'abcd', 'HEATHEN', '🙂']) {
    const sample = load({ baseUrl: 'HTTP://[::1]:8080/', apiKey: key });
    await sample.source.search({ query: '', page: 1 });
    assert.equal(sample.requests[0].headers.Authorization, 'Bearer ' + Buffer.from(key).toString('base64'));
    assert.equal(new URL(sample.requests[0].url).origin, 'http://[::1]:8080');
  }
  const normalized = load({ baseUrl: 'https://LRR.example:443' });
  assert.equal((await normalized.source.resolveCover({ url: 'https://lrr.example/api/cover' })).url, 'https://lrr.example/api/cover');
});

test('invalid configuration is rejected before HTTP, but settings still open', async () => {
  for (const baseUrl of ['', 'example.org', 'file:///tmp', 'https://user:pass@lrr.example', 'https://lrr.example/api', 'https://lrr.example/?token=secret', 'https://lrr.example/#secret', 'https://lrr.example/../bad', 'https://lrr.example:99999', 'https://lrr.example/%2e%2e']) {
    const { source, requests, infoRequests } = load({ baseUrl });
    assert.equal(source.settings.length, 3);
    await rejectsCode(() => source.search({ query: '', page: 1 }), 'requestFailed');
    assert.equal(requests.length + infoRequests.length, 0, baseUrl);
  }
});

test('image URLs never send credentials to another origin, path prefix or stale server', async () => {
  const { source, requests } = load();
  for (const url of ['https://evil.example/api/image', '//evil.example/image', 'javascript:alert(1)', 'https://lrr.example:8443/library/image', 'http://lrr.example/library/image', 'https://user:pass@lrr.example/library/image', '/outside/image', '../image', '/library/../outside/image', 'https://lrr.example/library/%2e%2e/image', 'https://lrr.example/library%2f../image', 'https://lrr.example/library/evil\\image', '', null]) {
    await rejectsCode(() => source.resolveCover({ url }), 'invalidData');
    await rejectsCode(() => source.resolveImage({ comicId: ID, chapterId: 'main', page: { path: url } }), 'invalidData');
  }
  assert.equal(requests.length, 0);
});

test('HTTP errors and API failures use host errors without leaking server data', async () => {
  for (const [status, expected] of [[401, 'loginRequired'], [403, 'loginRequired'], [404, 'notFound'], [204, 'requestFailed'], [500, 'requestFailed']]) {
    const { source } = load({}, () => ({ status, body: { error: 'server leaked secret' } }));
    await assert.rejects(() => source.search({ query: '', page: 12 }), error => error.code === expected && !error.message.includes('secret'));
  }
  for (const body of [{ success: 0 }, { error: 'server leaked secret' }]) {
    const { source } = load({}, () => body);
    await rejectsCode(() => source.search({ query: '', page: 1 }), 'requestFailed');
  }
});

test('malformed data is rejected rather than silently dropping pages', async () => {
  for (const body of ['<html>login</html>', {}, { data: [], recordsFiltered: -1 }, { data: [], recordsFiltered: '10' }]) {
    const { source } = load({}, () => body);
    await rejectsCode(() => source.search({ query: '', page: 1 }), 'invalidData');
  }
  for (const pages of [[], null, [''], ['/api/page', null]]) {
    const { source } = load({}, url => url.pathname.endsWith('/metadata') ? archive() : { pages });
    await rejectsCode(() => source.getChapter({ comicId: ID, chapterId: 'main' }), 'invalidData');
  }
  const { source } = load({}, () => archive(ID2));
  await rejectsCode(() => source.getComic({ comicId: ID }), 'invalidData');
});

test('remote favorites expose real categories, counts and readonly dynamic membership', async () => {
  const { source } = load({}, () => [
    { id: 'static', name: 'My books', archives: [ID, ID2, 'TANK_1234567890'], search: '' },
    { id: 'dynamic', name: 'Rule', archives: [], search: 'artist:test' },
  ]);
  assert.deepEqual(json(source.favorites), { folders: true, create: true });
  const folders = await source.getFavoriteFolders();
  assert.equal(folders[0].count, 3);
  assert.deepEqual(json(folders[0].capabilities), ['rename', 'delete', 'add', 'remove']);
  assert.deepEqual(json(folders[1].capabilities), ['rename', 'delete']);
  assert.equal(Object.hasOwn(folders[1], 'count'), false);
  assert.equal(Object.hasOwn(folders[0], 'sorts'), false);
});

test('favorite reads address one page in website default order without filters', async () => {
  const { source, requests } = load({}, () => ({ data: [archive()], recordsFiltered: 5 }));
  const page = await source.getFavoriteComics({ folderId: 'folder /?', page: 3 });
  assert.equal(page.totalPages, 3);
  const params = new URL(requests[0].url).searchParams;
  assert.equal(params.get('category'), 'folder /?');
  assert.equal(params.get('start'), '4');
  assert.equal(params.has('sortby'), false);
  assert.equal(params.has('order'), false);
  assert.equal(params.get('filter'), '');
  assert.equal(params.get('newonly'), 'false');
  assert.equal(params.get('untaggedonly'), 'false');
  assert.equal(requests.filter(r => new URL(r.url).pathname.endsWith('/search')).length, 1);
});

test('favorite mutations use authenticated form requests and preserve pinned category on rename', async () => {
  const { source, requests } = load({}, (url, request) => {
    if (request.method === 'GET') return { id: 'folder', search: '', pinned: 1 };
    return { success: 1, category_id: 'new-folder' };
  });
  assert.deepEqual(json(await source.createFavoriteFolder({ name: 'New & 漫画' })), { id: 'new-folder' });
  await source.renameFavoriteFolder({ folderId: 'folder', name: 'Renamed' });
  await source.addFavorite({ folderId: 'folder', comicIds: [ID, ID2] });
  await source.removeFavorite({ folderId: 'folder', comicIds: [ID] });
  await source.deleteFavoriteFolder({ folderId: 'folder' });
  const writes = requests.filter(request => request.method !== 'GET');
  assert.deepEqual(writes.map(request => request.method), ['PUT', 'PUT', 'PUT', 'PUT', 'DELETE', 'DELETE']);
  assert.equal(new URLSearchParams(writes[0].body).get('name'), 'New & 漫画');
  assert.equal(new URLSearchParams(writes[1].body).get('pinned'), 'true');
  for (const request of writes) {
    assert.ok(request.headers.Authorization);
    assert.equal(request.headers['Content-Type'], 'application/x-www-form-urlencoded');
  }
  assert.ok(writes[2].url.endsWith('/categories/folder/' + ID));
});

test('dynamic favorites reject member writes and remote errors are not hidden', async () => {
  const dynamic = load({}, () => ({ search: 'artist:test' }));
  await rejectsCode(() => dynamic.source.addFavorite({ folderId: 'dynamic', comicIds: [ID] }), 'unsupported');
  assert.equal(dynamic.requests.length, 1);
  const failed = load({}, () => ({ status: 423, body: { error: 'locked' } }));
  await rejectsCode(() => failed.source.deleteFavoriteFolder({ folderId: 'locked' }), 'requestFailed');
});

const TANK = 'TANK_1234567890';
const filePages = (id, count) => Array.from({ length: count }, (_, i) => `/api/archives/${id}/page?path=${i + 1}.jpg`);

// Download safety: page cuts must neither omit pages nor include adjacent chapters.
test('archive TOC sorts starts, fills the leading gap and slices exact file-local pages', async () => {
  const meta = { ...archive(), pagecount: 8, toc: [{ name: '第二话', page: 6 }, { name: '第一话', page: 3 }] };
  const handler = url => url.pathname.endsWith('/metadata') ? meta : { pages: filePages(ID, 8) };
  const { source } = load({}, handler);
  const directory = await source.getChapters({ comicId: ID });
  assert.deepEqual(json(directory.items), [
    { id: 'p1', title: '未命名章节', order: 1 },
    { id: 'p3', title: '第一话', order: 2 },
    { id: 'p6', title: '第二话', order: 3 },
  ]);
  const all = [];
  for (const [chapterId, expected] of [['p1', [1, 2]], ['p3', [3, 4, 5]], ['p6', [6, 7, 8]]]) {
    const fresh = load({}, handler);
    const chapter = await fresh.source.getChapter({ comicId: ID, chapterId });
    assert.deepEqual(json(chapter.pages.map(page => page.id)), expected.map(i => 'page-' + i));
    all.push(...chapter.pages.map(page => page.id));
    for (const page of chapter.pages) {
      const image = await load({ apiKey: 'new-key' }).source.resolveImage({ comicId: ID, chapterId, page });
      assert.ok(image.url.includes('/archives/' + ID + '/page?'));
      assert.equal(image.headers.Authorization, 'Bearer ' + Buffer.from('new-key').toString('base64'));
    }
  }
  assert.deepEqual(all, Array.from({ length: 8 }, (_, i) => 'page-' + (i + 1)));
  await rejectsCode(() => source.getChapter({ comicId: ID, chapterId: 'p4' }), 'notFound');
});

test('Tankoubon search, detail, unified tags and cover use Tankoubon identity', async () => {
  const { source, requests } = load({}, url => {
    if (url.pathname.endsWith('/search')) return { data: [{ ...archive(), arcid: TANK, title: '合集' }], recordsFiltered: 1 };
    if (url.pathname.endsWith('/full')) return { result: {
      id: TANK, name: '合集', summary: '合集简介', tags: 'artist:Jane Doe', archives: [ID, ID2],
      full_data: [archive(), { ...archive(ID2), tags: 'artist:Jane Doe, group:Jane Doe, artist:jane doe' }],
    } };
    if (url.pathname.endsWith('/tags')) return { status: 404, body: {} };
    assert.fail('unexpected request: ' + url.pathname);
  });
  const listed = (await source.search({ query: '', page: 1 })).items[0];
  assert.equal(listed.id, TANK);
  assert.equal(listed.coverUrl, `https://lrr.example/library/api/tankoubons/${TANK}/thumbnail`);
  const detail = await source.getComic({ comicId: TANK });
  assert.equal(detail.title, '合集');
  assert.equal(detail.description, '合集简介');
  assert.equal(detail.tags.find(t => t.kind === 'metadata' && t.group === '页数').name, '6');
  assert.equal(detail.tags.find(t => t.kind === 'author').name, 'Jane Doe');
  assert.deepEqual(json(detail.tags.filter(t => t.searchQuery).map(t => t.searchQuery)), [
    '"artist:Jane Doe"', '"language:汉语"', '"comedy"', '"group:Jane Doe"', '"artist:jane doe"',
  ]);
  assert.equal(detail.tags.find(t => t.kind === 'metadata' && t.group === '文件类型').name, 'tank');
  assert.equal(listed.tags.find(t => t.kind === 'metadata' && t.group === '文件类型').name, 'tank');
  assert.equal(requests.some(r => new URL(r.url).pathname.endsWith('/tags')), false);
  const directory = await source.getChapters({ comicId: TANK });
  assert.deepEqual(json(directory.items.map(c => [c.id, c.title, c.group ?? null])), [
    [ID + ':main', archive().title, null],
    [ID2 + ':main', archive(ID2).title, null],
  ]);
  assert.equal((await source.resolveCover({ url: detail.coverUrl })).url, listed.coverUrl);
  assert.equal(new URL(requests.find(r => r.url.includes('/full')).url).searchParams.get('page'), '-1');
});

test('mixed Tankoubon uses archive groups, preserves member order and only extracts the selected file', async () => {
  let members = [ID2, ID];
  const metas = [
    { ...archive(), title: '同名卷', pagecount: 5, toc: [{ name: '第一话', page: 2 }, { name: '第二话', page: 4 }] },
    { ...archive(ID2), title: '同名卷' },
  ];
  const handler = url => {
    if (url.pathname.endsWith('/full')) return { result: { id: TANK, archives: members, full_data: metas } };
    if (url.pathname.endsWith('/' + TANK)) return { id: TANK, archives: members };
    const id = url.pathname.split('/archives/')[1]?.split('/')[0];
    if (url.pathname.endsWith('/metadata')) return metas.find(meta => meta.arcid === id);
    if (url.pathname.endsWith('/files')) return { pages: filePages(id, id === ID ? 5 : 3) };
    assert.fail('unexpected request: ' + url.pathname);
  };
  const { source } = load({}, handler);
  const directory = await source.getChapters({ comicId: TANK });
  assert.deepEqual(json(directory.items.map(c => [c.id, c.order, c.group])), [
    [ID2 + ':main', 1, { id: ID2, title: '同名卷' }],
    [ID + ':p1', 2, { id: ID, title: '同名卷' }],
    [ID + ':p2', 3, { id: ID, title: '同名卷' }],
    [ID + ':p4', 4, { id: ID, title: '同名卷' }],
  ]);
  const fresh = load({}, handler);
  const chapter = await fresh.source.getChapter({ comicId: TANK, chapterId: ID + ':p4' });
  assert.deepEqual(json(chapter.pages.map(p => p.id)), ['page-4', 'page-5']);
  assert.deepEqual(fresh.requests.filter(r => r.url.includes('/files')).map(r => new URL(r.url).pathname), ['/library/api/archives/' + ID + '/files']);
  const wholeFile = await load({}, handler).source.getChapter({ comicId: TANK, chapterId: ID2 + ':main' });
  assert.equal(wholeFile.pages.length, 3);
  members = [ID, ID2];
  const reordered = await load({}, handler).source.getChapters({ comicId: TANK });
  assert.deepEqual(json(reordered.items.map(c => c.id)), [ID + ':p1', ID + ':p2', ID + ':p4', ID2 + ':main']);
  members = [ID2];
  await rejectsCode(() => load({}, handler).source.getChapter({ comicId: TANK, chapterId: ID + ':p4' }), 'notFound');
});

test('chapters in different member files cannot collide or cross a file boundary', async () => {
  const metas = [ID, ID2].map(id => ({ ...archive(id), toc: [{ page: 1, name: '第一话' }, { page: 3, name: '第二话' }] }));
  const { source } = load({}, url => {
    if (url.pathname.endsWith('/full')) return { result: { id: TANK, archives: [ID, ID2], full_data: metas } };
    if (url.pathname.endsWith('/' + TANK)) return { id: TANK, archives: [ID, ID2] };
    const id = url.pathname.split('/archives/')[1]?.split('/')[0];
    return url.pathname.endsWith('/metadata') ? metas.find(meta => meta.arcid === id) : { pages: filePages(id, 3) };
  });
  const directory = await source.getChapters({ comicId: TANK });
  assert.equal(new Set(directory.items.map(c => c.id)).size, 4);
  for (const id of [ID, ID2]) {
    const chapter = await source.getChapter({ comicId: TANK, chapterId: id + ':p3' });
    assert.equal(chapter.pages.length, 1);
    assert.ok(chapter.pages[0].path.includes('/archives/' + id + '/'));
  }
});

test('malformed or stale TOC fails rather than downloading another range', async () => {
  for (const toc of [{}, [{ page: 0, name: 'bad' }], [{ page: 4, name: 'bad' }], [{ page: 1, name: ' ' }], [{ page: 1, name: 'A' }, { page: 1, name: 'B' }]]) {
    const { source } = load({}, () => ({ ...archive(), toc }));
    await rejectsCode(() => source.getChapters({ comicId: ID }), 'invalidData');
  }
  const { source } = load({}, url => url.pathname.endsWith('/metadata')
    ? { ...archive(), pagecount: 10, toc: [{ page: 6, name: 'stale' }] }
    : { pages: filePages(ID, 3) });
  await rejectsCode(() => source.getChapter({ comicId: ID, chapterId: 'p6' }), 'invalidData');
  for (const chapterId of ['p0', 'p01', 'p9007199254740992', ID + ':p1', null]) {
    await rejectsCode(() => source.getChapter({ comicId: ID, chapterId }), 'notFound');
  }
  for (const [comicId, chapterId] of [[ID, 'main'], [TANK, ID + ':main']]) {
    const stale = load({}, url => url.pathname.endsWith('/' + TANK)
      ? { id: TANK, archives: [ID] }
      : { ...archive(), toc: [{ page: 1, name: '新划分章节' }] });
    await rejectsCode(() => stale.source.getChapter({ comicId, chapterId }), 'notFound');
    assert.equal(stale.requests.some(r => r.url.includes('/files')), false, 'stale main must not download the whole file');
  }
});

test('empty Tanks have an empty directory; missing or mismatched members fail explicitly', async () => {
  const empty = load({}, () => ({ result: { id: TANK, archives: [], full_data: [] } }));
  assert.deepEqual(json((await empty.source.getChapters({ comicId: TANK })).items), []);
  for (const [tank, error] of [
    [{ id: TANK, archives: [ID], full_data: [null] }, 'notFound'],
    [{ id: TANK, archives: [ID], full_data: [archive(ID2)] }, 'invalidData'],
    [{ id: TANK, archives: [ID, ID], full_data: [archive()] }, 'invalidData'],
    [{ id: 'TANK_0000000000', archives: [], full_data: [] }, 'invalidData'],
  ]) {
    await rejectsCode(() => load({}, () => ({ result: tank })).source.getChapters({ comicId: TANK }), error);
  }
});

test('Tankoubon favorites accept real Tank IDs in category membership writes', async () => {
  const { source, requests } = load({}, (_, request) => request.method === 'GET' ? { search: '' } : { success: 1 });
  await source.addFavorite({ folderId: 'folder', comicIds: [TANK] });
  await source.removeFavorite({ folderId: 'folder', comicIds: [TANK] });
  assert.deepEqual(requests.filter(r => r.method !== 'GET').map(r => [r.method, new URL(r.url).pathname]), [
    ['PUT', '/library/api/categories/folder/' + TANK],
    ['DELETE', '/library/api/categories/folder/' + TANK],
  ]);
});
