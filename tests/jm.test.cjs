const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const code = fs.readFileSync(path.join(__dirname, '../sources/jm.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const album = (extra = {}) => ({ id: '500000', name: 'Test', author: ['Author'], tags: ['Tag'], works: ['Work'], actors: ['Actor'], description: 'Description', related_list: [], series: [], addtime: '1700000000', total_views: '100', likes: '7', is_favorite: false, ...extra });

function load(handler = () => ({}), options = {}) {
  let source;
  let initializing = true;
  const requests = [];
  const values = { refreshDomainsOnStart: false, ...options.values };
  const storage = options.storage || new Map();
  const secrets = new Map();
  const imageCalls = [];
  const guard = () => assert.equal(initializing, false, 'No top-level host I/O');
  class HostError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const wrap = bytes => new Uint8Array(bytes);
  const bytes = value => Buffer.from(value);
  const context = vm.createContext({
    Uint8Array, defineSource(value) { assert.equal(source, undefined); source = value; },
    oho: {
      Error: HostError,
      settings: { async get(key) { guard(); return Object.hasOwn(values, key) ? values[key] : source.settings.find(s => s.key === key)?.default ?? null; } },
      storage: {
        async get(key) { guard(); return storage.get(key) ?? null; },
        async set(key, value) { guard(); storage.set(key, plain(value)); },
        async remove(key) { guard(); storage.delete(key); },
      },
      secrets: { async get(k) { guard(); return secrets.get(k) ?? null; }, async set(k, v) { guard(); secrets.set(k, v); }, async remove(k) { guard(); secrets.delete(k); } },
      cookies: { async clear() { guard(); } },
      crypto: {
        async encode(text, encoding = 'utf8') { guard(); return wrap(Buffer.from(text, encoding)); },
        async decode(value, encoding = 'utf8') { guard(); return bytes(value).toString(encoding); },
        async md5(value) { guard(); return wrap(crypto.createHash('md5').update(bytes(value)).digest()); },
        async aesEcbDecrypt({ bytes: value, key, padding = 'pkcs7' }) { guard(); const decipher = crypto.createDecipheriv('aes-' + key.length * 8 + '-ecb', bytes(key), null); decipher.setAutoPadding(padding === 'pkcs7'); return wrap(Buffer.concat([decipher.update(bytes(value)), decipher.final()])); },
      },
      html: { async select(html, selector) { guard(); assert.equal(selector, 'body'); return [{ text: html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&') }]; } },
      image: {
        async info(value) { guard(); imageCalls.push(['info', value]); return options.imageInfo || { width: 3, height: 23 }; },
        async compose(args) { guard(); imageCalls.push(['compose', plain(args)]); return wrap([137, 80, 78, 71]); },
      },
      http: { async request(request) {
        guard(); const url = new URL(request.url); requests.push(plain(request));
        if (url.pathname === '/setting') return encrypted({ img_host: 'https://images.test' }, request);
        const result = await handler(url, request);
        if (result && Object.hasOwn(result, 'statusCode')) return { status: result.statusCode, body: result.body || {} };
        if (url.href.includes('newsvr-2025.txt')) return { status: 200, body: encrypt(result, 'diosfjckwpqpdfjkvnqQjsik') };
        return encrypted(result, request);
      } },
    },
  });
  vm.runInContext(code, context, { timeout: 2000 });
  initializing = false;
  function encrypt(value, secret) {
    const key = crypto.createHash('md5').update(secret).digest('hex');
    const cipher = crypto.createCipheriv('aes-256-ecb', Buffer.from(key), null);
    return Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString('base64');
  }
  function encrypted(value, request) {
    const time = request.headers.tokenparam.split(',')[0];
    assert.equal(request.headers.token, crypto.createHash('md5').update(time + '18comicAPPContent').digest('hex'));
    return { status: 200, body: { data: encrypt(value, time + '185Hcomic3PAPP7R') } };
  }
  return { source, requests, values, storage, imageCalls, context };
}
const logged = () => new Map([['uid', '100']]);
const rejectsCode = (operation, code) => assert.rejects(operation, error => error.code === code);

test('manifest, isolated registration, no top-level I/O', () => {
  const manifest = JSON.parse(code.match(/\/\* @oho-source\s*([\s\S]*?)\*\//)[1]);
  assert.equal(manifest.id, 'jm');
  assert.equal(manifest.apiVersion, 1);
  const { source } = load();
  for (const hook of ['getComic', 'getChapters', 'getChapter', 'resolveImage', 'getHome', 'getListFilters', 'getComments', 'getFavoriteStates', 'setFavorite']) assert.equal(typeof source[hook], 'function');
  assert.equal(source.favorites.membership, 'single');
  assert.equal(source.settings.find(s => s.key === 'password').secret, true);
  assert.equal(source.likeComic, undefined);
  assert.equal(source.sendComment, undefined);
});

test('current-source direct input is strict and independent of network', async () => {
  const { source, requests } = load();
  for (const input of ['123', 'jm123', 'JM123', ' jm123 ']) assert.deepEqual(plain(await source.resolveInput({ input })), { comicId: '123' });
  for (const input of ['title', '123x', 'https://example.org/album/123', '']) assert.equal(await source.resolveInput({ input }), null);
  assert.equal(requests.length, 0);
});

test('encrypted API authentication, detail metadata and all tag groups', async () => {
  const { source, requests } = load(() => album({ related_list: [{ id: '42', name: 'Related' }] }));
  const result = await source.getComic({ comicId: 'jm500000' });
  assert.equal(result.id, '500000'); assert.equal(result.title, 'Test');
  assert.deepEqual(plain(result.tags.map(t => t.group)), ['作者', '标签', '作品', '角色', '更新', '浏览', '点赞']);
  assert.deepEqual(plain(result.tags.filter(t => t.kind === 'metadata')), [
    { kind: 'metadata', group: '更新', name: '2023-11-14' },
    { kind: 'metadata', group: '浏览', name: '100' },
    { kind: 'metadata', group: '点赞', name: '7' },
  ]);
  assert.equal(result.related[0].id, '42');
  assert.match(result.coverUrl, /\/media\/albums\/500000_3x4.jpg$/);
  assert.equal(requests.some(r => new URL(r.url).pathname === '/setting'), false);
  assert.equal((await source.resolveCover({ url: result.coverUrl })).url, 'https://images.test/media/albums/500000_3x4.jpg');
  assert.match(requests.find(r => r.url.includes('/album')).headers.tokenparam, /^\d+,2\.0\.16$/);
});

test('search and category independently address pages and encode input', async () => {
  const { source, requests } = load(() => ({ content: [{ id: '42', name: 'Title' }], total: '161' }));
  const result = await source.search({ query: ' A & B ', page: 3, filters: { sort: 'mv_w' } });
  assert.equal(result.totalPages, 3);
  const url = new URL(requests.find(r => r.url.includes('/search')).url);
  assert.equal(url.searchParams.get('search_query'), 'A & B'); assert.equal(url.searchParams.get('page'), '3'); assert.equal(url.searchParams.get('o'), 'mv_w');
  await source.getList({ target: { kind: 'category', id: '禁漫漢化組' }, page: 9, filters: { sort: 'mp' } });
  const category = new URL(requests.find(r => r.url.includes('/categories/filter')).url);
  assert.equal(category.searchParams.get('page'), '9'); assert.equal(category.searchParams.get('c'), '禁漫漢化組');
});

test('dynamic home sections omit unsupported content and retain more target', async () => {
  const { source } = load(() => [
    { id: '1', slug: 'doujin', type: 'category_id', title: 'Category', content: [{ id: '42', name: 'Title' }] },
    { id: '2', type: 'novels', title: 'Unsupported', content: [] },
  ]);
  const result = await source.getHome({ target: { kind: 'home' } });
  assert.equal(result.sections.length, 1); assert.equal(result.sections[0].comics[0].id, '42');
  assert.deepEqual(plain(result.sections[0].more), { kind: 'category', id: 'doujin', title: 'Category' });
});

test('weekly dynamic period/type options and single-page direct result', async () => {
  const { source, requests } = load(url => url.pathname === '/week' ? { categories: [{ id: 7, time: 'Week seven' }] } : { list: [{ id: 42, name: 'Title' }] });
  const filters = await source.getListFilters({ target: { kind: 'weekly' } });
  assert.equal(filters[0].default, '7'); assert.equal(filters[1].default, 'manga');
  const result = await source.getList({ target: { kind: 'weekly' }, page: 1, filters: { period: '7', type: 'manga' } });
  assert.equal(result.totalPages, 1);
  const url = new URL(requests.find(r => r.url.includes('/week/filter')).url);
  assert.equal(url.searchParams.get('id'), '7'); assert.equal(url.searchParams.get('page'), '0');
  const count = requests.length;
  assert.equal((await source.getList({ target: { kind: 'weekly' }, page: 2, filters: { period: '7', type: 'manga' } })).items.length, 0);
  assert.equal(requests.length, count);
});

test('chapters sorted, fallback titles and unsegmented albums', async () => {
  const { source } = load(() => album({ series: [{ id: 2, name: 'Second', sort: 2 }, { id: 1, name: ' ', sort: 1 }] }));
  assert.deepEqual(plain((await source.getChapters({ comicId: '500000', cursor: null })).items), [{ id: '1', title: '第1话', order: 1 }, { id: '2', title: 'Second', order: 2 }]);
  assert.equal((await load(() => album()).source.getChapters({ comicId: '500000', cursor: null })).items[0].id, '500000');
});

test('image transform thresholds, generic extension stripping, GIF bypass and headers', async () => {
  const { source } = load();
  const page = { filename: '00001.webp' };
  for (const id of ['220979', '220980', '268849', '268850', '421926', '421927']) {
    const request = await source.resolveImage({ comicId: '500000', chapterId: id, page });
    assert.equal(request.headers.Referer, 'https://localhost/');
    if (+id < 220980) assert.equal(request.transform, undefined);
    else if (+id < 268850) assert.equal(request.transform.strips, 10);
    else { const hash = crypto.createHash('md5').update(id + '00001').digest('hex'); assert.equal(request.transform.strips, hash.charCodeAt(31) % (+id > 421926 ? 8 : 10) * 2 + 2); }
  }
  assert.equal((await source.resolveImage({ comicId: '500000', chapterId: '500000', page: { filename: '00001.GIF' } })).transform, undefined);
});

test('nondivisible strip mapping covers every source/destination row once', async () => {
  const { source, imageCalls } = load();
  const result = await source.transformImage({ bytes: new Uint8Array([1]), context: { strips: 10 } });
  assert.ok(result instanceof Uint8Array);
  const compose = imageCalls.find(c => c[0] === 'compose')[1];
  assert.equal(compose.format, 'jpeg'); assert.equal(compose.quality, 95); assert.equal(compose.pieces[0].sy, 18); assert.equal(compose.pieces[0].height, 5);
  const src = [], dst = [];
  for (const p of compose.pieces) for (let n = 0; n < p.height; n++) { src.push(p.sy + n); dst.push(p.dy + n); }
  assert.deepEqual(src.sort((a, b) => a - b), Array.from({ length: 23 }, (_, i) => i));
  assert.deepEqual(dst, Array.from({ length: 23 }, (_, i) => i));
});

test('read-only comment HTML becomes text with correct exact page count', async () => {
  const { source } = load(() => ({ list: [{ CID: 'c1', username: 'Reader', content: '<p>A &amp; B</p>', photo: 'avatar.jpg', addtime: '1700000000' }], total: '6' }));
  const result = await source.getComments({ comicId: '500000', page: 1 });
  assert.equal(result.totalPages, 1); assert.equal(result.items[0].content, 'A & B');
  assert.equal(result.items[0].author, 'Reader'); assert.match(result.items[0].avatarUrl, /avatar\.jpg$/);
});

test('favorite state lookup reads selected albums, never enumerates folder pages', async () => {
  const { source, requests } = load(url => album({ is_favorite: url.searchParams.get('id') === '1' ? '1' : '0' }), { storage: logged() });
  assert.deepEqual(plain(await source.getFavoriteStates({ comicIds: ['1', '2'] })), [{ comicId: '1', isFavorited: true, folderIds: null }, { comicId: '2', isFavorited: false, folderIds: [] }]);
  assert.equal(requests.length, 2); assert.ok(requests.every(r => new URL(r.url).pathname === '/album'));
});

test('adding an existing favorite only moves, never toggles', async () => {
  const { source, requests } = load(url => url.pathname === '/album' ? album({ is_favorite: true }) : { status: 'ok' }, { storage: logged() });
  await source.setFavorite({ comicId: '500000', folderId: '7' });
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/album', '/favorite_folder']);
  assert.equal(requests[1].body, 'type=move&folder_id=7&aid=500000');
});

test('new favorite toggles once then moves; already removed is a no-op', async () => {
  const { source, requests } = load(url => url.pathname === '/album' ? album({ is_favorite: false }) : { status: 'ok', type: 'add' }, { storage: logged() });
  await source.setFavorite({ comicId: '500000', folderId: '7' });
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/album', '/favorite', '/favorite_folder']);
  const before = requests.length;
  await source.setFavorite({ comicId: '500000', folderId: null });
  assert.equal(requests.length, before + 1);
});

test('unknown membership refuses mutation', async () => {
  const { source, requests } = load(() => album({ is_favorite: undefined }), { storage: logged() });
  await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '7' }), 'stateUnknown');
  assert.equal(requests.length, 1);
});

test('lost toggle response reconciles by album without replay', async () => {
  let favorite = false;
  const { source, requests } = load(url => {
    if (url.pathname === '/album') return album({ is_favorite: favorite });
    if (url.pathname === '/favorite') { favorite = true; throw new Error('network timeout after commit'); }
    return { status: 'ok' };
  }, { storage: logged() });
  await source.setFavorite({ comicId: '500000', folderId: '7' });
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/album', '/favorite', '/album', '/favorite_folder']);
});

test('uncertain move is persisted across runtime restart and never replayed', async () => {
  const storage = logged();
  const { source, requests } = load(url => {
    if (url.pathname === '/album') return album({ is_favorite: true });
    throw new Error('move response lost');
  }, { storage });
  await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '7' }), 'outcomeUnknown');
  assert.equal(requests.length, 2);
  const next = load(() => { throw new Error('must not request'); }, { storage });
  await rejectsCode(() => next.source.setFavorite({ comicId: '500000', folderId: '7' }), 'outcomeUnknown');
  assert.equal(next.requests.length, 0);
});

test('single comic operations serialize inside the source', async () => {
  let favorite = false;
  const { source, requests } = load(async url => {
    await new Promise(resolve => setTimeout(resolve, 1));
    if (url.pathname === '/album') return album({ is_favorite: favorite });
    if (url.pathname === '/favorite') { favorite = !favorite; return { status: 'ok', type: favorite ? 'add' : 'remove' }; }
    return { status: 'ok' };
  }, { storage: logged() });
  await Promise.all([source.setFavorite({ comicId: '500000', folderId: '7' }), source.setFavorite({ comicId: '500000', folderId: null })]);
  assert.equal(favorite, false);
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/album', '/favorite', '/favorite_folder', '/album', '/favorite']);
});

test('all-favorites view only permits global removal and folder names are safely encoded', async () => {
  let created = false;
  const { source, requests } = load((url, request) => {
    if (url.pathname === '/favorite') return { folder_list: created ? [{ FID: '7', name: 'A & B' }] : [], list: [], total: '0' };
    created = true; return { status: 'ok' };
  }, { storage: logged() });
  const folders = await source.getFavoriteFolders({}); assert.deepEqual(plain(folders[0].capabilities), ['remove']);
  assert.deepEqual(plain(await source.createFavoriteFolder({ name: 'A & B' })), { id: '7' });
  assert.ok(requests.some(r => r.body === 'type=add&folder_name=A%20%26%20B'));
  await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '0' }), 'invalidData');
  await rejectsCode(() => source.deleteFavoriteFolder({ folderId: '0' }), 'invalidData');
});

