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
    defineSource(value) { source = value; },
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

test("E-Hentai detail metadata stays out of cached list tags", async () => {
  let source;
  const rows = {
    posted: ["Posted:", "2026-01-02 03:04"],
    length: ["Length:", "42 pages"],
    favorited: ["Favorited:", "10 times"],
  };
  runInNewContext(readFileSync(`${__dirname}/../sources/ehentai.js`, "utf8"), {
    defineSource(value) { source = value; },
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
  for (const group of ["上传者", "时间", "页数", "收藏"]) {
    const tag = comic.tags.find((tag) => tag.group === group);
    assert.ok(tag, `Missing ${group}`);
    assert.equal(tag.kind, "metadata", group);
    assert.equal(tag.searchQuery, undefined, group);
    assert.equal(tag.listTarget, undefined, group);
  }
  const cached = JSON.parse(JSON.stringify(comic));
  assert.deepEqual(
    cached.tags.filter((tag) => tag.kind !== "metadata").map((tag) => tag.name),
    ["Sample artist", "Manga"],
  );
});
