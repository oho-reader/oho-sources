const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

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
