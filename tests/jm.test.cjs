const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function loadSource(respond, initialStorage = [], options = {}) {
  let source;
  const storage = new Map(initialStorage);
  const secrets = new Map(options.secrets || []);
  let cookies = (options.cookies || []).slice();
  runInNewContext(readFileSync(`${__dirname}/../sources/jm.js`, "utf8"), {
    defineSource(value) { source = validateSource(value); },
    oho: {
      Error: class extends Error {
        constructor(code, message) { super(message); this.code = code; }
      },
      settings: { async get() { return undefined; } },
      storage: {
        async get(key) { return storage.get(key); },
        async set(key, value) { storage.set(key, value); },
        async remove(key) { storage.delete(key); },
      },
      ...(options.secrets || options.cookies
        ? {
            secrets: {
              async get(key) { return secrets.get(key); },
              async set(key, value) { secrets.set(key, value); },
              async remove(key) { secrets.delete(key); },
            },
            cookies: {
              async get() { return cookies; },
              async clear() { cookies = []; },
            },
          }
        : {}),
      crypto: {
        async encode(text, encoding = "utf8") { return Buffer.from(text, encoding); },
        async decode(bytes, encoding = "utf8") { return Buffer.from(bytes).toString(encoding); },
        async md5(bytes) { return crypto.createHash("md5").update(bytes).digest(); },
        async aesEcbDecrypt({ bytes, key }) {
          const decipher = crypto.createDecipheriv("aes-256-ecb", key, null);
          return Buffer.concat([decipher.update(bytes), decipher.final()]);
        },
      },
      http: {
        async request({ url, headers, body }) {
          const time = headers.tokenparam.split(",")[0];
          const data = respond(new URL(url), body);
          if (data && typeof data === "object" && Object.prototype.hasOwnProperty.call(data, "__rawEnvelope")) {
            return { status: 200, body: JSON.stringify(data.__rawEnvelope) };
          }
          const key = crypto.createHash("md5").update(time + "185Hcomic3PAPP7R").digest("hex");
          const cipher = crypto.createCipheriv("aes-256-ecb", Buffer.from(key), null);
          const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
          return { status: 200, body: JSON.stringify({ code: 200, data: encrypted.toString("base64") }) };
        },
      },
    },
  });
  return source;
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test('detail includes sorted chapters and overlapping recommendations share one album read', async () => {
  let requests = 0;
  const source = loadSource(url => {
    assert.equal(url.pathname, '/album'); requests++;
    return {id: '123', name: 'Comic', series: [{id: '125', name: 'Second', sort: 2}, {id: '124', name: 'First', sort: 1}],
      related_list: [{id: '456', name: 'Related'}]};
  });
  const [detail, recommendations] = await Promise.all([
    source.getComic({comicId: '123'}), source.getRecommendations({comicId: '123'}),
  ]);
  assert.equal(requests, 1);
  assert.deepEqual(plain(detail.chapters).map(chapter => chapter.id), ['124', '125']);
  assert.equal(detail.related, undefined);
  assert.equal(source.getChapters, undefined);
  assert.equal(recommendations.items[0].id, '456');
  await source.getComic({comicId: '123'});
  assert.equal(requests, 2, 'Completed album reads must not become a detail cache');
});

for (const value of [0, 12, "1.2万"]) {
  test(`detail formats numeric and website counters without losing ${value}`, async () => {
    const source = loadSource(url => {
      assert.equal(url.pathname, "/album");
      return {id: "123", name: "Fixture", total_views: value, likes: value};
    });
    const comic = await source.getComic({comicId: "123"});
    assert.equal(comic.fields.views.items[0].text, String(value));
    assert.equal(comic.likesCount, typeof value === "number" ? value : null);
    assert.equal(comic.isLiked, false);
    assert.equal(comic.fields.likes, undefined);
    assert.equal(source.display.fields.likes, undefined);
  });
}

test("JM likes once and returns confirmed state", async () => {
  const requests = [];
  const source = loadSource((url, body) => {
    requests.push(url.pathname);
    if (url.pathname === "/like") {
      assert.equal(body, "id=123");
      return {code: 200, status: "ok"};
    }
    assert.equal(url.pathname, "/album");
    return {liked: "1", likes: "13"};
  }, [["uid", "7"]]);
  assert.deepEqual(plain(await source.setLike({comicId: "123", isLiked: true})),
    {isLiked: true, likesCount: 13});
  assert.deepEqual(requests, ["/like", "/album"]);
});

test("JM rejects unlike without submitting a request", async () => {
  const source = loadSource(() => { throw new Error("must not request"); }, [["uid", "7"]]);
  await assert.rejects(source.setLike({comicId: "123", isLiked: false}), {code: "unsupported"});
});

test("JM like requires login without submitting a request", async () => {
  const source = loadSource(() => { throw new Error("must not request"); });
  await assert.rejects(source.setLike({comicId: "123", isLiked: true}), {code: "loginRequired"});
});

test("JM rejected like is not replayed or treated as success", async () => {
  let requests = 0;
  const source = loadSource(url => {
    requests++;
    assert.equal(url.pathname, "/like");
    return {code: 200, status: "error", msg: "Rejected"};
  }, [["uid", "7"]]);
  await assert.rejects(source.setLike({comicId: "123", isLiked: true}), {code: "requestFailed"});
  assert.equal(requests, 1);
});

test("JM details expose current account like state", async () => {
  const source = loadSource(() => ({id: "123", name: "Comic", liked: "1", likes: "0"}));
  const result = await source.getComic({comicId: "123"});
  assert.equal(result.isLiked, true);
  assert.equal(result.canUnlike, false);
  assert.equal(result.likesCount, 0);
});

test("home preserves each section's navigation type", async () => {
  const source = loadSource((url) => {
    assert.equal(url.pathname + url.search, "/promote?page=0");
    return [
      { id: "29", title: "Recommendations", type: "promote", slug: "", content: [] },
      { id: 999, title: "Korean comics", type: "category_id", slug: "hanman", content: [] },
      { id: 1000, title: "Other comics", type: "category_id", slug: "another", content: [] },
      { id: 998, title: "Translations", type: "not_in_category_id", slug: "禁漫漢化組", content: [] },
      { id: 1001, type: "library", content: [] },
      { id: 1002, type: "novels", content: [] },
    ];
  });
  const home = await source.getHome();
  assert.deepEqual(plain(home.sections.map((section) => section.more)), [
    { kind: "promote", id: "29", title: "Recommendations" },
    { kind: "category", id: "hanman", title: "Korean comics" },
    { kind: "category", id: "another", title: "Other comics" },
    { kind: "search", query: "禁漫漢化組", title: "Translations" },
  ]);
});

test("promoted lists use zero-based API pages and 27-item totals without sort filters", async () => {
  const source = loadSource((url) => {
    assert.equal(url.pathname, "/promote_list");
    assert.equal(url.searchParams.get("id"), "30");
    assert.equal(url.searchParams.has("o"), false);
    const page = url.searchParams.get("page");
    if (page === "0") return { total: "220", list: [{ id: "1485993", name: "First recommendation" }] };
    if (page === "8") return { total: "220", list: [{ id: "612847", name: "Last recommendations" }] };
    throw new Error(`Unexpected page: ${page}`);
  });
  const target = { kind: "promote", id: "30" };
  assert.deepEqual(plain(await source.getListFilters({ target })), []);
  const first = await source.getList({ target, page: 1 });
  assert.equal(first.items[0].id, "1485993");
  assert.equal(first.items[0].title, "First recommendation");
  assert.equal(first.totalPages, 9);
  const last = await source.getList({ target, page: 9 });
  assert.equal(last.items[0].id, "612847");
  assert.equal(last.totalPages, 9);
});

for (const slug of ["hanman", "another"]) {
  test(`home category ${slug} keeps its slug and selected sort`, async () => {
    const source = loadSource((url) => {
      if (url.pathname === "/promote")
        return [{ id: 999, title: "Category", type: "category_id", slug, content: [] }];
      assert.equal(url.pathname + url.search, `/categories/filter?o=mv&c=${slug}&page=2`);
      return { total: 81, content: [{ id: "123", name: "Category comic" }] };
    });
    const { sections } = await source.getHome();
    const result = await source.getList({ target: sections[0].more, page: 2, filters: { sort: "mv" } });
    assert.equal(result.items[0].title, "Category comic");
    assert.equal(result.totalPages, 2);
  });
}

test("home translation sections search by slug rather than synthetic section ID", async () => {
  const source = loadSource((url) => {
    if (url.pathname === "/promote")
      return [{ id: 998, title: "Translations", type: "not_in_category_id", slug: "禁漫漢化組", content: [] }];
    assert.equal(url.pathname, "/search");
    assert.equal(url.searchParams.get("search_query"), "禁漫漢化組");
    assert.equal(url.searchParams.get("o"), "mv");
    const page = url.searchParams.get("page");
    assert.ok(page === null || page === "2");
    return { total: 81, content: [{ id: page === null ? "123" : "456", name: "Translation" }] };
  });
  const { sections } = await source.getHome();
  const target = sections[0].more;
  const first = await source.getList({ target, page: 1, filters: { sort: "mv" } });
  const second = await source.getList({ target, page: 2, filters: { sort: "mv" } });
  const search = await source.search({ query: "禁漫漢化組", page: 1, filters: { sort: "mv" } });
  assert.deepEqual(plain(first), plain(search));
  assert.equal(first.items[0].id, "123");
  assert.equal(second.items[0].id, "456");
  assert.equal(second.totalPages, 2);
});

test("default favorite placement permits adding but not folder deletion", async () => {
  const source = loadSource(() => ({folder_list: [{FID: 7, name: "Folder"}]}), [["uid", "42"]]);
  const folders = await source.getFavoriteFolders();
  assert.deepEqual(plain(folders[0]), {id: "0", name: "全部", capabilities: ["add", "remove"]});
  await assert.rejects(source.deleteFavoriteFolder({folderId: "0"}), {code: "invalidData"});
});

for (const folderId of ["0", "7"]) {
  test(`presence add to ${folderId} uses only writes without preflight or verification reads`, async () => {
    const writes = [];
    const source = loadSource((url, body) => {
      writes.push([url.pathname, body]);
      if (url.pathname === "/favorite") return {status: "ok", type: "add"};
      assert.equal(url.pathname, "/favorite_folder");
      return {status: "ok"};
    }, [["uid", "42"]]);
    assert.equal(source.favorites.state, "presence");
    await source.setFavorite({comicId: "123", folderId});
    assert.deepEqual(writes, [
      ["/favorite", "aid=123"],
      ...folderId === "0" ? [] : [["/favorite_folder", "type=move&folder_id=7&aid=123"]],
    ]);
  });
}

test("presence cancellation is one write without any folder lookup", async () => {
  const requests = [];
  const source = loadSource((url, body) => {
    requests.push([url.pathname, body]);
    return {status: "ok", type: "remove"};
  }, [["uid", "42"]]);
  await source.setFavorite({comicId: "123", folderId: null});
  assert.deepEqual(requests, [["/favorite", "aid=123"]]);
});

for (const type of ["remove", "edit", undefined]) {
  test(`mismatched add response ${type} fails without readback or replay`, async () => {
    let count = 0;
    const source = loadSource(url => {
      count++;
      assert.equal(url.pathname, "/favorite");
      return {status: "ok", type};
    }, [["uid", "42"]]);
    await assert.rejects(source.setFavorite({comicId: "123", folderId: "7"}), {code: "outcomeUnknown"});
    assert.equal(count, 1);
  });
}

test("favorite state preserves unknown folder membership without scanning lists", async () => {
  const source = loadSource(url => {
    assert.equal(url.pathname, "/album");
    return {is_favorite: "1"};
  }, [["uid", "42"]]);
  assert.deepEqual(plain(await source.getFavoriteStates({comicIds: ["123"]})), [
    {comicId: "123", isFavorited: true, folderIds: null},
  ]);
});

test("unknown home section types do not fabricate category navigation", async () => {
  const source = loadSource(() => [{ id: 123, title: "Unknown", type: "unknown", content: [] }]);
  const { sections } = await source.getHome();
  assert.equal(sections.length, 1);
  assert.equal(sections[0].more, null);
});

test("daily check-in confirms empty-array /daily_chk response via /daily readback", async () => {
  const requests = [];
  let signed = false;
  const source = loadSource((url, body) => {
    requests.push([url.pathname, body]);
    if (url.pathname === "/daily") {
      assert.equal(url.searchParams.get("user_id"), "42");
      return {
        daily_id: 74,
        record: [[
          { date: "28", signed: false, bonus: false },
          { date: "29", signed, bonus: true },
          { date: "30", signed: null, bonus: false },
        ]],
      };
    }
    assert.equal(url.pathname, "/daily_chk");
    assert.equal(body, "user_id=42&daily_id=74");
    signed = true;
    return { __rawEnvelope: { code: 200, data: [] } };
  }, [["uid", "42"]]);
  assert.deepEqual(plain(await source.onAction({ key: "dailyCheckIn" })), { message: "签到成功" });
  assert.deepEqual(requests, [
    ["/daily", undefined],
    ["/daily_chk", "user_id=42&daily_id=74"],
    ["/daily", undefined],
  ]);
  assert.deepEqual(plain(await source.onAction({ key: "dailyCheckIn" })), { message: "今天已经签到" });
  assert.equal(requests.length, 3);
});

test("daily check-in rejects unconfirmed empty-array /daily_chk when /daily stays unsigned", async () => {
  const requests = [];
  const source = loadSource((url, body) => {
    requests.push(url.pathname);
    if (url.pathname === "/daily") {
      return {
        daily_id: 74,
        record: [[
          { date: "29", signed: false, bonus: true },
          { date: "30", signed: null, bonus: false },
        ]],
      };
    }
    assert.equal(url.pathname, "/daily_chk");
    assert.equal(body, "user_id=42&daily_id=74");
    return { __rawEnvelope: { code: 200, data: [] } };
  }, [["uid", "42"]]);
  await assert.rejects(source.onAction({ key: "dailyCheckIn" }), { code: "outcomeUnknown" });
  assert.deepEqual(requests, ["/daily", "/daily_chk", "/daily"]);
});

test("daily check-in short-circuits when /daily already shows today signed", async () => {
  const requests = [];
  const source = loadSource((url) => {
    requests.push(url.pathname);
    assert.equal(url.pathname, "/daily");
    return {
      daily_id: 74,
      record: [[
        { date: "29", signed: true, bonus: true },
        { date: "30", signed: null, bonus: false },
      ]],
    };
  }, [["uid", "42"]]);
  assert.deepEqual(plain(await source.onAction({ key: "dailyCheckIn" })), { message: "今天已经签到" });
  assert.deepEqual(requests, ["/daily"]);
});

test("non-checkin endpoints still reject empty-array data", async () => {
  const source = loadSource(() => ({ __rawEnvelope: { code: 200, data: [] } }));
  await assert.rejects(source.getComic({ comicId: "123" }), { code: "requestFailed" });
});

test("daily check-in re-authenticates when active domain has no cookies", async () => {
  const requests = [];
  let authed = false;
  let signed = false;
  const source = loadSource(
    (url, body) => {
      requests.push(url.pathname);
      if (url.pathname === "/login") {
        authed = true;
        return { uid: "42" };
      }
      if (url.pathname === "/daily") {
        return {
          daily_id: 75,
          record: [[{ date: "06", signed, bonus: false }]],
        };
      }
      assert.equal(url.pathname, "/daily_chk");
      assert.equal(body, "user_id=42&daily_id=75");
      if (authed) {
        signed = true;
        return { msg: "Jcoin:10 EXP:10" };
      }
      return { __rawEnvelope: { code: 200, data: [] } };
    },
    [["uid", "42"]],
    {
      secrets: [["credentials", { uid: "42", username: "u", password: "p" }]],
      cookies: [],
    },
  );
  assert.deepEqual(plain(await source.onAction({ key: "dailyCheckIn" })), {
    message: "Jcoin:10 EXP:10",
  });
  assert.deepEqual(requests, ["/login", "/daily", "/daily_chk"]);
});

test("daily check-in refreshes expired session and retries when /daily stays unsigned", async () => {
  const requests = [];
  let authed = false;
  let signed = false;
  const source = loadSource(
    (url) => {
      requests.push(url.pathname);
      if (url.pathname === "/login") {
        authed = true;
        return { uid: "42" };
      }
      if (url.pathname === "/daily") {
        return {
          daily_id: 75,
          record: [[{ date: "06", signed, bonus: false }]],
        };
      }
      assert.equal(url.pathname, "/daily_chk");
      if (authed) signed = true;
      return { __rawEnvelope: { code: 200, data: [] } };
    },
    [["uid", "42"]],
    {
      secrets: [["credentials", { uid: "42", username: "u", password: "p" }]],
      cookies: [{ name: "AVS", value: "stale" }],
    },
  );
  assert.deepEqual(plain(await source.onAction({ key: "dailyCheckIn" })), {
    message: "签到成功",
  });
  assert.deepEqual(requests, ["/daily", "/daily_chk", "/daily", "/login", "/daily_chk", "/daily"]);
});