test('manual and use-triggered daily check-in are guarded and persist success date', async () => {
  const storage = logged();
  const { source, values, requests } = load(url => {
    if (url.pathname === '/daily') return { daily_id: 3 };
    if (url.pathname === '/daily_chk') return { status: 'ok', msg: '签到成功' };
    return album();
  }, { storage });
  assert.equal((await source.onAction({ key: 'dailyCheckIn' })).message, '签到成功');
  assert.ok(storage.get('lastCheckInDate:100'));
  values.dailyCheckInTask = true;
  await source.getComic({ comicId: '500000' });
  assert.equal(requests.filter(r => new URL(r.url).pathname === '/daily_chk').length, 1);
});

test('daily failures do not claim success or fail an otherwise successful read', async () => {
  const storage = logged();
  const { source } = load(url => {
    if (url.pathname === '/daily') return { daily_id: 3 };
    if (url.pathname === '/daily_chk') return { status: 'fail', msg: 'Unavailable' };
    return album();
  }, { storage, values: { dailyCheckInTask: true } });
  assert.equal((await source.getComic({ comicId: '500000' })).title, 'Test');
  assert.equal(storage.has('lastCheckInDate:100'), false);
  assert.equal(storage.get('checkInMessage:100'), '签到失败，请手动重试');
});

