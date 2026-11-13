const { validateSource } = require("./display-harness.cjs");
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

// Relevant HTML from the live publishing page.
const page = `<div class="content-top">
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

function setup({ saved = [], configured = 'https://wnacg01.link/', responses = {}, savedPublishers = [] } = {}) {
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

test('WNACG extracts only the mirror rows in the actual publishing page structure', async () => {
  const ctx = setup({ saved: ['https://wnacg01.link'] });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.state.get('domains'), ['https://www.wnacg.buzz', 'https://www.wnacg.site']);
  assert.deepEqual(await options(ctx.source), ['0', 'https://www.wnacg.buzz', 'https://www.wnacg.site']);
  assert.deepEqual(ctx.state.get('publishPages'), ['https://wnacg01.link/', 'https://wnacg02.link/']);
});

test('WNACG classifies links by page structure rather than hardcoded domain names', async () => {
  const configured = 'https://new-publisher.example/addresses/';
  const body = page.replaceAll('https://wnacg01.link/', 'https://publish.example/new/')
    .replaceAll('https://wnacg02.link/', 'https://backup.example/')
    .replaceAll('https://www.wnacg.buzz/', 'https://wnacg99.link/');
  const ctx = setup({ configured, responses: { [configured]: { status: 200, body, url: configured } } });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.requests, [configured]);
  assert.deepEqual(ctx.state.get('domains'), ['https://wnacg99.link', 'https://www.wnacg.site']);
  assert.deepEqual(ctx.state.get('publishPages'), ['https://publish.example/new/', 'https://backup.example/', configured]);
});

test('WNACG follows saved publishing addresses when the configured entry becomes unavailable', async () => {
  const ctx = setup({
    savedPublishers: ['https://next-publisher.example/'],
    responses: { 'https://wnacg01.link/': new Error('Offline') },
  });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.deepEqual(ctx.requests, ['https://wnacg01.link/', 'https://next-publisher.example/']);
  assert.deepEqual(ctx.state.get('domains'), ['https://www.wnacg.buzz', 'https://www.wnacg.site']);
});

test('WNACG remembers the publishing endpoint after an HTTP redirect', async () => {
  const ctx = setup({ responses: {
    'https://wnacg01.link/': { status: 200, body: page, url: 'https://redirected.example/' },
  } });
  await ctx.source.onAction({ key: 'refreshDomains' });
  assert.ok(ctx.state.get('publishPages').includes('https://redirected.example/'));
});

test('WNACG discovery failures preserve saved mirrors without cache migration', async () => {
  const ctx = setup({ saved: ['https://saved.example'], responses: {
    'https://wnacg01.link/': { status: 200, body: '<a href="https://unrelated.example/">Unrelated</a>' },
  } });
  const result = await ctx.source.onAction({ key: 'refreshDomains' });
  assert.match(result.message, /刷新失败/);
  assert.deepEqual(ctx.state.get('domains'), ['https://saved.example']);
});
