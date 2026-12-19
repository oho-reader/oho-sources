const { validateSource } = require("./display-harness.cjs");
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const config = {
  brandName: '紳士漫畫',
  releasePageUrl: 'https://wnacglink.com',
  releaseBackupUrl: 'https://wnacglink.net',
  recoveryEmail: 'wnacg.link@gmail.com',
  telegramUrl: 'https://t.me/+ZZL7LlK0nc45ZjVl',
  sites: [
    { name: '最新線路一', url: 'https://www.wnacghub.shop', probePath: '/favicon.ico', note: '本週新增 · 推薦' },
    { name: '最新線路二', url: 'https://www.wnadult.shop', probePath: '/favicon.ico', note: '本週新增 · 推薦' },
    { name: '備用線路三', url: 'http://www.westnote.shop/', probePath: '/favicon.ico', note: '上週保留 · 備用' },
    { name: '備用線路四', url: 'https://www.wnacgfan.shop', probePath: '/favicon.ico', note: '上週保留 · 備用' },
  ],
  androidApp: {
    version: '1.2.5',
    apkUrl: 'https://edge.kestrelsync.com/android/1.2.0/125/wnacg.apk',
  },
};

// Relevant HTML from the live wnacglink.com publishing page.
function renderPage(initialConfig = config) {
  const injected = initialConfig
    ? `<script>window.__INITIAL_CONFIG__=${JSON.stringify(initialConfig)};</script>\n`
    : '';
  return `<!doctype html>
<html lang="zh-Hant">
<body>
  <div id="siteList" class="site-list"></div>
  <div id="releaseUrlVal">https://wnacglink.com</div>
  <div id="releaseBackupVal">https://wnacglink.net</div>
  ${injected}<script>
    (function () {
      var DEFAULT_CONFIG = {
        sites: [{ name: '舊線路', url: 'https://www.stale.example' }]
      };
      function loadRemoteConfigIfPresent() {
        if (window.__INITIAL_CONFIG__ && typeof window.__INITIAL_CONFIG__ === 'object') {
          return Promise.resolve(window.__INITIAL_CONFIG__);
        }
        return fetch('./config.json?_t=' + Math.floor(Date.now() / 60000));
      }
    })();
  </script>
</body>
</html>`;
}

const page = renderPage();

// Legacy publishing page markup kept for fallback compatibility.
const legacyPage = `<div class="content-top">
  <h2>請 Ctrl+D 收藏本頁到收藏夾</h2>
  <ul>
    <li>發送郵件到 <a href="/cdn-cgi/l/email-protection">[email protected]</a> 獲取最新地址</li>
    <li>發佈頁地址:
      <a href="https://wnacg01.link/" class="check-speed">wnacg01.link</a>｜
      <a href="https://wnacg02.link/" class="check-speed">wnacg02.link</a>
    </li>
    <li>紳士漫畫最新地址 <a href="https://www.wnacg.buzz/"><i>www.wnacg.buzz</i></a></li>
    <li>紳士漫畫最新地址 <a href="https://www.wnacg.site/"><i>www.wnacg.site</i></a></li>
    <li><span>近期部分國產瀏覽器屏蔽網址，電腦請安裝
      <a href="https://www.google.cn/chrome/">chrome瀏覽器</a></span></li>
  </ul>
</div>`;

function setup({ saved = [], configured = 'https://wnacglink.com/', responses = {}, savedPublishers = [] } = {}) {
  let source;
  const requests = [];
  const state = new Map([['domains', saved], ['publishPages', savedPublishers]]);
  runInNewContext(readFileSync(`${__dirname}/../sources/wnacg.js`, 'utf8'), {
    defineSource(value) { source = validateSource(value); },
    oho: {
      Error: class extends Error { constructor(code, message) { super(message); this.code = code; } },
      settings: { async get(key) { return key === 'publishPage' ? configured : null; } },
      storage: {
        async get(key) { return state.get(key) ?? null; },
        async set(key, value) { state.set(key, JSON.parse(JSON.stringify(value))); },
      },
      http: { async request({ url }) {
        requests.push(url);
        const response = responses[url];
        if (response instanceof Error) throw response;
        return response || { status: 200, body: page, url };
      } },
      html: { async select(html, selector) {
        if (selector === '.content-top > ul > li') {
          const section = /<div class="content-top">([\s\S]*?)<\/div>/.exec(html)?.[1] || '';
          return Array.from(section.matchAll(/<li>([\s\S]*?)<\/li>/g), ([, body]) => ({
            text: body.replace(/<[^>]+>/g, ''), html: body,
          }));
        }
        if (selector === 'a[href]') return Array.from(html.matchAll(/<a href="([^"]+)"/g), ([, href]) => ({ attributes: { href } }));
        return [];
      } },
    },
  });
  return { source, state, requests };
}

async function options(source) {
  return Array.from((await source.getSettings()).find(s => s.key === 'domainSelection').options, o => o.value);
}