test('login rejection preserves the server message instead of claiming an expired session', async () => {
  for (const body of [{ errorMsg: '用户名或密码错误' }, { errorMsg: '請先登入會員' }, { msg: '登录请求被拒绝' }, {}]) {
    const h = load(() => ({ statusCode: 401, body }), { storage: logged() });
    await assert.rejects(
      () => h.source.onAction({ key: 'login', values: { username: 'fixture', password: 'fixture' } }),
      error => error.code === 'requestFailed' && error.message === (body.errorMsg || body.msg || 'JM 登录失败：HTTP 401'),
    );
    assert.equal(h.requests.length, 1, 'login is never retried');
    assert.equal(h.storage.has('uid'), false);
  }
});

test('HTTP errors remain actionable when the server returns HTML instead of JSON', async () => {
  const h = load(() => ({ statusCode: 404, body: '<html>Not found</html>' }));
  await assert.rejects(() => h.source.getHome(), error => error.code === 'requestFailed' && error.message === 'JM 请求失败：HTTP 404');
});

test('only an explicit membership rejection of a saved session means login expired', async () => {
  const expired = load(() => ({ statusCode: 401, body: { errorMsg: '請先登入會員' } }), { storage: logged() });
  await assert.rejects(() => expired.source.getFavoriteFolders(), error => error.code === 'loginRequired' && error.message.includes('登录已失效'));
  const denied = load(() => ({ statusCode: 401, body: { errorMsg: '请求验证失败' } }), { storage: logged() });
  await assert.rejects(() => denied.source.getFavoriteFolders(), error => error.code === 'requestFailed' && error.message === '请求验证失败');
  const anonymous = load(() => ({ statusCode: 401, body: { errorMsg: '請先登入會員' } }));
  await assert.rejects(() => anonymous.source.getHome(), error => error.code === 'loginRequired' && !error.message.includes('已失效'));
});

