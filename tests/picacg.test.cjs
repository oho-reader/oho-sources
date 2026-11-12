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
function comic(overrides = {}) {
  return {
    _id: comicId,
    title: "Fixture comic",
    author: "Fixture author",
    thumb: { fileServer: "https://images.example", path: "cover.jpg" },
    pagesCount: 42,
    likesCount: 12,
    categories: ["Category"],
    tags: ["Content tag"],
    ...overrides,
  };
}

for (const count of [0, 17, undefined, -1, "12", 1.5]) {
  test(`detail exposes validated comment count (${count}) without metadata tag`, async () => {
    const { source } = loadSource(({ url }) => url.endsWith("/recommendation")
      ? { comics: [comic({ commentsCount: count })] }
      : { comic: comic({ commentsCount: count, _creator: { name: "Uploader" } }) });
    const result = JSON.parse(JSON.stringify(await source.getComic({ comicId })));
    assert.equal(result.commentCount, Number.isSafeInteger(count) && count >= 0 ? count : null);
    assert.equal(result.related[0].commentCount, result.commentCount);
    assert.ok(!result.tags.some((tag) => tag.group === "评论"));
    const metadata = result.tags.filter((tag) => tag.kind === "metadata");
    assert.ok(metadata.some((tag) => tag.group === "页数" && tag.name === "42"));
    for (const tag of metadata) {
      assert.equal(tag.searchQuery, undefined);
      assert.equal(tag.listTarget, undefined);
    }
    assert.deepEqual(result.tags.filter((tag) => tag.kind !== "metadata").map((tag) => tag.name),
      ["Fixture author", "Category", "Content tag"]);
  });
}

test("all list builders include page counts without detail requests", async () => {
  const { source, requests } = loadSource(() => ({ comics: { pages: 1, docs: [comic()] } }));
  const results = [
    await source.getList({ target: { kind: "latest" }, page: 1 }),
    await source.search({ query: "fixture", page: 1 }),
    await source.getFavoriteComics({ folderId: "favorites", page: 1 }),
  ];
  for (const result of results) assert.equal(result.items[0].footer, "42P | 12 likes");
  assert.equal(requests.length, 3);
  const unpaged = loadSource(() => ({ comics: [comic()] }));
  for (const target of [{ kind: "random" }, { kind: "ranking", period: "H24" }]) {
    const result = await unpaged.source.getList({ target, page: 1 });
    assert.equal(result.items[0].footer, "42P | 12 likes");
  }
});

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