test('WNACG defaults publishPage to https://wnacglink.com/', async () => {
  const ctx = setup();
  const settings = await ctx.source.getSettings();
  assert.equal(settings.find(s => s.key === 'publishPage').default, 'https://wnacglink.com/');
});

test('WNACG extracts mirrors and backup publish pages from __INITIAL_CONFIG__', async () => {
  const ctx = setup({ saved: ['https://wnacg01.link'] });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.state.get('domains'), [
    'https://www.wnacghub.shop',
    'https://www.wnadult.shop',
    'https://www.westnote.shop',
    'https://www.wnacgfan.shop',
  ]);
  assert.deepEqual(await options(ctx.source), [
    '0',
    'https://www.wnacghub.shop',
    'https://www.wnadult.shop',
    'https://www.westnote.shop',
    'https://www.wnacgfan.shop',
  ]);
  assert.deepEqual(ctx.state.get('publishPages'), ['https://wnacglink.com/', 'https://wnacglink.net/']);
});

test('WNACG falls back to sibling config.json when __INITIAL_CONFIG__ is omitted', async () => {
  const configured = 'https://static-publisher.example/nav/index.html';
  const configUrl = 'https://static-publisher.example/nav/config.json';
  const ctx = setup({
    configured,
    responses: {
      [configured]: { status: 200, body: renderPage(null), url: configured },
      [configUrl]: { status: 200, body: JSON.stringify(config), url: configUrl },
    },
  });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.requests, [configured, configUrl]);
  assert.deepEqual(ctx.state.get('domains'), [
    'https://www.wnacghub.shop',
    'https://www.wnadult.shop',
    'https://www.westnote.shop',
    'https://www.wnacgfan.shop',
  ]);
  assert.deepEqual(ctx.state.get('publishPages'), [
    'https://wnacglink.com/',
    'https://wnacglink.net/',
    configured,
  ]);
});

test('WNACG accepts a direct config.json publishing URL', async () => {
  const configured = 'https://wnacglink.com/config.json';
  const ctx = setup({
    configured,
    responses: { [configured]: { status: 200, body: JSON.stringify(config), url: configured } },
  });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.requests, [configured]);
  assert.deepEqual(ctx.state.get('domains'), [
    'https://www.wnacghub.shop',
    'https://www.wnadult.shop',
    'https://www.westnote.shop',
    'https://www.wnacgfan.shop',
  ]);
});

test('WNACG classifies links by page structure rather than hardcoded domain names', async () => {
  const configured = 'https://new-publisher.example/addresses/';
  const customConfig = {
    notice: 'Contains braces } and "quotes" safely',
    releasePageUrl: 'https://publish.example/new/',
    releaseBackupUrl: 'https://backup.example/',
    sites: [
      { name: '線路一', url: 'https://wnacg99.link/' },
      { name: '線路二', url: 'https://www.wnacg.site/' },
    ],
  };
  const ctx = setup({
    configured,
    responses: { [configured]: { status: 200, body: renderPage(customConfig), url: configured } },
  });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.requests, [configured]);
  assert.deepEqual(ctx.state.get('domains'), ['https://wnacg99.link', 'https://www.wnacg.site']);
  assert.deepEqual(ctx.state.get('publishPages'), ['https://publish.example/new/', 'https://backup.example/', configured]);
});

test('WNACG still supports legacy .content-top publishing page markup as a fallback', async () => {
  const configured = 'https://legacy-publisher.example/';
  const ctx = setup({
    configured,
    responses: { [configured]: { status: 200, body: legacyPage, url: configured } },
  });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.state.get('domains'), ['https://www.wnacg.buzz', 'https://www.wnacg.site']);
  assert.deepEqual(ctx.state.get('publishPages'), ['https://wnacg01.link/', 'https://wnacg02.link/', configured]);
});

test('WNACG follows saved publishing addresses when the configured entry becomes unavailable', async () => {
  const ctx = setup({
    savedPublishers: ['https://wnacglink.net/'],
    responses: { 'https://wnacglink.com/': new Error('Offline') },
  });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.requests, ['https://wnacglink.com/', 'https://wnacglink.net/']);
  assert.deepEqual(ctx.state.get('domains'), [
    'https://www.wnacghub.shop',
    'https://www.wnadult.shop',
    'https://www.westnote.shop',
    'https://www.wnacgfan.shop',
  ]);
});

test('WNACG remembers the publishing endpoint after an HTTP redirect', async () => {
  const ctx = setup({ responses: {
    'https://wnacglink.com/': { status: 200, body: page, url: 'https://redirected.example/' },
  } });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.ok(ctx.state.get('publishPages').includes('https://redirected.example/'));
});

test('WNACG discovery failures preserve saved mirrors without cache migration', async () => {
  const ctx = setup({ saved: ['https://saved.example'], responses: {
    'https://wnacglink.com/': { status: 200, body: '<a href="https://unrelated.example/">Unrelated</a>' },
  } });
  const result = await ctx.source.onAction({ key: 'refreshDomains' });
  assert.match(result.message, /刷新失败/);
  assert.deepEqual(ctx.state.get('domains'), ['https://saved.example']);
});