test('home does not wait for optional image discovery; covers resolve the selected stream on demand', async () => {
  const h = load(url => url.pathname === '/promote' ? [] : {});
  const request = h.context.oho.http.request;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  h.context.oho.http.request = async value => {
    if (new URL(value.url).pathname === '/setting') await gate;
    return request(value);
  };
  const pending = h.source.getHome();
  await new Promise(setImmediate);
  try {
    assert.ok(h.requests.some(r => new URL(r.url).pathname === '/promote'), 'slow optional image discovery must not block home');
    assert.equal(h.requests.filter(r => new URL(r.url).pathname === '/setting').length, 0);
  } finally {
    release();
    await pending;
  }
  const cover = await h.source.resolveCover({ url: 'https://old-image.test/media/albums/42_3x4.jpg' });
  assert.equal(cover.url, 'https://images.test/media/albums/42_3x4.jpg');
  const avatar = await h.source.resolveCover({ url: 'https://old-image.test/media/users/avatar.jpg' });
  assert.equal(avatar.url, 'https://images.test/media/users/avatar.jpg');
  assert.equal(h.requests.filter(r => new URL(r.url).pathname === '/setting').length, 1);
});

test('login validates uid; expired reads relogin and retry only once', async () => {
  const { source, requests } = load(url => url.pathname === '/login' ? { uid: 100 } : { statusCode: 401, body: { errorMsg: '請先登入會員' } });
  assert.equal((await source.onAction({ key: 'login', values: { username: 'A&B', password: 'secret' } })).message, '登录成功');
  assert.ok(requests[0].body.includes('username=A%26B'));
  await rejectsCode(() => source.getFavoriteStates({ comicIds: ['42'] }), 'loginRequired');
  assert.equal(requests.length, 4);
});

