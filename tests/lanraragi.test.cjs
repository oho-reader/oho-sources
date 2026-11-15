const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const archive = "a".repeat(40);
const otherArchive = "b".repeat(40);
const tank = "TANK_1749925516";
const firstFolder = "SET_1613080290";
const secondFolder = "SET_1613080294";

function loadSource(respond) {
  let source;
  const requests = [];
  runInNewContext(
    readFileSync(`${__dirname}/../sources/lanraragi.js`, "utf8"),
    {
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
          async get(key) {
            return key === "baseUrl"
              ? "https://library.example/lrr"
              : "secret-key";
          },
        },
        http: {
          async request(request) {
            requests.push(request);
            return respond(request);
          },
        },
      },
    },
  );
  return { source, requests };
}

function json(value) {
  return JSON.parse(JSON.stringify(value));
}

function category(id) {
  return { id, name: "Folder", search: "", archives: [archive, tank] };
}

test('LANraragi detail reuses archive metadata to build its complete directory', async () => {
  const {source, requests} = loadSource(() => ({status: 200, body: {
    arcid: archive, title: 'Archive', tags: '', pagecount: 4,
    toc: [{page: 3, name: 'Second'}, {page: 1, name: 'First'}],
  }}));
  const detail = await source.getComic({comicId: archive});
  assert.deepEqual(json(detail.chapters).map(chapter => chapter.id), ['p1', 'p3']);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].url.endsWith('/metadata'));
  assert.equal(source.getChapters, undefined);
});

test('LANraragi detail reuses Tankoubon full metadata with stable archive-qualified chapters', async () => {
  const {source, requests} = loadSource(() => ({status: 200, body: {result: {
    id: tank, name: 'Tank', tags: '', archives: [archive, otherArchive],
    full_data: [
      {arcid: archive, title: 'First archive', pagecount: 4, toc: [{page: 1, name: 'First'}, {page: 3, name: 'Second'}]},
      {arcid: otherArchive, title: 'Other archive', pagecount: 2},
    ],
  }}}));
  const detail = await source.getComic({comicId: tank});
  assert.deepEqual(json(detail.chapters).map(chapter => chapter.id), [archive + ':p1', archive + ':p3', otherArchive + ':main']);
  assert.equal(detail.chapters[0].group.id, archive);
  assert.equal(detail.chapters[2].group.id, otherArchive);
  assert.equal(requests.length, 1);
});

test("LANraragi reads exact archive and Tankoubon memberships without scanning folders", async () => {
  const { source, requests } = loadSource(({ url }) => ({
    status: 200,
    body: {
      success: 1,
      operation: "find_arc_categories",
      categories: url.includes(archive)
        ? [category(firstFolder), category(secondFolder)]
        : url.includes(tank)
          ? [category(secondFolder)]
          : [],
    },
  }));
  assert.deepEqual(
    json(
      await source.getFavoriteStates({
        comicIds: [archive, otherArchive, tank],
      }),
    ),
    [
      {
        comicId: archive,
        isFavorited: true,
        folderIds: [firstFolder, secondFolder],
      },
      { comicId: otherArchive, isFavorited: false, folderIds: [] },
      { comicId: tank, isFavorited: true, folderIds: [secondFolder] },
    ],
  );
  assert.deepEqual(
    requests.map((request) => request.url),
    [archive, otherArchive, tank].map(
      (id) => `https://library.example/lrr/api/archives/${id}/categories`,
    ),
  );
  assert.ok(requests.every((request) => request.method === "GET"));
  assert.ok(
    requests.every(
      (request) => request.headers.Authorization === "Bearer c2VjcmV0LWtleQ==",
    ),
  );
});

test("LANraragi empty state requests do not use the network", async () => {
  const { source, requests } = loadSource(() => {
    throw new Error("Unexpected request");
  });
  assert.deepEqual(json(await source.getFavoriteStates({ comicIds: [] })), []);
  assert.equal(requests.length, 0);
});

