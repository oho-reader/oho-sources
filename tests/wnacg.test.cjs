const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function loadSource(series, thumbnails = null, host = {}) {
  let source;
  runInNewContext(readFileSync(`${__dirname}/../sources/wnacg.js`, "utf8"), {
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
          return key === "domain0" ? "https://wnacg.com" : null;
        },
      },
      storage: {
        async get() {
          return null;
        },
      },
      http: {
        async request({ url }) {
          const page = /photos-index-page-(\d+)/.exec(url)?.[1] || "1";
          return { status: 200, body: `fixture-${page}` };
        },
      },
      html: {
        async select(html, selector) {
          if (thumbnails) {
            const page = Number(html.replace("fixture-", ""));
            if (selector === "li.gallary_item") {
              return (thumbnails[page - 1] || []).map((label) => ({
                html: `thumb:${label}`,
              }));
            }
            if (selector === "div.pic_box.tb > a > img") {
              return [
                {
                  attributes: {
                    src: `//images.example/${html}.jpg`,
                    alt: html,
                  },
                },
              ];
            }
            if (selector === "span.name")
              return [{ text: html.replace("thumb:", "") }];
            if (
              selector ===
              "div.f_left.paginator a, div.f_left.paginator .thispage"
            ) {
              return [{ text: String(thumbnails.length), attributes: {} }];
            }
          }
          const nodes = {
            "div.userwrap > h2": [{ text: "Test comic" }],
            "#sr_pub": series ? [{ text: "Series" }] : [],
            "a[data-chid]": series ? [{ text: "Chapter", attributes: {"data-chid": "2"} }] : [],
            "div.asTBcell.uwconn > label": [
              { text: "分類：同人誌" },
              { text: `${series ? "章節" : "頁數"}：42` },
            ],
            "div.asTBcell.uwconn a.tagshow": [{ text: "Sample genre" }],
            "div.asTBcell.uwuinfo > a > p": [{ text: "Sample uploader" }],
            "div.grid div.gallary_wrap > ul.cc > li": [{ html: "card" }],
            "div.pic_box > a": [
              { attributes: { href: "/photos-index-aid-1.html" } },
            ],
            "div.info > div.title > a": [{ text: "Test comic" }],
          };
          return nodes[selector] || [];
        },
      },
      ...host,
    },
  });
  return source;
}

test('series detail collects all directory pages without re-fetching the first page', async () => {
  const requests = [];
  const source = loadSource(true, null, {
    http: {async request({url}) {
      requests.push(url);
      return {status: 200, body: /photos-index-page-(\d+)/.exec(url)[1]};
    }},
    html: {async select(html, selector) {
      if (selector === 'div.userwrap > h2') return [{text: 'Series'}];
      if (selector === '#sr_pub') return [{text: 'Series'}];
      if (selector === 'div.f_left.paginator a, div.f_left.paginator .thispage') return [{text: '2', attributes: {}}];
      if (selector === 'a[data-chid]') return (html === '1' ? ['10', '20'] : ['20', '30']).map(id => ({text: 'Chapter ' + id, attributes: {'data-chid': id}}));
      return [];
    }},
  });
  const detail = await source.getComic({comicId: '1'});
  assert.deepEqual(JSON.parse(JSON.stringify(detail.chapters)).map(chapter => chapter.id), ['10', '20', '30']);
  assert.equal(requests.length, 2);
  assert.equal(source.getChapters, undefined);
  assert.equal(detail.readingMode, 'chapters');
});

function favoriteSource(respond) {
  const requests = [];
  const source = loadSource(false, null, {
    storage: {
      async get(key) {
        return key === "account" ? { base: "https://wnacg.com" } : null;
      },
    },
    http: {
      async request(request) {
        requests.push(request);
        return respond(request);
      },
    },
  });
  return { source, requests };
}

test("WNACG additions make exactly one POST per comic with no bookshelf scans", async () => {
  const { source, requests } = favoriteSource(() => ({
    status: 200,
    body: JSON.stringify({ ret: true, html: "Saved" }),
  }));
  assert.equal(
    await source.addFavorite({ folderId: "7", comicIds: ["12", "34", "12"] }),
    null,
  );
  assert.deepEqual(
    requests.map(({ url, method, body }) => ({ url, method, body })),
    [
      {
        url: "https://wnacg.com/users-save_fav-id-12.html",
        method: "POST",
        body: "favc_id=7",
      },
      {
        url: "https://wnacg.com/users-save_fav-id-34.html",
        method: "POST",
        body: "favc_id=7",
      },
    ],
  );
});