test('encrypted domain discovery applies once and falls back without blocking', async () => {
  const { source, requests } = load(url => url.href.includes('newsvr-2025.txt') ? { Server: ['api1.test', 'api2.test'] } : album(), { values: { refreshDomainsOnStart: true, apiDomain: '2' } });
  await source.getComic({ comicId: '500000' });
  assert.equal(requests.filter(r => r.url.includes('newsvr-2025.txt')).length, 1);
  assert.equal(new URL(requests.find(r => r.url.includes('/album')).url).hostname, 'api2.test');
  const before = requests.length;
  await source.onAction({ key: 'refreshDomains' });
  assert.equal(requests.length, before + 1, 'manual refresh must not recursively discover twice');
  const fallback = load(url => { if (url.href.includes('newsvr-2025.txt')) throw new Error('unavailable'); return album(); }, { values: { refreshDomainsOnStart: true } });
  await fallback.source.getComic({ comicId: '500000' });
  assert.equal(new URL(fallback.requests.find(r => r.url.includes('/album')).url).hostname, 'www.cdntwice.org');
});

test('comment date text is preserved without inventing a timezone', async () => {
  const { source } = load(() => ({ list: [{ CID: '1', username: 'Reader', content: '<p>Text</p>', addtime: '2026-10-31 12:00:00' }], total: 1 }));
  const item = (await source.getComments({ comicId: '500000', page: 1 })).items[0];
  assert.equal(item.createdAt, undefined); assert.equal(item.timeText, '2026-10-31 12:00:00');
});

