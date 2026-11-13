const { validateSource } = require("./display-harness.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function imageFixture(url, mpv = false, count = null) {
  let source;
  const calls = [];
  runInNewContext(readFileSync(`${__dirname}/../sources/ehentai.js`, "utf8"), {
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
      cookies: {
        async get() {
          return [];
        },
        async set() {},
      },
      http: {
        async request(request) {
          calls.push(request);
          const body = request.body
            ? mpv
              ? { i: url, s: "alternate" }
              : { i3: "image", i6: "nl('alternate')" }
            : request.url.includes("/g/")
              ? "gallery"
              : mpv
                ? 'var mpvkey = "mpv"; var imagelist = [{"k":"first"},{"k":"second"}];'
                : 'var showkey = "show";';
          return { status: 200, url: request.url, body };
        },
      },
      html: {
        async select(html, selector) {
          if (count !== null) {
            if (selector === "#gn") return [{ text: "Gallery" }];
            if (selector === "#gdd tr") return [{ html: "count" }];
            if (selector === ".gdt1") return [{ text: "Length:" }];
            if (selector === ".gdt2") return [{ text: `${count} pages` }];
          }
          if (selector.startsWith("#gn, #gdt")) return [{ text: "Content" }];
          if (html === "gallery" && selector.startsWith("#gdt > a"))
            return ["first", "second"].map((key, i) => ({
              attributes: { href: `https://e-hentai.org/s/${key}/1-${i + 1}` },
              html: "thumbnail",
            }));
          if (selector === "img" && html === "thumbnail")
            return [{ attributes: { src: "https://ehgt.org/thumb.jpg" } }];
          if (selector === "img" && html === "image")
            return [{ attributes: { src: url } }];
          return [];
        },
      },
    },
  });
  return { source, calls };
}

test("gallery descriptors accept the page limit and reject overflow without truncation", async () => {
  const { source } = imageFixture("https://ehgt.org/image.jpg", false, 10000);
  const result = await source.getGallery({ comicId: "1/0123456789" });
  assert.equal(result.pages.length, 10000);
  assert.equal(result.pages.at(-1).id, "10000");
  const oversized = imageFixture(
    "https://ehgt.org/image.jpg",
    false,
    10001,
  ).source;
  await assert.rejects(oversized.getGallery({ comicId: "1/0123456789" }), {
    code: "limitExceeded",
  });
});

const args = { comicId: "1/0123456789", pageIndex: 1, page: { id: "2" } };
for (const mpv of [false, true]) {
  for (const url of [
    "http://node.hath.network:12345/h/image.jpg?keystamp=123-abc",
    "https://node.hath.network:443/h/image.jpg",
    "https://ehgt.org/image.jpg",
  ]) {
    test(`${mpv ? "MPV" : "showpage"} accepts image transport URL ${url}`, async () => {
      const { source, calls } = imageFixture(url, mpv);
      const request = await source.resolveImage(args);
      assert.equal(request.url, url);
      assert.equal(request.headers.Referer, "https://e-hentai.org/");
      const retry = await source.onImageError({ ...args, request, attempt: 1 });
      assert.equal(retry.url, url);
      assert.equal(calls.at(-1).body.nl, "alternate");
    });
  }
}

for (const url of [
  "http://user:password@node.hath.network:12345/image.jpg",
  "http://node.hath.network:65536/image.jpg",
  "http://node.hath.network:0/image.jpg",
  "ftp://node.hath.network/image.jpg",
  "//node.hath.network/image.jpg",
  "http://node.hath.network/invalid path.jpg",
  "http://node.hath.network\\@evil.example/image.jpg",
]) {
  test(`rejects unsafe image URL ${url}`, async () => {
    const { source } = imageFixture(url);
    await assert.rejects(
      source.resolveImage(args),
      (error) => error.code === "invalidData",
    );
  });
}

for (const [file, code] of [
  ["509.gif", "quotaExceeded"],
  ["sadpanda.jpg", "permissionDenied"],
]) {
  test(`recognizes HTTP placeholders: ${file}`, async () => {
    const { source } = imageFixture(`http://node.hath.network:12345/${file}`);
    await assert.rejects(
      source.resolveImage(args),
      (error) => error.code === code,
    );
  });
}