test("LANraragi validates the state batch before any requests", async () => {
  const { source, requests } = loadSource(() => {
    throw new Error("Unexpected request");
  });
  for (const comicIds of [
    null,
    [archive, archive],
    ["../categories"],
    [archive, otherArchive, tank, "c".repeat(40), "d".repeat(40)],
  ]) {
    await assert.rejects(source.getFavoriteStates({ comicIds }));
  }
  assert.equal(requests.length, 0);
});

test("LANraragi rejects malformed successful state responses instead of reporting not favorited", async () => {
  for (const body of [
    {},
    { success: 1 },
    { success: 1, categories: {} },
    { success: 1, categories: [null] },
    { success: 1, categories: [{ id: "" }] },
    { success: 1, categories: [category(firstFolder), category(firstFolder)] },
    {
      success: 1,
      categories: [{ ...category(firstFolder), search: "artist:someone" }],
    },
  ]) {
    const { source } = loadSource(() => ({ status: 200, body }));
    await assert.rejects(source.getFavoriteStates({ comicIds: [archive] }), {
      code: "invalidData",
    });
  }
});

test("LANraragi propagates HTTP and business failures without leaking server bodies", async () => {
  for (const [status, body, code] of [
    [401, { error: "secret-key" }, "loginRequired"],
    [404, {}, "notFound"],
    [500, { error: "secret-key" }, "requestFailed"],
    [200, { success: 0, error: "secret-key" }, "requestFailed"],
  ]) {
    const { source } = loadSource(() => ({ status, body }));
    await assert.rejects(
      source.getFavoriteStates({ comicIds: [archive] }),
      (error) => {
        assert.equal(error.code, code);
        assert.ok(!error.message.includes("secret-key"));
        return true;
      },
    );
  }
});

test("LANraragi state batches use one parallel wave and settle all reads before throwing", async () => {
  let completeSecond;
  const { source, requests } = loadSource(({ url }) => {
    if (url.includes(archive)) return { status: 500, body: {} };
    return new Promise((resolve) => {
      completeSecond = resolve;
    });
  });
  let settled = false;
  const pending = source.getFavoriteStates({
    comicIds: [archive, otherArchive],
  });
  pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 2);
  assert.equal(settled, false);
  completeSecond({ status: 200, body: { success: 1, categories: [] } });
  await assert.rejects(pending, { code: "requestFailed" });
});

test("LANraragi builds only the selected chapter and preserves original page IDs", async () => {
  const { source } = loadSource(({ url }) => ({
    status: 200,
    body: url.includes("/metadata")
      ? {
          arcid: archive,
          title: "Archive",
          pagecount: 4,
          toc: [
            { page: 1, name: "First" },
            { page: 2, name: "Selected" },
            { page: 4, name: "Last" },
          ],
        }
      : {
          pages: [
            "https://outside.example/1",
            "/api/2.jpg",
            "/api/3.jpg",
            "invalid path",
          ],
        },
  }));
  const result = await source.getChapter({ comicId: archive, chapterId: "p2" });
  assert.deepEqual(json(result), {
    title: "Selected",
    pages: [
      { id: "page-2", path: "https://library.example/lrr/api/2.jpg" },
      { id: "page-3", path: "https://library.example/lrr/api/3.jpg" },
    ],
  });
});

test("LANraragi rejects oversized selected chapters instead of truncating them", async () => {
  const { source } = loadSource(({ url }) => ({
    status: 200,
    body: url.includes("/metadata")
      ? { arcid: archive, title: "Archive" }
      : { pages: Array.from({ length: 10001 }, (_, i) => `/api/${i}.jpg`) },
  }));
  await assert.rejects(
    source.getChapter({ comicId: archive, chapterId: "main" }),
    { code: "limitExceeded" },
  );
});

test("LANraragi still rejects external image URLs inside the selected chapter", async () => {
  const { source } = loadSource(({ url }) => ({
    status: 200,
    body: url.includes("/metadata")
      ? { arcid: archive, title: "Archive" }
      : { pages: ["https://outside.example/1.jpg"] },
  }));
  await assert.rejects(
    source.getChapter({ comicId: archive, chapterId: "main" }),
    { code: "invalidData" },
  );
});