test('automatic check-in failures are attempted once per day, manual retry is allowed', async () => {
  const { source, requests } = load(url => {
    if (url.pathname === '/daily') return { daily_id: 3 };
    if (url.pathname === '/daily_chk') return { status: 'fail', msg: 'Unavailable' };
    return album();
  }, { storage: logged(), values: { dailyCheckInTask: true } });
  await source.getComic({ comicId: '500000' }); await source.getComic({ comicId: '500000' });
  assert.equal(requests.filter(r => new URL(r.url).pathname === '/daily_chk').length, 1);
  await rejectsCode(() => source.onAction({ key: 'dailyCheckIn' }), 'requestFailed');
  assert.equal(requests.filter(r => new URL(r.url).pathname === '/daily_chk').length, 2);
});

test('explicit cancellation can resolve uncertain move without replaying the move', async () => {
  const storage = logged();
  storage.set('uncertainFavorite:100:500000', { stage: 'move', folderId: '7' });
  const { source, requests } = load(url => url.pathname === '/album' ? album({ is_favorite: true }) : { status: 'ok', type: 'remove' }, { storage });
  await source.setFavorite({ comicId: '500000', folderId: null });
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/album', '/favorite']);
  assert.equal(storage.has('uncertainFavorite:100:500000'), false);
});

test('invalid page numbers fail before any network request', async () => {
  for (const page of [0, -1, null, '2', 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const { source, requests } = load();
    await rejectsCode(() => source.search({ query: '', page }), 'invalidData');
    assert.equal(requests.length, 0);
  }
});

test('empty or malformed move acknowledgements persist the lock; explicit rejection is retryable', async () => {
  for (const response of [{}, { msg: 'some text' }, { status: 'unexpected' }, []]) {
    const storage = logged();
    const { source, requests } = load(url => url.pathname === '/album' ? album({ is_favorite: true }) : response, { storage });
    await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '7' }), 'outcomeUnknown');
    assert.equal(storage.get('uncertainFavorite:100:500000').stage, 'move');
    await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '8' }), 'outcomeUnknown');
    assert.equal(requests.length, 2);
  }
  const storage = logged();
  let reject = true;
  const { source } = load(url => url.pathname === '/album' ? album({ is_favorite: true }) : reject ? { status: 'fail', msg: 'Rejected' } : { status: 'ok' }, { storage });
  await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '7' }), 'requestFailed');
  assert.equal(storage.has('uncertainFavorite:100:500000'), false);
  reject = false;
  await source.setFavorite({ comicId: '500000', folderId: '7' });
});

test('toggle rejection never reconciles into success or retries a toggle', async () => {
  const { source, requests, storage } = load(url => url.pathname === '/album' ? album({ is_favorite: false }) : { status: 'fail', msg: 'Rejected' }, { storage: logged() });
  await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '7' }), 'requestFailed');
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/album', '/favorite']);
  assert.equal(storage.has('uncertainFavorite:100:500000'), false);
});

test('empty toggle response requires a state read and cannot reach move on unconfirmed membership', async () => {
  const { source, requests } = load(url => url.pathname === '/album' ? album({ is_favorite: false }) : {}, { storage: logged() });
  await rejectsCode(() => source.setFavorite({ comicId: '500000', folderId: '7' }), 'outcomeUnknown');
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/album', '/favorite', '/album']);
});

