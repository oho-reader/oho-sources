const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const comicId = "a".repeat(24);
function loadSource(respond, loggedIn = true) {
  let source;
  const requests = [];
  runInNewContext(readFileSync(`${__dirname}/../sources/picacg.js`, "utf8"), {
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
      secrets: {
        async get() {
          return loggedIn ? { base: "https://picaapi.picacomic.com", token: "fixture" } : null;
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
        async request(request, context) {
          requests.push(request);
          const data = await respond(request, context);
          return {
            status: 200,
            body: JSON.stringify({ code: 200, data: request.url.includes('/eps?') && !Object.hasOwn(data, 'eps')
              ? {eps: {pages: 1, docs: [{order: 1, title: 'Chapter'}]}} : data }),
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

test('detail starts metadata and complete directory together, without requesting recommendations', async () => {
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  const {source, requests} = loadSource(async ({url}) => {
    await gate;
    return url.includes('/eps?') ? {eps: {pages: 1, docs: [{order: 3, title: 'Chapter'}]}} : {comic: comic()};
  });
  const pending = source.getComic({comicId});
  await new Promise(setImmediate);
  assert.equal(requests.length, 2);
  assert.ok(requests.some(({url}) => url.endsWith('/' + comicId)));
  assert.ok(requests.some(({url}) => url.includes('/eps?')));
  assert.ok(!requests.some(({url}) => url.endsWith('/recommendation')));
  release();
  const detail = await pending;
  assert.equal(detail.chapters[0].id, '3');
  assert.equal(detail.related, undefined);
  assert.equal(source.getChapters, undefined);
});

test('concurrent detail and recommendation requests keep their explicit contexts after awaits', async () => {
  const detailContext = Object.freeze({name: 'detail'});
  const recommendationContext = Object.freeze({name: 'recommendation'});
  const seen = [];
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  const {source} = loadSource(async (request, context) => {
    seen.push({url: request.url, context});
    await gate;
    return request.url.endsWith('/recommendation') ? {comics: []} : {comic: comic()};
  });
  const detail = source.getComic({comicId}, detailContext);
  const recommendations = source.getRecommendations({comicId}, recommendationContext);
  await new Promise(setImmediate);
  assert.equal(seen.length, 3, 'independent hooks and detail subrequests remain concurrent');
  for (const {url, context} of seen) {
    assert.equal(context, url.endsWith('/recommendation') ? recommendationContext : detailContext);
  }
  release();
  await Promise.all([detail, recommendations]);
});

test('recommendation failures propagate independently and retries do not reload details', async () => {
  let fail = true;
  const {source, requests} = loadSource(({url}) => {
    if (!url.endsWith('/recommendation')) throw new Error('Unexpected mandatory data request');
    if (fail) { const error = new Error('Unavailable'); error.code = 'networkError'; throw error; }
    return {comics: []};
  });
  await assert.rejects(source.getRecommendations({comicId}), {code: 'networkError'});
  fail = false;
  assert.equal((await source.getRecommendations({comicId})).items.length, 0);
  assert.equal(requests.length, 2);
});

for (const count of [0, 17, undefined, -1, "12", 1.5]) {
  test(`detail exposes validated comment count (${count}) without a display metadata field`, async () => {
    const { source } = loadSource(({ url }) => url.endsWith("/recommendation")
      ? { comics: [comic({ commentsCount: count })] }
      : { comic: comic({ commentsCount: count, _creator: { name: "Uploader" } }) });
    const result = JSON.parse(JSON.stringify(await source.getComic({ comicId })));
    assert.equal(result.commentCount, Number.isSafeInteger(count) && count >= 0 ? count : null);
    const recommended = await source.getRecommendations({comicId});
    assert.equal(recommended.items[0].commentCount, result.commentCount);
    assert.equal(result.related, undefined);
    assert.equal(result.chapters.length, 1);
    assert.equal(result.tags, undefined);
    assert.equal(result.fields.pages.items[0].text, "42P");
    assert.equal(result.likesCount, 12);
    assert.equal(result.isLiked, false);
    assert.equal(result.fields.likes, undefined);
    for (const id of ["pages", "uploader"]) {
      assert.equal(result.fields[id].state, "value");
      assert.equal(result.fields[id].items[0].query, undefined);
      assert.equal(result.fields[id].items[0].target, undefined);
    }
    assert.deepEqual(["author", "categories", "content"].flatMap(id => result.fields[id].items.map(item => item.text)),
      ["Fixture author", "Category", "Content tag"]);
  });
}

for (const isLiked of [true, false]) {
  test(`Picacg toggles like once and reads back state ${isLiked}`, async () => {
    const {source, requests} = loadSource(request => {
      if (request.url.endsWith("/like")) {
        assert.equal(request.method, "POST");
        assert.equal(request.body, "{}");
        return {action: isLiked ? "like" : "unlike"};
      }
      assert.equal(request.url.endsWith("/" + comicId), true);
      return {comic: comic({isLiked, likesCount: isLiked ? 13 : 12})};
    });
    const result = await source.setLike({comicId, isLiked});
    assert.equal(result.isLiked, isLiked);
    assert.equal(result.likesCount, isLiked ? 13 : 12);
    assert.equal(requests.length, 2);
  });
}

test("Picacg like requires login before making a request", async () => {
  const {source, requests} = loadSource(() => { throw new Error("must not request"); }, false);
  await assert.rejects(source.setLike({comicId, isLiked: true}), {code: "loginRequired"});
  assert.equal(requests.length, 0);
});

test("Picacg failed toggle is never replayed", async () => {
  const {source, requests} = loadSource(() => { throw new Error("network failed"); });
  await assert.rejects(source.setLike({comicId, isLiked: true}), /network failed/);
  assert.equal(requests.length, 1);
});

test("Picacg details expose account like state separately from metadata", async () => {
  const {source} = loadSource(({url}) => url.endsWith("/recommendation")
    ? {comics: []} : {comic: comic({isLiked: true, likesCount: 0})});
  const result = await source.getComic({comicId});
  assert.equal(result.isLiked, true);
  assert.equal(result.likesCount, 0);
  assert.equal(source.display.fields.likes, undefined);
});

test("list builders expose stats without detail requests; search cannot obtain pages", async () => {
  const { source, requests } = loadSource(({url}) => ({ comics: { pages: 1, docs: [comic(url.includes("advanced-search") ? {pagesCount: undefined} : {})] } }));
  const results = [
    await source.getList({ target: { kind: "latest" }, page: 1 }),
    await source.search({ query: "fixture", page: 1 }),
    await source.getFavoriteComics({ folderId: "favorites", page: 1 }),
  ];
  for (const [index, result] of results.entries()) {
    assert.equal(result.items[0].fields.pages.state, index === 1 ? "unavailable" : "value");
    if (index !== 1) assert.equal(result.items[0].fields.pages.items[0].text, "42P");
    assert.equal(result.items[0].fields.likes, undefined);
    assert.equal(result.items[0].isLiked, undefined);
  }
  assert.equal(requests.length, 3);
  const unpaged = loadSource(() => ({ comics: [comic()] }));
  for (const target of [{ kind: "random" }, { kind: "ranking", period: "H24" }]) {
    const result = await unpaged.source.getList({ target, page: 1 });
    assert.equal(result.items[0].fields.pages.items[0].text, "42P");
  }
});

test("translation team is detail-only and authors have subtitle placement", async () => {
  const fixture = comic({ chineseTeam: "Fixture team" });
  const { source } = loadSource(({ url }) => {
    if (url.endsWith("/recommendation") || url.endsWith("/random") || url.includes("/leaderboard"))
      return { comics: [fixture] };
    if (url.endsWith("/" + comicId)) return { comic: fixture };
    return { comics: { pages: 1, docs: [url.includes("advanced-search") ? {...fixture, pagesCount: undefined} : fixture] } };
  });
  const detail = JSON.parse(JSON.stringify(await source.getComic({ comicId })));
  assert.deepEqual(detail.fields.team, {state: "value", items: [{text: "Fixture team", query: "Fixture team"}]});
  assert.deepEqual(Array.from(source.display.list.subtitle), ["author"]);
  assert.equal(source.display.fields.author.role, "author");
  assert.ok(source.display.detail.includes("team"));
  assert.ok(!Object.values(source.display.list).flat().includes("team"));
  const snapshots = [...(await source.getRecommendations({comicId})).items];
  for (const target of [{kind: "latest"}, {kind: "random"}, {kind: "ranking", period: "H24"}])
    snapshots.push(...(await source.getList({target, page: 1})).items);
  snapshots.push(...(await source.search({query: "fixture", page: 1})).items);
  snapshots.push(...(await source.getFavoriteComics({folderId: "favorites", page: 1})).items);
  for (const snapshot of JSON.parse(JSON.stringify(snapshots))) {
    assert.equal(snapshot.fields.team.state, "unavailable");
    assert.deepEqual(snapshot.fields.author.items[0].target, {kind: "category", param: "a", name: "Fixture author"});
    assert.deepEqual(["categories", "content"].flatMap(id => snapshot.fields[id].items.map(item => item.text)), ["Category", "Content tag"]);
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
  const { source, requests } = loadSource(({url}) => url.includes('/eps?') ? {
    eps: { pages: 1001, docs: [] },
  } : {comic: comic()});
  await assert.rejects(source.getComic({ comicId }), {
    code: "limitExceeded",
  });
  assert.equal(requests.filter(request => request.url.includes('/eps?')).length, 1);
});

test("chapter directory remains sorted by original episode order", async () => {
  const { source } = loadSource(({ url }) => url.includes('/eps?') ? {
    eps: {
      pages: 2,
      docs: [{ order: url.endsWith("1") ? 7 : 2, title: "Episode" }],
    },
  } : {comic: comic()});
  const result = await source.getComic({ comicId });
  assert.deepEqual(
    Array.from(result.chapters, (item) => item.id),
    ["2", "7"],
  );
});


test("detail pages then a search endpoint without pages stays response-local", async () => {
  let pages = 42;
  const {source} = loadSource(({url}) => {
    if (url.endsWith("/recommendation")) return {comics: []};
    if (url.includes("advanced-search")) return {comics: {pages: 1, docs: [comic({pagesCount: undefined})]}};
    return {comic: comic({pagesCount: pages})};
  });
  const detail = await source.getComic({comicId});
  const search = await source.search({query: "fixture", page: 1});
  assert.equal(detail.fields.pages.items[0].text, "42P");
  assert.equal(search.items[0].fields.pages.state, "unavailable");
  assert.equal(search.items[0].fields.pages.reason, "notProvidedByEndpoint");
  assert.ok(!Object.prototype.hasOwnProperty.call(search.items[0].fields.pages, "items"));
  // Canonical ingestion and request-sequence retention are reader-domain responsibilities.
  pages = 43;
  assert.equal((await source.getComic({comicId})).fields.pages.items[0].text, "43P");
  assert.equal(detail.fields.pages.items[0].text, "42P");
});

for (const value of [0, undefined, null]) {
  test(`Picacg numeric formatter distinguishes zero and unavailable (${value})`, async () => {
    const {source} = loadSource(({url}) => url.endsWith("/recommendation") ? {comics: []} : {comic: comic({pagesCount: value, likesCount: value})});
    const result = await source.getComic({comicId});
    assert.equal(result.fields.pages.state, value === 0 ? "value" : "unavailable");
    assert.equal(result.likesCount, value ?? null);
    assert.equal(result.fields.likes, undefined);
    if (value === 0) {
      assert.equal(result.fields.pages.items[0].text, "0P");
      assert.equal(result.likesCount, 0);
    }
  });
}

test("Picacg explicit empty content is distinct from absent properties", async () => {
  for (const [properties, state] of [[{author: "", tags: [], categories: [], chineseTeam: ""}, "empty"], [{author: undefined, tags: undefined, categories: undefined}, "unavailable"]]) {
    const {source} = loadSource(({url}) => url.endsWith("/recommendation") ? {comics: []} : {comic: comic(properties)});
    const result = await source.getComic({comicId});
    for (const id of ["author", "categories", "content"]) assert.equal(result.fields[id].state, state);
    if (state === "empty") assert.deepEqual(JSON.parse(JSON.stringify(result.fields.team)), {state: "empty"});
  }
});

for (const properties of [{pagesCount: -1}, {pagesCount: "invalid"}, {likesCount: 1.5}, {author: {}}, {tags: {}}, {categories: [1]}]) {
  test(`Picacg malformed data fails instead of clearing or hiding a field: ${JSON.stringify(properties)}`, async () => {
    const {source} = loadSource(({url}) => url.endsWith("/recommendation") ? {comics: []} : {comic: comic(properties)});
    await assert.rejects(source.getComic({comicId}), {code: "invalidData"});
  });
}

test("Picacg comments tolerate blank content, missing user/name, and malformed avatar", async () => {
  const commentIds = ["1", "2", "3", "4"].map(n => n.repeat(24));
  const {source} = loadSource(() => ({
    comments: {
      pages: 2,
      docs: [
        {
          _id: commentIds[0],
          content: "   \n ",
          _user: { name: "Reader", avatar: { fileServer: "https://images.example", path: "a.jpg" } },
          created_at: "2026-01-01T00:00:00.000Z",
          commentsCount: 3,
        },
        {
          _id: commentIds[1],
          content: "Normal comment",
          _user: { name: "   ", avatar: { fileServer: "", path: "" } },
        },
        {
          _id: commentIds[2],
          content: "Orphaned user comment",
          _user: null,
        },
        {
          _id: commentIds[3],
          content: null,
          _user: { name: "Another" },
        },
      ],
    },
  }));
  const result = await source.getComments({ comicId, page: 1 });
  assert.equal(result.totalPages, 2);
  assert.equal(result.items.length, 4);
  assert.deepEqual(JSON.parse(JSON.stringify(result.items[0])), {
    id: commentIds[0],
    author: "Reader",
    content: "（空评论）",
    avatarUrl: "https://images.example/static/a.jpg",
    createdAt: "2026-01-01T00:00:00.000Z",
    replyCount: 3,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result.items[1])), {
    id: commentIds[1],
    author: "匿名",
    content: "Normal comment",
    replyCount: 0,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result.items[2])), {
    id: commentIds[2],
    author: "匿名",
    content: "Orphaned user comment",
    replyCount: 0,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result.items[3])), {
    id: commentIds[3],
    author: "Another",
    content: "（空评论）",
    replyCount: 0,
  });
  const replies = await source.getCommentReplies({ comicId, commentId: commentIds[0], page: 1 });
  assert.equal(replies.items.length, 4);
});
