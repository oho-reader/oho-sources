const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function loadSource({
  fallback = false,
  indexes = null,
  onIndex = async () => {},
  gallery = null,
  onGallery = () => {},
} = {}) {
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
    defineSource(value) {
      source = validateSource(value);
    },
    oho: {
      Error: class extends Error {
        constructor(code, message) { super(message); this.code = code; }
      },
      http: {
        async request({ url }) {
          if (indexes && url.endsWith(".nozomi")) {
            await onIndex();
            const key = decodeURIComponent(
              url.split("/").pop().replace("-all.nozomi", ""),
            );
            const ids = indexes[key] || indexes.index || [];
            const body = new Uint8Array(ids.length * 4);
            ids.forEach((id, i) =>
              new DataView(body.buffer).setUint32(i * 4, id),
            );
            return { status: 200, body };
          }
          if (url.endsWith(".nozomi"))
            return { status: 200, body: new Uint8Array([0, 0, 0, 1]) };
          const block = /galleryblock\/(\d+)\.html$/.exec(url);
          if (indexes && block) return { status: 200, body: "id:" + block[1] };
          const match = /galleries\/(\d+)\.js$/.exec(url);
          if (match) {
            onGallery(match[1]);
            return {
              status: 200,
              body: `var galleryinfo = ${JSON.stringify(gallery ? gallery(match[1]) : data)};`,
            };
          }
          if (url.endsWith("galleryblock/1.html"))
            return { status: fallback ? 404 : 200, body: "gallery block" };
          throw new Error(`Unexpected request: ${url}`);
        },
      },
      html: {
        async select(html, selector) {
          if (indexes && selector === "h1.lillie > a") {
            const id = html.slice(3);
            return [
              { text: id, attributes: { href: `/manga/test-${id}.html` } },
            ];
          }
          if (selector === "h1.lillie > a")
            return [
              { text: data.title, attributes: { href: "/manga/test-1.html" } },
            ];
          if (selector === ".date") return [{ text: data.date }];
          if (selector === ".dj-desc tr") return [{ html: "type row" }];
          if (selector === "td, th")
            return [{ text: "Type:" }, { text: data.type }];
          return [];
        },
      },
    },
  });
  return source;
}

test('overlapping detail and recommendations share fresh metadata without coupling failures', async () => {
  let requests = 0;
  const source = loadSource({
    onGallery: () => requests++,
    gallery: id => ({id: Number(id), title: 'Comic', type: 'manga', files: [], related: ['invalid']}),
  });
  const [detail, recommendations] = await Promise.allSettled([
    source.getComic({comicId: '1'}), source.getRecommendations({comicId: '1'}),
  ]);
  assert.equal(requests, 1);
  assert.equal(detail.status, 'fulfilled');
  assert.equal(detail.value.related, undefined);
  assert.equal(detail.value.chapters, undefined);
  assert.equal(recommendations.status, 'rejected');
  await source.getComic({comicId: '1'});
  assert.equal(requests, 2);
});

test('detail prefers the Japanese title and exposes the other title only as a detail subtitle', async () => {
  const source = loadSource({gallery: id => ({id, title: 'Romanized title',
    japanese_title: '日本語の題名', files: []})});
  const detail = await source.getComic({comicId: '1'});
  assert.equal(detail.title, '日本語の題名');
  assert.equal(detail.detailSubtitle, 'Romanized title');
});

for (const japanese_title of [undefined, null, '', '   ']) {
  test(`detail falls back without a subtitle for Japanese title ${JSON.stringify(japanese_title)}`, async () => {
    const source = loadSource({gallery: id => ({id, title: 'Romanized title',
      japanese_title, files: []})});
    const detail = await source.getComic({comicId: '1'});
    assert.equal(detail.title, 'Romanized title');
    assert.equal(detail.detailSubtitle, null);
  });
}

for (const fallback of [false, true]) {
  test(`list titles and subtitles remain unchanged (${fallback ? 'metadata fallback' : 'HTML'})`, async () => {
    const source = loadSource({fallback, gallery: id => ({id, title: 'Romanized title',
      japanese_title: '日本語の題名', files: []})});
    const result = await source.getList({target: {kind: 'latest'}, page: 1});
    assert.equal(result.items[0].title, fallback ? 'Romanized title' : 'Test gallery');
    assert.equal(result.items[0].detailSubtitle, undefined);
  });
}