test('failed cancellation preserves an unresolved move lock across restart', async () => {
  for (const response of [{ status: 'fail' }, {}]) {
    const storage = logged();
    storage.set('uncertainFavorite:100:500000', { stage: 'move', folderId: '7' });
    const { source } = load(url => url.pathname === '/album' ? album({ is_favorite: true }) : response, { storage });
    await assert.rejects(() => source.setFavorite({ comicId: '500000', folderId: null }));
    assert.equal(storage.get('uncertainFavorite:100:500000').stage, 'move');
    const next = load(() => { throw new Error('must not request'); }, { storage });
    await rejectsCode(() => next.source.setFavorite({ comicId: '500000', folderId: '8' }), 'outcomeUnknown');
    assert.equal(next.requests.length, 0);
  }
});

test('batch membership is at most four concurrent requests and drains after failure', async () => {
  let active = 0, peak = 0, finished = 0;
  const { source, requests } = load(async url => {
    active++; peak = Math.max(peak, active);
    try {
      await new Promise(resolve => setTimeout(resolve, url.searchParams.get('id') === '1' ? 1 : 10));
      if (url.searchParams.get('id') === '1') throw new Error('read failed');
      return album();
    } finally { active--; finished++; }
  }, { storage: logged() });
  await assert.rejects(() => source.getFavoriteStates({ comicIds: Array.from({ length: 200 }, (_, i) => String(i + 1)) }));
  assert.equal(peak, 4); assert.equal(active, 0); assert.equal(finished, 4); assert.equal(requests.length, 4);
  await rejectsCode(() => source.getFavoriteStates({ comicIds: Array.from({ length: 201 }, (_, i) => String(i)) }), 'invalidData');
});

test('display counts retain website text instead of silently losing formatted numbers', async () => {
  const { source } = load(() => album({ total_views: '1.2万', likes: '1,234' }));
  const result = await source.getComic({ comicId: '500000' });
  assert.equal(result.tags.find(t => t.group === '浏览').name, '1.2万');
  assert.equal(result.tags.find(t => t.group === '点赞').name, '1,234');
  assert.ok(result.tags.filter(t => t.kind === 'metadata').every(t => t.searchQuery === undefined));
});

test('daily message-only API rejects unknown failures and accepts documented success shapes', async () => {
  for (const msg of ['Jcoin:10 EXP:10', '今天已經簽到過了', '今天已经签到过了']) {
    const { source, storage } = load(url => url.pathname === '/daily' ? { daily_id: 3 } : { msg }, { storage: logged() });
    await source.onAction({ key: 'dailyCheckIn' });
    assert.ok(storage.get('lastCheckInDate:100'));
  }
  const { source, storage } = load(url => url.pathname === '/daily' ? { daily_id: 3 } : { msg: 'Service unavailable' }, { storage: logged() });
  await rejectsCode(() => source.onAction({ key: 'dailyCheckIn' }), 'requestFailed');
  assert.equal(storage.has('lastCheckInDate:100'), false);
});

test('daily attempts and messages stay account-scoped across credential edits and logout', async () => {
  const storage = logged();
  const { source, requests } = load(url => url.pathname === '/daily' ? { daily_id: 3 } : url.pathname === '/daily_chk' ? { msg: 'Jcoin:10 EXP:10' } : album(), { storage, values: { dailyCheckInTask: true } });
  await source.getComic({ comicId: '500000' });
  await source.onSettingChanged({ key: 'password' });
  assert.equal(storage.has('uid'), false);
  storage.set('uid', '999');
  const settings = await source.getSettings();
  assert.equal(settings.find(s => s.role === 'login').loggedIn, true);
  assert.equal(storage.has('checkInMessage:999'), false);
  assert.equal(storage.has('lastCheckInDate:999'), false);
  await source.getComic({ comicId: '500000' });
  assert.ok(storage.get('lastCheckInDate:999'));
  await source.onAction({ key: 'logout' });
  storage.set('uid', '100');
  await source.getComic({ comicId: '500000' });
  assert.equal(requests.filter(r => new URL(r.url).pathname === '/daily_chk').length, 2);
  assert.ok(requests.every(r => r.timeoutMs <= 8000));
  assert.ok(requests.filter(r => new URL(r.url).pathname.startsWith('/daily')).slice(0, 2).every(r => r.timeoutMs === 2000));
});