test("WNACG accepts repeated explicit additions without pre-reading membership", async () => {
  const {source, requests} = favoriteSource(() => ({status: 200, body: '{"ret":true}'}));
  await source.addFavorite({folderId: "7", comicIds: ["12"]});
  await source.addFavorite({folderId: "7", comicIds: ["12"]});
  assert.equal(requests.length, 2);
  assert.ok(requests.every(request => request.method === "POST"));
});

test("WNACG deletes only selected record IDs without scanning or verifying shelves", async () => {
  const {source, requests} = favoriteSource(() => ({status: 200, body: '{"ret":true}'}));
  assert.equal(source.removeFavorite, undefined);
  await source.removeFavoriteRecords({folderId: "7", favoriteIds: ["901", "903"]});
  assert.deepEqual(requests.map(request => new URL(request.url).pathname), [
    "/users-fav_del-id-901.html", "/users-fav_del-id-903.html",
  ]);
});

test("WNACG validates all selected record IDs before deleting", async () => {
  const {source, requests} = favoriteSource(() => { throw new Error("Unexpected request"); });
  await assert.rejects(source.removeFavoriteRecords({folderId: "7", favoriteIds: ["901", "bad"]}), {code: "invalidData"});
  assert.equal(requests.length, 0);
});

test("WNACG shelf parsing preserves duplicate comics with separate favorite IDs", async () => {
  const requests = [];
  const source = loadSource(false, null, {
    storage: { async get() { return {base: "https://wnacg.com"}; } },
    http: {async request(request) { requests.push(request); return {status: 200, body: "shelf"}; }},
    html: {async select(html, selector) {
      if (selector === "div.asTB") return [{html: "901"}, {html: "902"}];
      if (selector === "div.box_cel.u_listcon > p.l_title > a")
        return [{text: "Same comic", attributes: {href: "/photos-index-aid-12.html"}}];
      if (selector === "div.box_cel.u_listcon > p.alopt > a")
        return [{attributes: {onclick: `del('/users-fav_del-id-${html}.html')`}}];
      return [];
    }},
  });
  const page = await source.getFavoriteComics({folderId: "7", page: 1});
  assert.deepEqual(page.items.map(item => item.id).join(","), "12,12");
  assert.deepEqual(page.items.map(item => item.favoriteId).join(","), "901,902");
  assert.equal(requests.length, 1);
});

test("WNACG validates the entire add batch before writing", async () => {
  const { source, requests } = favoriteSource(() => {
    throw new Error("Unexpected request");
  });
  await assert.rejects(
    source.addFavorite({ folderId: "7", comicIds: ["12", "bad-id"] }),
    { code: "invalidData" },
  );
  assert.equal(requests.length, 0);
});

test("WNACG additions reject explicit business failures without retries or scans", async () => {
  for (const body of [
    { ret: false, html: "Internal server error" },
    { success: 0 },
    { status: false },
    { ret: true, error: "Internal server error" },
  ]) {
    const { source, requests } = favoriteSource(() => ({
      status: 200,
      body: JSON.stringify(body),
    }));
    await assert.rejects(
      source.addFavorite({ folderId: "7", comicIds: ["12"] }),
      (error) => {
        assert.equal(error.code, "requestFailed");
        assert.ok(!error.message.includes("Internal server error"));
        return true;
      },
    );
    assert.equal(requests.length, 1);
  }
});

test("WNACG ambiguous successful HTTP responses remain unknown without verification scans", async () => {
  for (const body of [
    "",
    "<html>Saved?</html>",
    "{}",
    "null",
    "[]",
    '{"ret":"true"}',
  ]) {
    const { source, requests } = favoriteSource(() => ({ status: 200, body }));
    await assert.rejects(
      source.addFavorite({ folderId: "7", comicIds: ["12"] }),
      { code: "outcomeUnknown" },
    );
    assert.equal(requests.length, 1);
  }
});

test("WNACG a lost write response stops the batch and never retries", async () => {
  const { source, requests } = favoriteSource(() => {
    throw Object.assign(new Error("Connection lost"), { code: "timeout" });
  });
  await assert.rejects(
    source.addFavorite({ folderId: "7", comicIds: ["12", "34"] }),
    { code: "outcomeUnknown" },
  );
  assert.equal(requests.length, 1);
});

test("WNACG expired sessions are reported rather than treated as successful additions", async () => {
  const { source, requests } = favoriteSource(() => ({
    status: 200,
    body: '<form id="login_form"></form>',
  }));
  await assert.rejects(
    source.addFavorite({ folderId: "7", comicIds: ["12"] }),
    { code: "loginRequired" },
  );
  assert.equal(requests.length, 1);
});