test("details clear the description while retaining category and upload time", async () => {
  const comic = await loadSource().getComic({ comicId: "1" });
  assert.equal(comic.description, null);
  assert.ok(
    comic.fields.category.items.some((item) => item.text === "manga"),
  );
  assert.ok(comic.fields.uploaded.items.some((item) => item.text));
});

for (const fallback of [false, true]) {
  test(`lists clear the description (${fallback ? "metadata fallback" : "HTML block"})`, async () => {
    const result = await loadSource({ fallback }).getList({
      target: { kind: "latest" },
      page: 1,
    });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].description, null);
    assert.equal(result.items[0].title, "Test gallery");
  });
}

test("search filters preserve anchor order across intersections, exclusions and OR groups", async () => {
  const source = loadSource({
    indexes: {
      a: [5, 1, 3, 2, 4],
      b: [1, 2, 3, 5],
      c: [2],
      d: [1],
      e: [5],
    },
  });
  const result = await source.search({
    query: "tag:a tag:b -tag:c tag:d or tag:e",
    page: 1,
  });
  assert.deepEqual(
    Array.from(result.items, (item) => item.id),
    ["5", "1"],
  );
});

test('Range-ignored list responses decode only the requested 25-ID page', async () => {
  const source = loadSource({indexes: {index: Array.from({length: 60}, (_, i) => i + 1)}});
  const second = await source.getList({target: {kind: 'latest'}, page: 2});
  assert.equal(second.totalPages, 3);
  assert.deepEqual(Array.from(second.items, item => item.id),
    Array.from({length: 25}, (_, i) => String(i + 26)));
  const last = await source.getList({target: {kind: 'latest'}, page: 3});
  assert.deepEqual(Array.from(last.items, item => item.id),
    Array.from({length: 10}, (_, i) => String(i + 51)));
});

test("complex searches share one index working set across concurrent queries", async () => {
  let active = 0,
    peak = 0;
  const source = loadSource({
    indexes: { a: [1], b: [1], c: [1], d: [1] },
    async onIndex() {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
    },
  });
  const results = await Promise.all([
    source.search({ query: "tag:a tag:b", page: 1 }),
    source.search({ query: "tag:c tag:d", page: 1 }),
  ]);
  assert.ok(results.every((result) => result.items.length === 1));
  assert.equal(peak, 1);
});

test('gallery descriptor counts are bounded before expansion', async () => {
  const source = loadSource({gallery: id => ({id, title: 'Gallery',
    files: Array.from({length: 10001}, () => ({hash: 'a'.repeat(64)}))})});
  await assert.rejects(source.getGallery({comicId: '1'}), {code: 'limitExceeded'});
});

test('gallery metadata cache is bounded by memory as well as entry count', async () => {
  const requests = [];
  const source = loadSource({
    gallery: id => ({id, title: 'x'.repeat(700000), files: [{hash: 'a'.repeat(64)}]}),
    onGallery(id) { requests.push(id); },
  });
  for (const comicId of ['1', '2', '3', '4', '1']) await source.getGallery({comicId});
  assert.equal(requests.filter(id => id === '1').length, 2);
});


test("Hitomi detail always requests fresh metadata even with a cached snapshot", async () => {
  let requests = 0;
  const source = loadSource({onGallery: () => {requests++;}});
  const first = await source.getComic({comicId: "1"});
  const second = await source.getComic({comicId: "1"});
  assert.equal(first.observed, true);
  assert.equal(second.observed, true);
  assert.equal(requests, 2);
  assert.equal(second.fields.pages.items[0].text, "0P");
});

test("Hitomi reading descriptor cache never substitutes a new detail request", async () => {
  const source = loadSource({gallery: id => ({id: Number(id), title: "Gallery", files: [{hash: "a".repeat(64)}]})});
  await source.getGallery({comicId: "1"});
  const detail = await source.getComic({comicId: "1"});
  assert.equal(detail.observed, true);
});
