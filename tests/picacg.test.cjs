const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const comicId = "a".repeat(24);
function loadSource(respond) {
  let source;
  const requests = [];
  runInNewContext(readFileSync(`${__dirname}/../sources/picacg.js`, "utf8"), {
    defineSource(value) {
      source = value;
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
      secrets: {
        async get() {
          return { base: "https://picaapi.picacomic.com", token: "fixture" };
        },
      },
      crypto: {
        async encode() {
          return new Uint8Array(1);
        },
        async hmacSha256() {
          return new Uint8Array(32);
        },
        async decode() {
          return "signature";
        },
      },
      http: {
        async request(request) {
          requests.push(request);
          return {
            status: 200,
            body: JSON.stringify({ code: 200, data: respond(request) }),
          };
        },
      },
    },
  });
  return { source, requests };
}
function page(id, path = `${id}.jpg`) {
  return {
    _id: id.toString(16).padStart(24, "0"),
    media: { fileServer: "https://images.example", path },
  };
}

test("chapter pages preserve server order and original image IDs across API pages", async () => {
  const { source } = loadSource(({ url }) => ({
    ep: { title: "Chapter" },
    pages: {
      pages: 2,
      docs: [page(url.endsWith("1") ? 2 : 1)],
    },
  }));
  const result = await source.getChapter({ comicId, chapterId: "1" });
  assert.equal(result.title, "Chapter");
  assert.deepEqual(
    Array.from(result.pages, (item) => item.id),
    [page(2)._id, page(1)._id],
  );
});

test("chapter accumulation rejects oversized descriptors without returning partial pages", async () => {
  const { source } = loadSource(({ url }) => ({
    ep: { title: "Chapter" },
    pages: {
      pages: 2,
      docs: [page(url.endsWith("1") ? 1 : 2, "x".repeat(1100000) + ".jpg")],
    },
  }));
  await assert.rejects(source.getChapter({ comicId, chapterId: "1" }), {
    code: "limitExceeded",
  });
});

test("excessive API pagination is rejected after the first response", async () => {
  const { source, requests } = loadSource(() => ({
    eps: { pages: 1001, docs: [] },
  }));
  await assert.rejects(source.getChapters({ comicId }), {
    code: "limitExceeded",
  });
  assert.equal(requests.length, 1);
});

test("chapter directory remains sorted by original episode order", async () => {
  const { source } = loadSource(({ url }) => ({
    eps: {
      pages: 2,
      docs: [{ order: url.endsWith("1") ? 7 : 2, title: "Episode" }],
    },
  }));
  const result = await source.getChapters({ comicId });
  assert.deepEqual(
    Array.from(result.items, (item) => item.id),
    ["2", "7"],
  );
});
