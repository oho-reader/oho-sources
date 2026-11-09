const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function loadSource(series) {
  let source;
  runInNewContext(readFileSync(`${__dirname}/../sources/wnacg.js`, "utf8"), {
    defineSource(value) { source = value; },
    oho: {
      settings: { async get(key) { return key === "domain0" ? "https://wnacg.com" : null; } },
      http: { async request() { return { status: 200, body: "fixture" }; } },
      html: {
        async select(html, selector) {
          const nodes = {
            "div.userwrap > h2": [{ text: "Test comic" }],
            "#sr_pub": series ? [{ text: "Series" }] : [],
            "div.asTBcell.uwconn > label": [{ text: "分類：同人誌" }, { text: `${series ? "章節" : "頁數"}：42` }],
            "div.asTBcell.uwconn a.tagshow": [{ text: "Sample genre" }],
            "div.asTBcell.uwuinfo > a > p": [{ text: "Sample uploader" }],
            "div.grid div.gallary_wrap > ul.cc > li": [{ html: "card" }],
            "div.pic_box > a": [{ attributes: { href: "/photos-index-aid-1.html" } }],
            "div.info > div.title > a": [{ text: "Test comic" }],
          };
          return nodes[selector] || [];
        },
      },
    },
  });
  return source;
}

for (const series of [false, true]) {
  test(`WNACG ${series ? "chapter" : "page"} counts stay out of cached list tags`, async () => {
    const source = loadSource(series);
    const list = await source.getList({ target: { kind: "category", path: "/albums.html" }, page: 1 });
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].tags, undefined);

    const detail = await source.getComic({ comicId: "1" });
    const count = detail.tags.find((tag) => tag.group === (series ? "章節" : "頁數"));
    assert.equal(count.name, "42");
    assert.equal(count.kind, "metadata");
    assert.equal(count.searchQuery, undefined);
    assert.equal(count.listTarget, undefined);
    assert.equal(detail.tags.find((tag) => tag.group === "上傳者").kind, "metadata");

    // History and library lists project tags from persisted details, not source list responses.
    const cached = JSON.parse(JSON.stringify(detail));
    const visible = cached.tags.filter((tag) => tag.kind !== "metadata");
    assert.deepEqual(visible.map((tag) => tag.name), ["同人誌", "Sample genre"]);
  });
}