test("WNACG thumbnails follow reading order, not zero-based or arbitrary filenames", async () => {
  for (const labels of [
    ["00", "01", "02"],
    ["1", "2", "3"],
    ["cover", "scan-9", "scan-20"],
  ]) {
    const source = loadSource(false, [labels.slice(0, 2), labels.slice(2)]);
    const first = await source.getThumbnails({ comicId: "46735" });
    assert.deepEqual(
      Array.from(first.items, (item) => item.pageIndex),
      [0, 1],
    );
    assert.deepEqual(
      Array.from(first.items, (item) => item.id),
      ["1", "2"],
    );
    assert.ok(first.nextCursor);
    const second = await source.getThumbnails({
      comicId: "46735",
      cursor: first.nextCursor,
    });
    assert.deepEqual(
      Array.from(second.items, (item) => item.pageIndex),
      [2],
    );
    assert.equal(second.items[0].id, "3");
    assert.equal(second.nextCursor, null);
  }
});

test("WNACG can return an empty thumbnail list", async () => {
  const result = await loadSource(false, [[]]).getThumbnails({
    comicId: "46735",
  });
  assert.equal(result.items.length, 0);
  assert.equal(result.nextCursor, null);
});

for (const series of [false, true]) {
  test(`WNACG ${series ? "chapter" : "page"} counts have informational fields independent of content`, async () => {
    const source = loadSource(series);
    const list = await source.getList({
      target: { kind: "category", path: "/albums.html" },
      page: 1,
    });
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].tags, undefined);

    const detail = await source.getComic({ comicId: "1" });
    const count = detail.fields[series ? "chapters" : "pages"];
    assert.equal(count.items[0].text, "42");
    assert.equal(count.items[0].query, undefined);
    assert.equal(count.items[0].target, undefined);
    assert.equal(detail.fields.uploader.state, "value");
    const cached = JSON.parse(JSON.stringify(detail));
    assert.deepEqual(["category", "content"].flatMap(id => cached.fields[id].items.map(item => item.text)), ["同人誌", "Sample genre"]);
  });
}

function readingSource(makeUrls) {
  const requests = [];
  const source = loadSource(false, null, {
    http: {
      async request({ url }) {
        const id = /photos-gallery-aid-(\d+)/.exec(url)?.[1];
        assert.ok(id);
        requests.push(id);
        return {
          status: 200,
          body:
            "var imglist = [" +
            makeUrls(id)
              .map((url) => `{url:${JSON.stringify(url)}}`)
              .join(",") +
            "];",
        };
      },
    },
  });
  return { source, requests };
}

test("WNACG cache evicts by descriptor memory, not only gallery count", async () => {
  const { source, requests } = readingSource((id) =>
    Array.from(
      { length: 1000 },
      (_, i) => `https://images.example/${"x".repeat(500)}/${id}/${i}.jpg`,
    ),
  );
  for (const comicId of ["1", "1", "2", "3", "4", "1"]) {
    const result = await source.resolveImage({ comicId, pageIndex: 0 });
    assert.ok(result.url.endsWith(`/${comicId}/0.jpg`));
  }
  assert.equal(requests.filter((id) => id === "1").length, 2);
});

test("WNACG rejects excessive image lists and permits retry after failure", async () => {
  let oversized = true;
  const { source, requests } = readingSource(() =>
    oversized
      ? Array.from(
          { length: 10001 },
          (_, i) => `https://images.example/${i}.jpg`,
        )
      : ["https://images.example/recovered.jpg"],
  );
  await assert.rejects(source.resolveImage({ comicId: "1", pageIndex: 0 }), {
    code: "limitExceeded",
  });
  oversized = false;
  assert.equal(
    (await source.resolveImage({ comicId: "1", pageIndex: 0 })).url,
    "https://images.example/recovered.jpg",
  );
  assert.equal(requests.length, 2);
});

test("WNACG skips empty HTML fragments without calling host html.select", async () => {
  const selectCalls = [];
  const source = loadSource(false, null, {
    html: {
      async select(html, selector) {
        selectCalls.push({ html, selector });
        if (typeof html !== "string" || !html.trim()) {
          throw new Error("invalidData: html must be a non-empty string");
        }
        if (selector === "#sr_pub") return [];
        if (selector === "li.gallary_item") {
          return [{ html: "" }, { html: "   " }, { html: "thumb:ok" }];
        }
        if (selector === "div.pic_box.tb > a > img") {
          return [{ attributes: { src: "//images.example/1.jpg" } }];
        }
        return [];
      },
    },
  });
  const result = await source.getThumbnails({ comicId: "46735" });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].pageIndex, 0);
  assert.equal(result.items[0].image.url, "https://images.example/1.jpg");
  assert.ok(selectCalls.every((call) => call.html.trim().length > 0));
});

