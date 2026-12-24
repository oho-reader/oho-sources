const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function webLoginFixture() {
  const forum = "https://forums.e-hentai.org";
  const eh = "https://e-hentai.org";
  const ex = "https://exhentai.org";
  const jar = new Map();
  const storage = new Map();
  const browserCookies = [
    { url: forum + "/", name: "ipb_member_id", value: "123" },
    { url: forum + "/", name: "ipb_pass_hash", value: "test-hash" },
    { url: forum + "/", name: "cf_clearance", value: "forum-clearance" },
    { url: forum + "/", name: "__cf_bm", value: "forum-bot-management" },
    { url: eh + "/", name: "cf_clearance", value: "eh-clearance" },
    { url: "https://untrusted.example/", name: "cf_clearance", value: "untrusted" },
  ];
  let source;
  runInNewContext(readFileSync(`${__dirname}/../sources/ehentai.js`, "utf8"), {
    defineSource(value) { source = validateSource(value); },
    oho: {
      Error: class extends Error {
        constructor(code, message) { super(message); this.code = code; }
      },
      webview: {
        async open() {
          return { url: forum + "/", cookies: browserCookies, userAgent: "Test browser" };
        },
      },
      storage: {
        async get(key) { return storage.get(key) ?? null; },
        async set(key, value) { storage.set(key, value); },
      },
      cookies: {
        async get(url) { return jar.get(url) || []; },
        async set(url, cookies) { jar.set(url, cookies); },
        async clear() { jar.clear(); },
      },
      http: {
        async request({ url, headers }) {
          assert.equal(headers["User-Agent"], "Test browser");
          const cookies = jar.get(url) || [];
          if (url === forum + "/" || url === eh + "/") {
            const expected = url === forum + "/" ? "forum-clearance" : "eh-clearance";
            if (!cookies.some((c) => c.name === "cf_clearance" && c.value === expected))
              return { status: 403, url, body: "challenge" };
          }
          if (url === forum + "/") {
            assert.ok(cookies.some((c) => c.name === "__cf_bm" && c.value === "forum-bot-management"));
          }
          if (url === ex + "/") {
            assert.ok(!cookies.some((c) => /cf_/.test(c.name)), "Do not copy verification cookies across hosts");
          }
          assert.ok(!cookies.some((c) => c.value === "untrusted"));
          return { status: 200, url, body: url === forum + "/" ? "forum" : "gallery" };
        },
      },
      html: {
        async select(html, selector) {
          if (selector.startsWith("#gn, #gdt") && html !== "challenge") return [{ text: "Content" }];
          if (selector === "title" && html === "challenge") return [{ text: "Just a moment..." }];
          if (selector === "#userlinks p.home b a" && html === "forum")
            return [{ text: "Test account", attributes: { href: "index.php?showuser=123" } }];
          if (html === "gallery" && ["#nb", ".itg, #searchbox, #dms"].includes(selector))
            return [{ text: "Gallery" }];
          return [];
        },
      },
    },
  });
  return { source, browserCookies };
}

test("WebView login retains site verification cookies without sharing them across hosts", async () => {
  const { source } = webLoginFixture();
  const result = await source.onAction({ key: "webLogin", values: {} });
  assert.equal(result.message, "已登录 Test account；EH 可用，EX 可用");
  const settings = await source.getSettings({});
  assert.equal(settings.find((s) => s.role === "login").loggedIn, true);
});

test("WebView login still rejects a real verification challenge", async () => {
  const { source, browserCookies } = webLoginFixture();
  const clearance = browserCookies.splice(2, 1)[0];
  await assert.rejects(
    source.onAction({ key: "webLogin", values: {} }),
    (error) => error.code === "verificationRequired",
  );
  const settings = await source.getSettings({});
  assert.equal(settings.find((s) => s.role === "login").loggedIn, false);
  browserCookies.push(clearance);
  const result = await source.onAction({ key: "webLogin", values: {} });
  assert.equal(result.message, "已登录 Test account；EH 可用，EX 可用");
});

for (const [length, expected] of [["42 pages", "42P"], ["1,234 pages", "1234P"], ["1 page", "1P"], ["unknown", null]]) {
  test(`list fields retain dates and include available page counts (${length})`, async () => {
    let source;
    const requests = [];
    runInNewContext(readFileSync(`${__dirname}/../sources/ehentai.js`, "utf8"), {
      defineSource(value) { source = validateSource(value); },
      oho: {
        settings: { async get() { return null; } },
        storage: { async get() { return null; } },
        cookies: { async get() { return []; }, async set() {} },
        crypto: {
          async encode() { return new Uint8Array(1); },
          async md5() { return new Uint8Array(16); },
          async decode() { return "scope"; },
        },
        http: { async request({ url }) { requests.push(url); return { status: 200, body: "fixture" }; } },
        html: {
          async select(html, selector) {
            if (selector.startsWith("#gn, #gdt")) return [{ text: "Content" }];
            if (selector === "table.itg > tbody > tr, div.gl1t") return [{ html: "row" }];
            if (selector === "a") return [{ text: "Gallery", attributes: { href: "https://e-hentai.org/g/1/0123456789/" } }];
            if (selector === ".glink") return [{ text: "Gallery" }];
            if (selector === '[id^="posted_"]') return [{ text: "2026-01-02 03:04" }];
            if (selector === "div") return [{ text: "100 likes" }, { text: length }];
            return [];
          },
        },
      },
    });
    const results = [
      await source.search({ query: "test" }),
      await source.getList({ target: { kind: "latest" } }),
      await source.getFavoriteComics({ folderId: "all" }),
    ];
    for (const result of results) {
      assert.equal(result.items[0].fields.posted.items[0].text, "2026-01-02 03:04");
      assert.equal(result.items[0].fields.pages.state, expected ? "value" : "unavailable");
      if (expected) assert.equal(result.items[0].fields.pages.items[0].text, expected);
      assert.equal(result.items[0].commentCount, undefined);
    }
    assert.equal(requests.length, 3);
  });
}

