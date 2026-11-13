const { validateSource } = require("./display-harness.cjs");
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

function setup({ authenticated = true, browserError = null, cookies, finalUrl = 'https://wnacg.com/', failSave = false, base = 'https://wnacg.com', mobileProfile = false, foldersAvailable = true, loginPage = false } = {}) {
  let source;
  let currentBase = base;
  const oldAccount = { base: 'https://old.example', userAgent: 'Old browser' };
  const state = new Map([['account', oldAccount], ['domains', ['https://old.example']]]);
  const jar = new Map([['https://old.example/', [{ name: 'old_session', value: 'old' }]]]);
  const requests = [];
  const windows = [];
  let clears = 0;
  runInNewContext(readFileSync(`${__dirname}/../sources/wnacg.js`, 'utf8'), {
    defineSource(value) { source = validateSource(value); },
    oho: {
      Error: class extends Error { constructor(code, message) { super(message); this.code = code; } },
      settings: { async get(key) { return key === 'domain0' ? currentBase : null; } },
      storage: {
        async get(key) { return state.get(key) ?? null; },
        async set(key, value) {
          if (failSave && key === 'account' && value.base === 'https://wnacg.com') throw new Error('Save failed');
          state.set(key, value);
        },
        async remove(key) { state.delete(key); },
      },
      cookies: {
        async get(url) { return jar.get(url) || []; },
        async set(url, value) { jar.set(url, JSON.parse(JSON.stringify(value))); },
        async clear() { clears++; jar.clear(); },
      },
      webview: { async open(options) {
        windows.push(options);
        if (browserError) throw browserError;
        return { url: finalUrl, userAgent: 'WebView browser', cookies: cookies ?? [
          { url: 'https://wnacg.com/', name: 'session', value: 'new', httpOnly: true },
        ] };
      } },
      http: { async request(request) {
        requests.push(request);
        const profile = request.url.endsWith('/users-index.html');
        return { status: 200, body: loginPage ? '<form id="login_form"></form>' :
          !authenticated ? '您沒有權限，需要登錄！' :
          profile ? (mobileProfile ? 'mobile-profile' : 'desktop-profile') :
          foldersAvailable ? 'folders' : 'no-folder-dialog' };
      } },
      html: { async select(html, selector) {
        if (html === 'desktop-profile' && selector === 'a[href]')
          return [{ attributes: { href: '/users-logout.html' } }];
        if (html === 'mobile-profile' && selector === 'a.icon.head[href="/users-index.html"]') return [{}];
        if (html !== 'folders') return [];
        if (selector === 'option') return [{ attributes: { value: '1' }, text: 'Favorites' }];
        if (selector === 'select') return [{}];
        return [];
      } },
    },
  });
  return { source, state, jar, requests, windows, oldAccount, clears: () => clears,
    setBase(value) { currentBase = value; },
    setAuthenticated(value) { authenticated = value; },
  };
}

test('WNACG login uses the official browser form and verifies imported credentials', async () => {
  const ctx = setup();
  const settings = await ctx.source.getSettings();
  assert.equal(settings.some(s => ['username', 'password'].includes(s.key)), false);
  assert.equal(settings.find(s => s.key === 'login').form, undefined);
  await ctx.source.onAction({ key: 'login' });
  assert.equal(ctx.windows[0].url, 'https://wnacg.com/users-login.html');
  assert.equal(ctx.windows[0].completionScript, undefined);
  assert.equal(ctx.requests.length, 1);
  assert.equal(ctx.requests[0].url, 'https://wnacg.com/users-index.html');
  assert.equal(ctx.requests[0].method, undefined);
  assert.match(ctx.requests[0].headers['User-Agent'], /Windows NT/);
  assert.equal(ctx.state.get('account').base, 'https://wnacg.com');
  assert.equal((await ctx.source.getSettings()).find(s => s.key === 'login').loggedIn, true);
  await ctx.source.getFavoriteFolders();
  assert.match(ctx.requests[1].headers['User-Agent'], /Windows NT/);
  await ctx.source.onAction({ key: 'logout' });
  assert.equal(ctx.state.has('account'), false);
  assert.equal(ctx.jar.size, 0);
});

for (const [base, finalUrl, target] of [
  ['https://wnacg.com', 'https://www.wnacg.com/', 'https://www.wnacg.com'],
  ['https://www.wnacg.com', 'https://wnacg.com/', 'https://wnacg.com'],
  ['http://wnacg.com', 'https://www.wnacg.com/', 'https://www.wnacg.com'],
  ['https://wnacg.com/', 'https://wnacg.com:443/', 'https://wnacg.com'],
  ['https://wnacg.com', 'https://wnacg.ru/', 'https://wnacg.ru'],
  ['https://wnacg.com', 'https://mirror.example/', 'https://mirror.example'],
  ['https://wnacg.com', 'http://wnacg.com/', 'http://wnacg.com'],
  ['https://wnacg.com', 'https://wnacg.com:8443/', 'https://wnacg.com:8443'],
]) {
  test(`WNACG verifies login at the actual landing origin from ${base} to ${finalUrl}`, async () => {
    const ctx = setup({ base, finalUrl, cookies: [
      { url: finalUrl, name: 'session', value: 'canonical' },
      { url: 'https://evil.example/', name: 'evil', value: 'x' },
      { url: base, name: 'session', value: 'stale' },
    ] });
    await ctx.source.onAction({ key: 'login' });
    assert.equal(ctx.requests[0].url, target + '/users-index.html');
    assert.equal(ctx.state.get('account').base, base);
    assert.equal(ctx.jar.get(target + '/')[0].value, 'canonical');
    assert.equal((await ctx.source.getSettings()).find(s => s.key === 'login').loggedIn, true);
    await ctx.source.getFavoriteFolders();
    assert.equal(ctx.requests[1].url, target + '/users-addfav-id-210814.html');
    assert.match(ctx.requests[1].headers['User-Agent'], /Windows NT/);
  });
}