test("WNACG reports malformed detail instead of host html error on empty response", async () => {
  const source = loadSource(false, null, {
    http: {
      async request() {
        return { status: 200, body: "" };
      },
    },
    html: {
      async select(html) {
        if (typeof html !== "string" || !html.trim()) {
          throw new Error("invalidData: html must be a non-empty string");
        }
        return [];
      },
    },
  });
  await assert.rejects(source.getComic({ comicId: "46735" }), {
    code: "invalidData",
    message: "漫画详情格式异常",
  });
});

test("WNACG falls back to mobile detail template when desktop detail returns empty body", async () => {
  const seenUAs = [];
  const source = loadSource(false, null, {
    http: {
      async request({ url, headers }) {
        seenUAs.push(headers["User-Agent"] || "");
        if (url.includes("photos-gallery-aid-")) {
          return { status: 200, body: 'var imglist = [{url:"//img.example/1.jpg"}];' };
        }
        if (/Windows NT/.test(headers["User-Agent"] || "")) {
          return { status: 200, body: "" };
        }
        return { status: 200, body: "mobile-gallery" };
      },
    },
    html: {
      async select(html, selector) {
        if (html !== "mobile-gallery") return [];
        const nodes = {
          "#comicName": [{ text: "Mobile Comic" }],
          'div.Introduct_Sub a[href*="albums-index-cate-"]': [{ text: "單行本／日語" }],
          "div.Introduct_Sub span.date": [{ text: "164P · 收藏 35" }],
          "#mo-tags-wrap a.dv-tag": [{ text: "標籤A" }],
          "div.Introduct_Sub a.introName": [{ text: "uploader1" }],
          "div.dv-desc-text": [{ text: "暫無簡介" }],
          "#Cover > img": [{ attributes: { src: "////t4.example/cover.webp" } }],
        };
        return nodes[selector] || [];
      },
    },
  });
  const detail = await source.getComic({ comicId: "417004" });
  assert.equal(detail.title, "Mobile Comic");
  assert.equal(detail.readingMode, "gallery");
  assert.equal(detail.coverUrl, "https://t4.example/cover.webp");
  assert.equal(detail.description, null);
  assert.equal(detail.fields.pages.items[0].text, "164P");
  assert.equal(detail.fields.category.items[0].text, "單行本／日語");
  assert.equal(detail.fields.content.items[0].text, "標籤A");
  assert.equal(detail.fields.uploader.items[0].text, "uploader1");
  assert.ok(seenUAs.some((ua) => /iPhone/.test(ua)));

  const gallery = await source.getGallery({ comicId: "417004" });
  assert.equal(gallery.title, "Mobile Comic");
  assert.equal(gallery.pages.length, 1);
});

test("WNACG mobile fallback collects paginated series chapters", async () => {
  const chapterRequests = [];
  const source = loadSource(true, null, {
    http: {
      async request({ url, headers }) {
        if (url.includes("act=chapters")) {
          chapterRequests.push(url);
          return {
            status: 200,
            body: JSON.stringify({
              code: 0,
              page: 2,
              total: 3,
              list: [{ id: 300, idx: 3, name: "第三話標題" }],
            }),
          };
        }
        if (/Windows NT/.test(headers["User-Agent"] || "")) {
          return { status: 200, body: "" };
        }
        return { status: 200, body: "mobile-series" };
      },
    },
    html: {
      async select(html, selector) {
        if (html === "li-1") return [{ attributes: { title: "第1話《第一話》" } }];
        if (html === "li-2") return [{ attributes: { title: "第2話《第二話》" } }];
        if (html !== "mobile-series") return [];
        const nodes = {
          "#comicName": [{ text: "Mobile Series" }],
          "#dv-ch-list": [{ text: "chapters" }],
          "#dv-ch-more": [{ attributes: { "data-total": "3", "data-limit": "2" } }],
          "#dv-ch-list > li[data-chid]": [
            { attributes: { "data-chid": "100" }, text: "第 1 話", html: "li-1" },
            { attributes: { "data-chid": "200" }, text: "第 2 話", html: "li-2" },
          ],
          'div.Introduct_Sub a[href*="albums-index-cate-"]': [{ text: "同人誌／漢化" }],
          "div.Introduct_Sub span.date": [{ text: "3 話 · 收藏 99" }],
        };
        return nodes[selector] || [];
      },
    },
  });
  const detail = await source.getComic({ comicId: "416940" });
  assert.equal(detail.title, "Mobile Series");
  assert.equal(detail.readingMode, "chapters");
  assert.equal(detail.fields.chapters.items[0].text, "3 話");
  assert.deepEqual(
    JSON.parse(JSON.stringify(detail.chapters)).map((c) => [c.id, c.title, c.order]),
    [
      ["100", "第1話《第一話》", 1],
      ["200", "第2話《第二話》", 2],
      ["300", "第3話《第三話標題》", 3],
    ],
  );
  assert.equal(chapterRequests.length, 1);
});
