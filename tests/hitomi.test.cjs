const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function loadSource({ fallback = false } = {}) {
  let source;
  const data = {
    id: 1,
    title: "Test gallery",
    type: "manga",
    date: "2026-01-02 03:04:00+00",
    files: [],
  };
  runInNewContext(readFileSync(`${__dirname}/../sources/hitomi.js`, "utf8"), {
    Uint8Array,
    defineSource(value) { source = value; },
    oho: {
      http: {
        async request({ url }) {
          if (url.endsWith(".nozomi"))
            return { status: 200, body: new Uint8Array([0, 0, 0, 1]) };
          if (url.endsWith("galleries/1.js"))
            return { status: 200, body: `var galleryinfo = ${JSON.stringify(data)};` };
          if (url.endsWith("galleryblock/1.html"))
            return { status: fallback ? 404 : 200, body: "gallery block" };
          throw new Error(`Unexpected request: ${url}`);
        },
      },
      html: {
        async select(html, selector) {
          if (selector === "h1.lillie > a")
            return [{ text: data.title, attributes: { href: "/manga/test-1.html" } }];
          if (selector === ".date") return [{ text: data.date }];
          if (selector === ".dj-desc tr") return [{ html: "type row" }];
          if (selector === "td, th") return [{ text: "Type:" }, { text: data.type }];
          return [];
        },
      },
    },
  });
  return source;
}

test("details clear the description while retaining category and upload time", async () => {
  const comic = await loadSource().getComic({ comicId: "1" });
  assert.equal(comic.description, null);
  assert.ok(comic.tags.some((tag) => tag.kind === "category" && tag.name === "manga"));
  assert.ok(comic.tags.some((tag) => tag.group === "上传时间" && tag.name));
});

for (const fallback of [false, true]) {
  test(`lists clear the description (${fallback ? "metadata fallback" : "HTML block"})`, async () => {
    const result = await loadSource({ fallback }).getList({ target: { kind: "latest" }, page: 1 });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].description, null);
    assert.equal(result.items[0].title, "Test gallery");
  });
}