for (const mobileProfile of [false, true]) {
  test(`WNACG saves a verified ${mobileProfile ? 'mobile' : 'desktop'} account without a favorites dialog`, async () => {
    const ctx = setup({ mobileProfile, foldersAvailable: false });
    await ctx.source.onAction({ key: 'login' });
    assert.equal(ctx.requests.length, 1);
    assert.equal(ctx.requests[0].url, 'https://wnacg.com/users-index.html');
    assert.match(ctx.requests[0].headers['User-Agent'], /Windows NT/);
    const settings = await ctx.source.getSettings();
    assert.equal(settings.find(s => s.role === 'login').loggedIn, true);
    assert.ok(settings.some(s => s.role === 'logout'));
  });
}

test('WNACG redirected login forms do not persist an unverified account', async () => {
  const ctx = setup({ loginPage: true });
  await assert.rejects(ctx.source.onAction({ key: 'login' }), { code: 'loginRequired' });
  assert.deepEqual(ctx.state.get('account'), ctx.oldAccount);
  assert.deepEqual(ctx.jar.get('https://old.example/'), [{ name: 'old_session', value: 'old' }]);
});

test('WNACG reuses login cookies on the selected mirror without hiding the account', async () => {
  const ctx = setup();
  await ctx.source.onAction({ key: 'login' });
  const account = ctx.state.get('account');
  ctx.jar.get('https://wnacg.com/')[0].domain = '.wnacg.com';
  ctx.setBase('https://wnacg.ru');
  assert.equal((await ctx.source.getSettings()).find(s => s.role === 'login').loggedIn, true);
  await ctx.source.getFavoriteFolders();
  assert.equal(ctx.requests.at(-1).url, 'https://wnacg.ru/users-addfav-id-210814.html');
  assert.equal(ctx.jar.get('https://wnacg.ru/')[0].value, 'new');
  assert.equal(ctx.jar.get('https://wnacg.ru/')[0].domain, undefined);
  assert.equal(ctx.state.get('account'), account);
  ctx.setBase('https://wnacg.com');
  await ctx.source.getFavoriteFolders();
  assert.equal(ctx.requests.at(-1).url, 'https://wnacg.com/users-addfav-id-210814.html');
});

test('WNACG reports a mirror rejection from the server without deleting the original account', async () => {
  const ctx = setup();
  await ctx.source.onAction({ key: 'login' });
  const account = ctx.state.get('account');
  ctx.setBase('https://wnacg.ru');
  ctx.setAuthenticated(false);
  await assert.rejects(ctx.source.getFavoriteFolders(), { code: 'loginRequired' });
  assert.equal(ctx.requests.at(-1).url, 'https://wnacg.ru/users-addfav-id-210814.html');
  assert.equal(ctx.state.get('account'), account);
  assert.equal(ctx.jar.get('https://wnacg.com/')[0].value, 'new');
  assert.equal((await ctx.source.getSettings()).find(s => s.role === 'login').loggedIn, true);
});

test('WNACG only imports cookies collected on the selected origin with compatible scope', async () => {
  const ctx = setup({ cookies: [
    { url: 'https://evil.example/', name: 'evil', value: 'x' },
    { url: 'https://wnacg.com.evil.example/', name: 'suffix', value: 'x' },
    { url: 'http://wnacg.com/', name: 'insecure', value: 'x' },
    { url: 'https://wnacg.com/', domain: '.evil.example', name: 'wrong_domain', value: 'x' },
    { url: 'https://wnacg.com/', domain: '.com', name: 'public_suffix', value: 'x' },
    { url: 'https://wnacg.com/', domain: '.wnacg.com', name: 'session', value: 'new', expires: '2030-01-01T00:00:00Z' },
  ] });
  await ctx.source.onAction({ key: 'login' });
  assert.deepEqual(ctx.jar.get('https://wnacg.com/'), [{
    name: 'session', value: 'new', path: '/', secure: true, httpOnly: true, expires: '2030-01-01T00:00:00Z',
  }]);
});

for (const options of [{ authenticated: false }, { failSave: true }]) {
  test(`WNACG failed login restores the old cookies and account: ${JSON.stringify(options)}`, async () => {
    const ctx = setup(options);
    await assert.rejects(ctx.source.onAction({ key: 'login' }));
    assert.deepEqual(ctx.state.get('account'), ctx.oldAccount);
    assert.deepEqual(ctx.jar.get('https://old.example/'), [{ name: 'old_session', value: 'old' }]);
    assert.equal((ctx.jar.get('https://wnacg.com/') || []).length, 0);
    assert.equal(ctx.clears(), 2);
  });
}

for (const options of [
  { cookies: [] },
  { finalUrl: 'https://evil.example/' },
  { finalUrl: 'https://wnacg.com.evil.example/' },
  { finalUrl: 'http://wnacg.com/' },
  { finalUrl: 'https://wnacg.com:8443/' },
  { browserError: Object.assign(new Error('Cancelled'), { code: 'cancelled' }) },
]) {
  test(`WNACG unfinished browser login leaves the session untouched: ${JSON.stringify(options)}`, async () => {
    const ctx = setup(options);
    await assert.rejects(ctx.source.onAction({ key: 'login' }));
    assert.equal(ctx.clears(), 0);
    assert.equal(ctx.requests.length, 0);
    assert.deepEqual(ctx.state.get('account'), ctx.oldAccount);
  });
}