test("E-Hentai detail informational fields keep content and navigation separate", async () => {
  let source;
  const rows = {
    posted: ["Posted:", "2026-01-02 03:04"],
    length: ["Length:", "42 pages"],
    favorited: ["Favorited:", "10 times"],
  };
  runInNewContext(readFileSync(`${__dirname}/../sources/ehentai.js`, "utf8"), {
    defineSource(value) { source = validateSource(value); },
    oho: {
      settings: { async get() { return null; } },
      storage: { async get() { return null; } },
      cookies: { async get() { return []; }, async set() {} },
      http: { async request() { return { status: 200, body: "fixture" }; } },
      html: {
        async select(html, selector) {
          if (selector.startsWith("#gn, #gdt")) return [{ text: "Test gallery" }];
          if (selector === "#gn") return [{ text: "Test gallery" }];
          if (selector === "#gdn a") return [{ text: "Sample uploader" }];
          if (selector === "#gdc .cs, #gdc .cn") return [{ text: "Manga" }];
          if (selector === "[title], #taglist a")
            return [{ attributes: { title: "artist:Sample artist" }, text: "Sample artist" }];
          if (selector === "#gdd tr") return Object.keys(rows).map((html) => ({ html }));
          if (selector === ".gdt1") return [{ text: rows[html][0] }];
          if (selector === ".gdt2") return [{ text: rows[html][1] }];
          return [];
        },
      },
    },
  });

  const comic = await source.getComic({ comicId: "1/0123456789" });
  for (const id of ["uploader", "posted", "pages", "favorites"]) {
    const field = comic.fields[id];
    assert.equal(field.state, "value", id);
    for (const item of field.items) { assert.equal(item.query, undefined); assert.equal(item.target, undefined); }
  }
  const cached = JSON.parse(JSON.stringify(comic));
  assert.deepEqual(["author", "category"].flatMap(id => cached.fields[id].items.map(item => item.text)), ["Sample artist", "Manga"]);
});

test("E-Hentai ranking filters match comic.fields language, rating, and category", async () => {
  let source;
  const rows = {
    row1: {
      href: "https://e-hentai.org/g/101/aaaaaaaaaa/",
      title: "Chinese High Rated",
      category: "Doujinshi",
      ratingStyle: "background-position:0px -1px",
      tags: [{ attributes: { title: "language:chinese" }, text: "chinese" }],
    },
    row2: {
      href: "https://e-hentai.org/g/102/bbbbbbbbbb/",
      title: "Japanese High Rated",
      category: "Doujinshi",
      ratingStyle: "background-position:0px -1px",
      tags: [{ attributes: { title: "language:japanese" }, text: "japanese" }],
    },
    row3: {
      href: "https://e-hentai.org/g/103/cccccccccc/",
      title: "Chinese Low Rated",
      category: "Doujinshi",
      ratingStyle: "background-position:-48px -1px",
      tags: [{ attributes: { title: "language:chinese" }, text: "chinese" }],
    },
  };
  runInNewContext(readFileSync(`${__dirname}/../sources/ehentai.js`, "utf8"), {
    defineSource(value) { source = validateSource(value); },
    oho: {
      settings: { async get() { return null; } },
      storage: { async get() { return null; } },
      cookies: { async get() { return []; }, async set() {} },
      crypto: {
        async encode(v) { return v; },
        async md5(v) { return v; },
        async decode(v) { return "acct"; },
      },
      http: { async request() { return { status: 200, body: "ranking-page" }; } },
      html: {
        async select(html, selector) {
          if (html === "ranking-page") {
            if (selector.includes("table.itg")) return Object.keys(rows).map((k) => ({ html: k }));
            return [];
          }
          const row = rows[html];
          if (!row) return [];
          if (selector === "a") return [{ attributes: { href: row.href }, text: row.title }];
          if (selector === ".glink") return [{ text: row.title }];
          if (selector === ".cn, .cs") return [{ text: row.category }];
          if (selector === ".ir") return [{ attributes: { style: row.ratingStyle } }];
          if (selector === "[title], #taglist a") return row.tags;
          return [];
        },
      },
    },
  });

  const page = await source.getList({
    target: { kind: "ranking", period: "15" },
    filters: { categories: ["Doujinshi"], minRating: "4", language: "chinese" },
  });
  assert.deepEqual(Array.from(page.items, (c) => c.id), ["101/aaaaaaaaaa"]);
});
