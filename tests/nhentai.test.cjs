const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function loadSource(pages, {detail = {}, onRequest = () => {}} = {}) {
  let source;
  runInNewContext(readFileSync(`${__dirname}/../sources/nhentai.js`, "utf8"), {
    defineSource(value) {
      source = validateSource(value);
    },
    oho: {
      Error: class extends Error {
        constructor(code, message) {
          super(message);
          this.code = code;
        }
      },
      settings: {
        async get() {
          return null;
        },
      },
      storage: {
        async get() {
          return null;
        },
      },
      secrets: {
        async get() {
          return null;
        },
      },
      http: {
        async request() {
          onRequest();
          return {
            status: 200,
            body: JSON.stringify({
              id: 1,
              title: { pretty: "Gallery" },
              pages,
              ...detail,
            }),
          };
        },
      },
    },
  });
  return source;
}

test('overlapping gallery detail and recommendations share one fresh metadata read', async () => {
  let requests = 0;
  const source = loadSource([], {onRequest: () => requests++, detail: {
    related: [{id: 2, title: {pretty: 'Related'}, tags: []}],
  }});
  const [detail, recommendations] = await Promise.all([
    source.getComic({comicId: '1'}), source.getRecommendations({comicId: '1'}),
  ]);
  assert.equal(requests, 1);
  assert.equal(detail.related, undefined);
  assert.equal(detail.chapters, undefined);
  assert.equal(recommendations.items[0].id, '2');
  await source.getComic({comicId: '1'});
  assert.equal(requests, 2);
});

test("gallery descriptor budget rejects large paths even below the page-count limit", async () => {
  const source = loadSource(
    Array.from({ length: 2 }, (_, i) => ({
      path: `${"x".repeat(1100000)}/${i}.jpg`,
    })),
  );
  await assert.rejects(source.getGallery({ comicId: "1" }), {
    code: "limitExceeded",
  });
});

test("gallery page count is bounded without truncation", async () => {
  const pages = Array.from({ length: 10000 }, (_, i) => ({
    path: `galleries/1/${i}.jpg`,
  }));
  const result = await loadSource(pages).getGallery({ comicId: "1" });
  assert.equal(result.pages.length, 10000);
  assert.equal(result.pages.at(-1).id, "10000");
  pages.push({ path: "galleries/1/10000.jpg" });
  await assert.rejects(loadSource(pages).getGallery({ comicId: "1" }), {
    code: "limitExceeded",
  });
});

test("thumbnail batches retain their original page indexes", async () => {
  const source = loadSource(
    Array.from({ length: 81 }, (_, i) => ({
      path: `galleries/1/${i}.jpg`,
      thumbnail: `galleries/1/${i}t.jpg`,
    })),
  );
  const first = await source.getThumbnails({ comicId: "1" });
  assert.equal(first.items.length, 80);
  const last = await source.getThumbnails({
    comicId: "1",
    cursor: first.nextCursor,
  });
  assert.equal(last.items.length, 1);
  assert.equal(last.items[0].pageIndex, 80);
  assert.equal(last.nextCursor, null);
});
