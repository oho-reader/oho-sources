/* @oho-source
{
  "id": "ehentai",
  "name": "ehentai",
  "version": "0.1.0",
  "apiVersion": 1,
  "description": "EH/EX gallery adapter; no content supplied"
}
*/
/// <reference path="../oho.js" />

// Site configuration
const EH = "https://e-hentai.org";
const EX = "https://exhentai.org";
const FORUM = "https://forums.e-hentai.org";
const cookieNames = ["ipb_member_id", "ipb_pass_hash", "igneous", "star"];
// EH exclusion bitmap is NOT the visual category order in the reference.
const categories = {
  Misc: 1,
  Doujinshi: 2,
  Manga: 4,
  ArtistCG: 8,
  GameCG: 16,
  ImageSet: 32,
  Cosplay: 64,
  AsianPorn: 128,
  NonH: 256,
  Western: 512,
};
/** @type {Setting[]} */
const settings = [
  {
    key: "domain",
    type: "dropdown",
    label: "域名",
    default: EH,
    options: [
      { value: EH, label: "e-hentai.org" },
      { value: EX, label: "exhentai.org" },
    ],
  },
  {
    key: "cookieLogin",
    type: "button",
    label: "登录",
    role: "login",
    loggedIn: false,
    form: [...cookieNames, "webLogin"],
  },
  ...cookieNames.map((key) => ({
    key,
    type: "textfield",
    label: key + (["ipb_member_id", "ipb_pass_hash"].includes(key) ? "（必填）" : "（选填）"),
    secret: true,
  })),
  { key: "webLogin", type: "button", label: "通过 WebView 登录", icon: "login" },
  { key: "logout", type: "button", label: "注销", role: "logout" },
];
/** @type {Filter[]} */
const filters = [
  {
    key: "categories",
    type: "multiselect",
    label: "分类",
    default: Object.keys(categories),
    options: Object.keys(categories).map((value) => ({ value, label: value })),
  },
  {
    key: "minRating",
    type: "dropdown",
    label: "最低评分",
    default: "none",
    options: [
      { value: "none", label: "不限" },
      ...["0", "1", "2", "3", "4", "5"].map((value) => ({ value, label: value })),
    ],
  },
  {
    key: "language",
    type: "dropdown",
    label: "语言",
    default: "none",
    options: [
      { value: "none", label: "不限" },
      { value: "chinese", label: "中文" },
      { value: "english", label: "英文" },
      { value: "japanese", label: "日文" },
    ],
  },
];
// Session-scoped thumbnail and image-key caches
let cacheScope = "";
let accountHashScope = null;
let accountHashValue = "";
const batches = new Map();
const keys = new Map();
// Validation, requests and HTML parsing
function fail(code, message) {
  throw new oho.Error(code, message);
}
function clearCache() {
  batches.clear();
  keys.clear();
  cacheScope = "";
}
function bounded(map, key, value) {
  map.delete(key);
  map.set(key, value);
  while (map.size > 8) map.delete(map.keys().next().value);
}
function https(url) {
  if (typeof url !== "string" || /[\s\\\u0000-\u001f\u007f]/.test(url))
    fail("invalidData", "不安全的 URL");
  const m = /^https:\/\/([a-z0-9.-]+)(\/[^#]*)?$/i.exec(url);
  if (!m || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(m[1]))
    fail("invalidData", "仅允许无账号信息的 HTTPS URL");
  return { host: m[1].toLowerCase(), path: m[2] || "/" };
}
function siteUrl(url, base) {
  if (url && url[0] === "/" && url[1] !== "/") url = base + url;
  const u = https(url);
  if (!["e-hentai.org", "exhentai.org"].includes(u.host)) fail("invalidData", "非可信画廊链接");
  return url;
}
function identity(value) {
  const m = /^([1-9]\d*)\/([a-f0-9]{10})$/.exec(value || "");
  if (!m || !Number.isSafeInteger(Number(m[1]))) fail("invalidData", "需要完整 gid/token");
  return { id: value, gid: Number(m[1]), token: m[2] };
}
function inputId(value) {
  if (typeof value !== "string") return null;
  value = value.trim();
  if (/^[1-9]\d*\/[a-f0-9]{10}$/.test(value)) return value;
  const m = /^https:\/\/(?:e-hentai\.org|exhentai\.org)\/g\/([1-9]\d*)\/([a-f0-9]{10})\/?$/.exec(
    value,
  );
  return m ? m[1] + "/" + m[2] : null;
}
function query(url) {
  const out = Object.create(null);
  const q = url.split("?")[1] || "";
  for (const pair of q.split("&")) {
    if (!pair) continue;
    const p = pair.split("=");
    if (p.length !== 2) fail("invalidData", "无效查询参数");
    const k = decodeURIComponent(p[0]);
    if (Object.prototype.hasOwnProperty.call(out, k)) fail("invalidData", "重复查询参数");
    out[k] = decodeURIComponent(p[1].replace(/\+/g, " "));
  }
  return out;
}
function makeUrl(base, path, params) {
  return (
    base +
    path +
    (Object.keys(params).length
      ? "?" +
        Object.keys(params)
          .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(params[k]))
          .join("&")
      : "")
  );
}
async function session() {
  const base = (await oho.settings.get("domain")) || EH;
  if (![EH, EX].includes(base)) fail("invalidData", "未知站点");
  const cookies = await oho.cookies.get(base + "/");
  const scope =
    base +
    "|" +
    cookies
      .filter((c) => cookieNames.includes(c.name))
      .map((c) => c.name + "=" + c.value)
      .sort()
      .join("|");
  if (cacheScope !== scope) {
    clearCache();
    cacheScope = scope;
  }
  if (!cookies.some((c) => c.name === "nw" && c.value === "1")) {
    await oho.cookies.set(base + "/", [
      { name: "nw", value: "1", path: "/", secure: true, httpOnly: false },
    ]);
  }
  return { base, ua: await oho.storage.get("authUA") };
}
// Only trusted error fields or a dedicated error document reach this classifier.
// Never search serialized API responses, user HTML, or ordinary image URLs.
function inspectError(message) {
  const text = message.replace(/\s+/g, " ").trim();
  if (
    /^(?:you have |you have exceeded |exceeded |image viewing limit|(?:image|viewing) quota|quota |insufficient (?:credits|GP))/i.test(
      text,
    ) &&
    /(?:limit|quota|credits|GP|exceeded)/i.test(text)
  )
    fail("quotaExceeded", "图片额度已耗尽");
  if (
    /^(?:your IP(?: address)? (?:has been |is )?(?:temporarily )?banned|temporarily banned)/i.test(
      text,
    )
  )
    fail("ipBanned", "站点已封禁当前 IP");
  if (/^Just a moment\s+cf-chl-[\w-]+$/i.test(text)) fail("verificationRequired", "需要站点验证");
  if (
    /^(?:not logged in|(?:you are |you are currently )?not logged in|please log in|invalid.*(?:cookie|login))/i.test(
      text,
    )
  )
    fail("loginRequired", "登录无效，请重新登录");
  if (
    /^(?:sadpanda|(?:you do )?not have permission|(?:this )?gallery is unavailable|access denied)/i.test(
      text,
    )
  )
    fail("permissionDenied", "账号无访问权限");
}
function inspectPlaceholder(url) {
  // H@H body images can use HTTP and explicit ports. Keep gallery/API
  // requests on the stricter HTTPS validator; never rewrite signed image URLs.
  if (typeof url !== "string" || /[\s\\\u0000-\u001f\u007f]/.test(url))
    fail("invalidData", "不安全的图片 URL");
  const m = /^https?:\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?(\/[^#]*)?$/i.exec(url);
  if (
    !m ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(m[1]) ||
    (m[2] !== undefined && (Number(m[2]) < 1 || Number(m[2]) > 65535))
  )
    fail("invalidData", "仅允许无账号信息的 HTTP(S) 图片 URL");
  const path = (m[3] || "/").split("?")[0];
  if (/\/sadpanda\.(?:gif|png|jpg)$/i.test(path)) fail("permissionDenied", "账号无访问权限");
  if (/\/509\.(?:gif|png|jpg)$/i.test(path)) fail("quotaExceeded", "站点返回额度占位图");
}
async function inspect(body, status) {
  if (body && typeof body === "object" && typeof body.error === "string") inspectError(body.error);
  if (typeof body === "string" && body.trim()) {
    // These containers identify content pages, where all text is untrusted.
    const content = await first(
      body,
      "#gn, #gdt, #taglist, table.itg, div.gl1t, div.c1, #userlinks, #ipbwrapper, #nb, #searchbox",
    );
    if (!content) {
      const title = await text(body, "title");
      const challenge = await first(
        body,
        '#challenge-form, #challenge-running, #cf-challenge-running, script[src^="/cdn-cgi/challenge-platform/"]',
      );
      if (challenge || /^Just a moment(?:\.\.\.)?$/i.test(title))
        fail("verificationRequired", "需要站点验证");
      const documentBody =
        (await first(body, "body"))?.html ?? body.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "");
      inspectError(await plain(documentBody));
      for (const image of await select(documentBody, "img[src]")) {
        const src = image.attributes.src;
        // Error documents can use site-relative assets; do not let unrelated
        // image URLs mask the document's HTTP status with a URL-validation error.
        if (/^https:\/\//i.test(src)) inspectPlaceholder(src);
        else if (/^\/(?!\/)/.test(src)) inspectPlaceholder(EH + src);
      }
    }
  }
  if (status === 401) fail("loginRequired", "登录无效，请重新登录");
  if (status === 403) fail("permissionDenied", "账号无访问权限");
  if (status < 200 || status >= 300)
    fail(status === 404 ? "notFound" : "requestFailed", "站点 HTTP " + status);
  if (typeof body === "string" && !body.trim())
    fail("permissionDenied", "站点返回空内容，可能无 EX 权限");
}
async function request(url, options = {}, diagnostic) {
  https(url);
  const ua = await oho.storage.get("authUA");
  const r = await oho.http.request({
    url,
    timeoutMs: 6000,
    ...options,
    headers: {
      Referer: (url.startsWith(FORUM) ? FORUM : url.startsWith(EX) ? EX : EH) + "/",
      ...(ua ? { "User-Agent": ua } : {}),
      ...options.headers,
    },
  }, diagnostic);
  if (r.url) {
    const final = https(r.url);
    const initial = https(url);
    if (final.host !== initial.host) fail("verificationRequired", "站点重定向至其他域名");
  }
  await inspect(r.body, r.status);
  return r.body;
}
async function select(html, css) {
  if (typeof html !== "string") fail("invalidData", "HTML 必须是文本");
  if (!html.trim()) return [];
  // The host parses a document, not a context-aware DOM fragment. Bare td/tr
  // innerHtml would lose table nodes under HTML5 parsing rules.
  if (/^\s*<(?:td|th)\b/i.test(html)) html = "<table><tbody><tr>" + html + "</tr></tbody></table>";
  else if (/^\s*<tr\b/i.test(html)) html = "<table><tbody>" + html + "</tbody></table>";
  return oho.html.select(html, css);
}
async function first(html, css) {
  return (await select(html, css))[0];
}
async function text(html, css) {
  return (await first(html, css))?.text?.trim() || "";
}
async function plain(html) {
  html = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  return await text("<body>" + html + "</body>", "body");
}
function quoted(ns, name) {
  return ns + ':"' + name.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '$"';
}
function tag(ns, name) {
  const compatible = [
    "female",
    "male",
    "mixed",
    "other",
    "language",
    "artist",
    "group",
    "parody",
    "character",
    "cosplayer",
    "reclass",
  ].includes(ns);
  return {
    text: ns === "language" ? name.replace(/^[a-z]/, c => c.toUpperCase()) : name,
    query: quoted(ns, name),
    ...(compatible ? { translation: { namespace: ns, name } } : {}),
  };
}
async function fieldsFromTags(html) {
  const result = {};
  const ids = {artist: "author", group: "team", character: "characters", language: "language", parody: "parody", female: "female", male: "male", mixed: "mixed", other: "other", cosplayer: "cosplayer", reclass: "reclass", temp: "temp"};
  const seen = new Set();
  for (const n of await select(html, "[title], #taglist a")) {
    let raw = n.attributes.title;
    if (!raw && n.attributes.id?.startsWith("ta_")) {
      const ns = n.attributes.id.slice(3).split(":")[0];
      raw = ns + ":" + n.text.trim();
    }
    if (!raw) continue;
    const m = /^([a-z]+):(.+)$/.exec(raw);
    if (m && m[2].trim() && !seen.has(raw)) {
      seen.add(raw);
      const id = ids[m[1]];
      if (!id) continue;
      if (!result[id]) result[id] = {state: "value", items: []};
      result[id].items.push(tag(m[1], m[2].trim()));
    }
  }
  return result;
}
async function rating(html) {
  const label = await text(html, "#rating_label");
  const m = /(?:Average:|Rating:)\s*([0-5](?:\.\d+)?)/i.exec(label);
  if (m) {
    const value = Number(m[1]);
    if (value > 5) return undefined;
    const c = await text(html, "#rating_count");
    return { value, max: 5, ...(/^\d+$/.test(c) ? { count: Number(c) } : {}) };
  }
  const node = await first(html, ".ir");
  const pos = /background-position\s*:\s*(-?\d+)px\s+(-?\d+)px/.exec(node?.attributes.style || "");
  if (pos) {
    const value = 5 - Math.abs(Number(pos[1])) / 16 - (Number(pos[2]) === -21 ? 0.5 : 0);
    if (value >= 0 && value <= 5) return { value, max: 5 };
  }
}
function cssImage(style) {
  return /url\(\s*["']?(https:\/\/[^\s)"']+)["']?\s*\)/i.exec(style || "")?.[1];
}
async function parseComic(html, id, detail = false) {
  const [title, image, fields, stars] = await Promise.all([
    text(html, detail ? "#gn" : ".glink"),
    first(html, "img"),
    fieldsFromTags(html),
    rating(html),
  ]);
  const fallback =
    detail || title
      ? ""
      : (await select(html, "a")).find((a) => inputId(a.attributes.href) === id)?.text?.trim();
  if (!(title || fallback)) fail("invalidData", "画廊标题缺失");
  let cover = image?.attributes["data-src"] || image?.attributes.src;
  if (detail) cover = cssImage((await first(html, "#gd1 div"))?.attributes.style) || cover;
  if (cover && !cover.startsWith("data:")) https(cover);
  else cover = undefined;
  const result = {
    id,
    title: title || fallback,
    readingMode: "gallery",

  };
  const setText = (id, value) => {
    if (value) fields[id] = {state: "value", items: [{text: value}]};
  };
  const languages = (fields.language?.items || []).filter(
    item => !["translated", "rewrite"].includes(item.translation?.name),
  );
  if (cover) result.coverUrl = cover;
  if (detail) {
    const [subtitle, category, uploader, gddRows] = await Promise.all([
      text(html, "#gj"),
      text(html, "#gdc .cs, #gdc .cn"),
      text(html, "#gdn a"),
      select(html, "#gdd tr"),
    ]);
    result.detailSubtitle = subtitle && subtitle !== result.title ? subtitle : null;
    if (result.detailSubtitle) setText("originalTitle", result.detailSubtitle);
    if (stars) fields.rating = {state: "value", items: [stars]};
    setText("category", category);
    setText("uploader", uploader);
    const ids = {posted: "posted", length: "pages", favorited: "favorites"};
    const rowPairs = await Promise.all(
      gddRows.map((row) => Promise.all([text(row.html, ".gdt1"), text(row.html, ".gdt2")])),
    );
    for (const [rawLabel, value] of rowPairs) {
      const label = rawLabel.replace(/:$/, "").toLowerCase();
      if (!value) continue;
      const id = ids[label];
      if (id === "pages") {
        const count = /^([\d,]+)\s+pages?$/i.exec(value);
        if (count) setText(id, count[1].replace(/,/g, "") + "P");
      } else if (id) setText(id, value);
      else if (label === "language" && !languages.length)
        fields.language = {state: "value", items: [tag("language", value)]};
    }
    result.description = null;
  } else {
    const [postedPrimary, postedPop, divs] = await Promise.all([
      text(html, '[id^="posted_"]'),
      text(html, '[id^="postedpop_"]'),
      select(html, "div"),
    ]);
    const posted = postedPrimary || postedPop;
    const length = divs
      .map((node) => /^([\d,]+)\s+pages?$/i.exec(node.text.trim()))
      .find((match) => match && Number.isSafeInteger(Number(match[1].replace(/,/g, ""))));
    const pages = length ? Number(length[1].replace(/,/g, "")) + "P" : null;
    setText("posted", posted);
    setText("pages", pages);
    if (stars) fields.rating = {state: "value", items: [stars]};
  }
  result.fields = packDisplayFields(detail ? "getComic" : "getList", fields);
  return result;
}
async function galleryHtml(comicId, base, diagnostic) {
  identity(comicId);
  return request(base + "/g/" + comicId + "/", { headers: { Referer: base + "/" } }, diagnostic);
}
// List navigation: cursors and seek anchors share the full request context.
function contextToken(context, url) {
  return JSON.stringify({ v: 1, context, url });
}
function validateReadUrl(url, base, path, initial, extras) {
  siteUrl(url, base);
  if (https(url).host !== https(base).host || url.split("?")[0] !== base + path)
    fail("invalidData", "分页域名或路径不匹配");
  const params = query(url);
  for (const key of Object.keys(params))
    if (!Object.prototype.hasOwnProperty.call(initial, key) && !extras.includes(key))
      fail("invalidData", "非法分页参数");
  for (const key of Object.keys(initial))
    if (String(params[key]) !== String(initial[key])) fail("invalidData", "分页条件不匹配");
  for (const key of extras)
    if (params[key] !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(params[key]))
      fail("invalidData", "非法分页值");
  return url;
}
function nextReadUrl(url, base, path, params, extras) {
  url = siteUrl(url, base);
  const supplied = query(url);
  // EH drops default/empty filters from its generated links. Restore only
  // missing parameters; a conflicting supplied value is never overwritten.
  const merged = { ...params, ...supplied };
  return validateReadUrl(
    makeUrl(base, https(url).path.split("?")[0], merged),
    base,
    path,
    params,
    extras,
  );
}
function cursorUrl(cursor, context, base, path, params, extras) {
  if (cursor == null) return makeUrl(base, path, params);
  let t;
  try {
    t = JSON.parse(cursor);
  } catch (_) {
    fail("invalidData", "分页 cursor 损坏");
  }
  if (
    !t ||
    typeof t !== "object" ||
    Array.isArray(t) ||
    t.v !== 1 ||
    t.context !== context ||
    typeof t.url !== "string"
  )
    fail("invalidData", "分页 cursor 与当前请求不匹配");
  return validateReadUrl(t.url, base, path, params, extras);
}
async function matchesRanking(html, comic, values) {
  if (
    values.categories !== undefined &&
    values.categories.length !== Object.keys(categories).length
  ) {
    const label = (await text(html, ".cn, .cs")).replace(/[\s-]/g, "").toLowerCase();
    if (!values.categories.some((value) => value.toLowerCase() === label)) return false;
  }
  const comicRating =
    comic.fields?.rating?.state === "value" ? comic.fields.rating.items?.[0] : undefined;
  if (
    values.minRating &&
    values.minRating !== "none" &&
    (typeof comicRating?.value !== "number" || comicRating.value < Number(values.minRating))
  )
    return false;
  const languageItems =
    comic.fields?.language?.state === "value" ? comic.fields.language.items : [];
  if (
    values.language &&
    values.language !== "none" &&
    !languageItems.some(
      (item) =>
        (item.translation?.name || item.text || "").toLowerCase() ===
        String(values.language).toLowerCase(),
    )
  )
    return false;
  return true;
}
// Protocol: https://e-hentai.org/z/0381/ehg_index.c.js, update_jump_mode.
// Prev seeks newer, Next seeks older. Never infer directions from page numbers.
function seekUrl(seek, context, base, path, params, extras) {
  let anchor;
  try {
    anchor = JSON.parse(seek.anchor);
  } catch (_) {
    fail("invalidData", "定位锚点损坏");
  }
  if (
    !anchor ||
    anchor.v !== 1 ||
    anchor.context !== context ||
    !["newer", "older"].includes(seek.direction)
  )
    fail("invalidData", "定位上下文或方向不匹配");
  validateReadUrl(anchor.url, base, path, params, extras);
  const link = seek.direction === "newer" ? anchor.prev : anchor.next;
  if (typeof link !== "string" || !link) fail("invalidData", "当前位置不支持此方向");
  validateReadUrl(link, base, path, params, extras);
  const values = query(link);
  delete values.jump;
  delete values.seek;
  const key = seek.direction === "newer" ? "prev" : "next";
  delete values[key === "prev" ? "next" : "prev"];
  if (!/^[1-9]\d*$/.test(values[key] || "")) fail("invalidData", "定位链接缺少方向锚点");
  if (seek.kind === "timeOffset") {
    const suffix = { day: "d", week: "w", month: "m", year: "y" }[seek.unit];
    if (!suffix || !Number.isSafeInteger(seek.value) || seek.value < 1)
      fail("invalidData", "无效时间偏移");
    values.jump = String(seek.value) + suffix;
  } else if (seek.kind === "date") {
    if (typeof seek.value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(seek.value))
      fail("invalidData", "无效定位日期");
    const date = new Date(seek.value + "T00:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== seek.value)
      fail("invalidData", "无效定位日期");
    values.seek = seek.value;
  } else if (seek.kind === "identifier") {
    if (
      typeof seek.value !== "string" ||
      !/^[1-9]\d*$/.test(seek.value) ||
      !Number.isSafeInteger(Number(seek.value)) ||
      Number(seek.value) >= Number.MAX_SAFE_INTEGER
    )
      fail("invalidData", "无效 GID");
    values[key] = String(Number(seek.value) + (key === "prev" ? -1 : 1));
  } else fail("invalidData", "未知定位方式");
  return validateReadUrl(makeUrl(base, path, values), base, path, params, extras);
}
async function listing({
  base,
  path,
  params,
  context,
  cursor,
  seek = null,
  rank = false,
  rankFilters = {},
  singlePage = false,
}, diagnostic) {
  if (singlePage && (cursor != null || seek != null))
    fail("invalidData", "固定单页列表不支持分页或定位");
  // Account changes invalidate anchors without embedding credentials in tokens.
  if (accountHashScope !== cacheScope) {
    accountHashValue = await oho.crypto.decode(
      await oho.crypto.md5(await oho.crypto.encode(cacheScope)),
      "hex",
    );
    accountHashScope = cacheScope;
  }
  const account = accountHashValue;
  context = JSON.stringify([context, account]);
  const extras = rank ? ["p"] : ["next", "prev", "seek", "jump"];
  if (seek && (cursor != null || rank)) fail("invalidData", "定位与分页请求冲突");
  const url = seek
    ? seekUrl(seek, context, base, path, params, extras)
    : cursorUrl(cursor, context, base, path, params, extras);
  const html = await request(url, {}, diagnostic);
  const rows = await select(html, "table.itg > tbody > tr, div.gl1t");
  const rowLinks = await Promise.all(rows.map((row) => select(row.html, "a")));
  const seen = new Set();
  const candidates = [];
  for (let i = 0; i < rows.length; i++) {
    const a = rowLinks[i].find((n) => inputId(n.attributes.href));
    if (!a) continue;
    const id = inputId(a.attributes.href);
    if (seen.has(id)) continue;
    seen.add(id);
    candidates.push({ row: rows[i], id });
  }
  const parsedItems = await Promise.all(
    candidates.map(async ({ row, id }) => {
      const comic = await parseComic(row.html, id);
      if (rank && !(await matchesRanking(row.html, comic, rankFilters))) return null;
      return comic;
    }),
  );
  const items = parsedItems.filter(Boolean);
  if (singlePage) return { items, singlePage: true, nextCursor: null };
  let next = (await first(html, "#dnext"))?.attributes.href;
  let prev = (await first(html, "#dprev"))?.attributes.href;
  if (rank && !next) {
    const current = Number(query(url).p || 0);
    next = (await select(html, ".ptt a, .ptb a"))
      .map((n) => n.attributes.href)
      .find((u) => u && Number(query(u).p) === current + 1);
  }
  if (next) {
    siteUrl(next, base);
    if (https(siteUrl(next, base)).host !== https(base).host) fail("invalidData", "分页跨域");
    next = nextReadUrl(next, base, path, params, extras);
    if (next === url) fail("invalidData", "分页循环");
  }
  if (prev) {
    prev = nextReadUrl(prev, base, path, params, extras);
    if (prev === url) fail("invalidData", "分页循环");
  }
  const navigation = {
    items,
    nextCursor: seen.size && next ? contextToken(context, next) : null,
    prevCursor: seen.size && prev ? contextToken(context, prev) : null,
  };
  if (!rank && (await first(html, "#djumpbox, #ujumpbox"))) {
    const scripts = (await select(html, "script")).map((node) => node.text).join("\n");
    function jumpLink(name, fallback) {
      const match = new RegExp("\\b" + name + '\\s*=\\s*("(?:\\\\.|[^"\\\\])*")').exec(scripts);
      let link = fallback;
      if (match) {
        try {
          link = JSON.parse(match[1]);
        } catch (_) {
          fail("invalidData", "站点定位链接损坏");
        }
      }
      return link ? nextReadUrl(link, base, path, params, extras) : null;
    }
    const newer = jumpLink("prevurl", prev),
      older = jumpLink("nexturl", next);
    const directions = [
      ...(newer ? [{ id: "newer", label: "跳向更新" }] : []),
      ...(older ? [{ id: "older", label: "跳向更早" }] : []),
    ];
    if (directions.length) {
      // Canonicalize the returned window, not the jump/seek request that led
      // here. Reaching the same window by another route keeps the same anchor.
      const firstId = seen.values().next().value;
      const currentUrl = firstId
        ? makeUrl(base, path, { ...params, next: String(identity(firstId).gid + 1) })
        : url;
      navigation.position = JSON.stringify({
        v: 1,
        context,
        url: currentUrl,
        prev: newer,
        next: older,
      });
      const ids = directions.map((d) => d.id);
      navigation.seek = {
        directions,
        types: [
          { kind: "timeOffset", units: ["day", "week", "month", "year"], directions: ids },
          { kind: "date", directions: ids },
          { kind: "identifier", label: "GID", format: "digits", directions: ids },
        ],
      };
    }
  }
  return navigation;
}
function searchParams(queryText, values = {}) {
  let selected = values.categories === undefined ? Object.keys(categories) : values.categories;
  if (
    !Array.isArray(selected) ||
    selected.some((c) => !Object.prototype.hasOwnProperty.call(categories, c)) ||
    new Set(selected).size !== selected.length
  )
    fail("invalidData", "分类必须为有效数组");
  let mask = 1023;
  for (const c of selected) mask &= ~categories[c];
  let q = String(queryText || "").trim();
  if (values.language && values.language !== "none") {
    if (!["chinese", "english", "japanese"].includes(values.language))
      fail("invalidData", "未知语言");
    if (!/(?:^|\s)language:/i.test(q)) q += (q ? " " : "") + quoted("language", values.language);
  }
  const params = { f_search: q, f_cats: mask };
  if (values.minRating !== undefined && values.minRating !== "none") {
    if (!/^[0-5]$/.test(values.minRating)) fail("invalidData", "未知评分");
    params.f_sr = "on";
    params.f_srdd = values.minRating;
  }
  return params;
}
async function detail(comicId, diagnostic) {
  const { base } = await session();
  return { base, html: await galleryHtml(comicId, base, diagnostic) };
}
async function pageCount(html) {
  for (const row of await select(html, "#gdd tr")) {
    if (/Length:/i.test(await text(row.html, ".gdt1"))) {
      const m = /([\d,]+)\s+pages?/i.exec(await text(row.html, ".gdt2"));
      if (m) {
        const count = Number(m[1].replace(/,/g, ""));
        if (count > 10000) fail("limitExceeded", "画廊图片数量过多");
        if (Number.isSafeInteger(count) && count > 0) return count;
      }
    }
  }
  fail("invalidData", "无法确定画廊页数");
}
function imagePage(url, comicId, base) {
  url = siteUrl(url, base);
  const m = /^\/s\/([a-zA-Z0-9]+)\/([1-9]\d*)-([1-9]\d*)$/.exec(https(url).path);
  if (!m || Number(m[2]) !== identity(comicId).gid) fail("invalidData", "图片页身份不匹配");
  return {
    url: base + "/s/" + m[1] + "/" + m[2] + "-" + m[3],
    imgkey: m[1],
    pageIndex: Number(m[3]) - 1,
  };
}
// On-demand image resolution and thumbnail batches
function readBudget(deadline) {
  if (!deadline) return {};
  const remaining = deadline - Date.now();
  if (remaining <= 0) fail("timeout", "图片解析预算耗尽，请重试");
  return { timeoutMs: Math.min(6000, remaining) };
}
async function thumbnailBatch(comicId, base, p = 0, scope = cacheScope, deadline = null, diagnostic) {
  const cacheKey = scope + "|" + base + "|" + comicId + "|" + p;
  const cached = batches.get(cacheKey);
  if (cached && Date.now() - cached.time < 60000) {
    if (diagnostic && cached.context !== diagnostic) await oho.log('Reusing cached thumbnail metadata', diagnostic,
      {related: cached.context, cacheHit: true, comicId});
    return cached.promise;
  }
  const promise = (async () => {
    const html = await request(
      base + "/g/" + comicId + "/" + (p ? "?p=" + p : ""),
      readBudget(deadline),
      diagnostic,
    );
    const entries = [];
    // Current layouts put gt100/gt200 on #gdt itself, with direct anchor children.
    for (const container of await select(
      html,
      "#gdt > a, #gdt .gdtm, #gdt .gdtl, #gdt .gt100, #gdt .gt200",
    )) {
      const a = container.attributes.href ? container : await first(container.html, "a");
      if (!a?.attributes.href) continue;
      const page = imagePage(a.attributes.href, comicId, base);
      const img = await first(container.html, "img");
      let url = img?.attributes["data-src"] || img?.attributes.src;
      let crop;
      if (!url) {
        const nodes = await select(container.html, "[style]");
        const style = nodes.map((n) => n.attributes.style).find((s) => cssImage(s));
        url = cssImage(style);
        const w = /\bwidth\s*:\s*(\d+)px/i.exec(style || "");
        const h = /\bheight\s*:\s*(\d+)px/i.exec(style || "");
        const pos = /(?:background-position\s*:|\))\s*(-?\d+)(?:px)?\s+(-?\d+)(?:px)?/i.exec(
          style || "",
        );
        // Subtract from zero so CSS 0 never becomes JS -0 (a double in the host bridge).
        if (url && w && h && pos) {
          const x = 0 - Number(pos[1]),
            y = 0 - Number(pos[2]);
          if (x < 0 || y < 0 || !Number(w[1]) || !Number(h[1]))
            fail("invalidData", "缩略图裁切无效");
          crop = { x, y, width: Number(w[1]), height: Number(h[1]) };
        }
      }
      if (!url) fail("invalidData", "缩略图地址缺失");
      https(url);
      entries.push({
        ...page,
        image: { url, headers: { Referer: base + "/" }, ...(crop ? { crop } : {}) },
      });
    }
    if (!entries.length) fail("invalidData", "未找到画廊预览，请刷新或检查站点布局");
    const links = [];
    for (const a of await select(html, ".ptt a, .ptb a")) {
      const u = siteUrl(a.attributes.href, base);
      validateReadUrl(u, base, "/g/" + comicId + "/", {}, ["p"]);
      const n = Number(query(u).p || 0);
      if (Number.isInteger(n) && n >= 0) links.push(n);
    }
    const next = links.filter((n) => n > p).sort((a, b) => a - b)[0];
    return { entries, next: next === undefined ? null : next, links };
  })();
  bounded(batches, cacheKey, { time: Date.now(), promise, context: diagnostic });
  try {
    return await promise;
  } catch (e) {
    batches.delete(cacheKey);
    throw e;
  }
}
async function pageKeys(comicId, pageIndex, base, scope, deadline, diagnostic) {
  const firstBatch = await thumbnailBatch(comicId, base, 0, scope, deadline, diagnostic);
  const keyId = scope + "|" + base + "|" + comicId;
  if (!firstBatch.entries.length) fail("invalidData", "画廊没有缩略图");
  let state = keys.get(keyId);
  if (!state || Date.now() - state.time > 60000) {
    const promise = (async () => {
      const html = await request(firstBatch.entries[0].url, readBudget(deadline), diagnostic);
      const showkey = jsValue(html, "showkey");
      const mpvkey = jsValue(html, "mpvkey");
      if (showkey) return { showkey };
      if (mpvkey) {
        const list = jsValue(html, "imagelist");
        if (!Array.isArray(list) || list.some((e) => typeof e.k !== "string"))
          fail("invalidData", "MPV 图片索引损坏");
        return { mpvkey, list };
      }
      fail("invalidData", "图片访问 key 缺失");
    })();
    state = { time: Date.now(), promise, context: diagnostic };
    bounded(keys, keyId, state);
  } else if (diagnostic && state.context !== diagnostic) {
    await oho.log('Reusing cached image access metadata', diagnostic,
      {related: state.context, cacheHit: true, comicId});
  }
  let key;
  try {
    key = await state.promise;
  } catch (e) {
    keys.delete(keyId);
    throw e;
  }
  if (key.mpvkey) {
    if (!key.list[pageIndex]) fail("invalidData", "MPV 页面越界");
    return { ...key, imgkey: key.list[pageIndex].k };
  }
  let entry = firstBatch.entries.find((e) => e.pageIndex === pageIndex);
  if (!entry) {
    const size = firstBatch.entries.length;
    const p = Math.floor(pageIndex / size);
    if (p < 1 || (!firstBatch.links.includes(p) && p > Math.max(0, ...firstBatch.links)))
      fail("invalidData", "缩略图分页无法定位");
    const batch = await thumbnailBatch(comicId, base, p, scope, deadline, diagnostic);
    entry = batch.entries.find((e) => e.pageIndex === pageIndex);
    if (!entry) {
      // A stale first batch may describe the old per-page preference. Rebuild
      // once and verify absolute image-page IDs, never use array offset alone.
      batches.clear();
      const fresh = await thumbnailBatch(comicId, base, 0, scope, deadline, diagnostic);
      entry = fresh.entries.find((e) => e.pageIndex === pageIndex);
      if (!entry && fresh.entries.length) {
        const newP = Math.floor(pageIndex / fresh.entries.length);
        if (newP > 0 && newP <= Math.max(0, ...fresh.links))
          entry = (await thumbnailBatch(comicId, base, newP, scope, deadline, diagnostic)).entries.find(
            (e) => e.pageIndex === pageIndex,
          );
      }
      if (!entry) fail("invalidData", "缩略图分页不一致，无法确认原页位置");
    }
  }
  return { ...key, imgkey: entry.imgkey };
}
// Extract only JSON literals or JS quoted strings; never execute website scripts.
function jsValue(html, name) {
  const m = new RegExp("\\b" + name + "\\s*=\\s*").exec(html);
  if (!m) return null;
  let i = m.index + m[0].length;
  const start = i;
  const quote = html[i];
  if (quote === '"' || quote === "'") {
    let out = "";
    i++;
    while (i < html.length) {
      let c = html[i++];
      if (c === quote) return out;
      if (c === "\\") {
        c = html[i++];
        if (c === "u" || c === "x") {
          const length = c === "u" ? 4 : 2;
          const hex = html.slice(i, i + length);
          if (!new RegExp("^[0-9a-f]{" + length + "}$", "i").test(hex))
            fail("invalidData", "JS 字符串损坏");
          out += String.fromCharCode(parseInt(hex, 16));
          i += length;
        } else out += { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" }[c] || c;
      } else out += c;
    }
    fail("invalidData", "未结束的字符串");
  }
  if (quote === "[" || quote === "{") {
    let depth = 0,
      inside = false,
      escaped = false;
    for (; i < html.length; i++) {
      const c = html[i];
      if (inside) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inside = false;
      } else {
        if (c === '"') inside = true;
        else if (c === "[" || c === "{") depth++;
        else if (c === "]" || c === "}") {
          depth--;
          if (!depth) {
            try {
              return JSON.parse(html.slice(start, i + 1));
            } catch (_) {
              fail("invalidData", "站点 JSON 损坏");
            }
          }
        }
      }
    }
  }
  return null;
}
async function resolve(comicId, pageIndex, page, nl, diagnostic) {
  identity(comicId);
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || page?.id !== String(pageIndex + 1))
    fail("invalidData", "阅读页面不匹配");
  const deadline = Date.now() + 24000;
  const { base } = await session();
  const scope = cacheScope;
  const key = await pageKeys(comicId, pageIndex, base, scope, deadline, diagnostic);
  const body = {
    method: key.mpvkey ? "imagedispatch" : "showpage",
    gid: identity(comicId).gid,
    page: pageIndex + 1,
    imgkey: key.imgkey,
    ...(key.mpvkey ? { mpvkey: key.mpvkey } : { showkey: key.showkey }),
    ...(nl ? { nl } : {}),
  };
  const result = await request((base === EX ? EX : "https://api.e-hentai.org") + "/api.php", {
    method: "POST",
    headers: { "Content-Type": "application/json", Referer: base + "/" },
    body,
    responseType: "json",
    ...readBudget(deadline),
  }, diagnostic);
  if (result.error) {
    if (/key/i.test(result.error)) {
      keys.clear();
      batches.clear();
    }
    fail(/key/i.test(result.error) ? "loginRequired" : "permissionDenied", String(result.error));
  }
  let url, next;
  if (key.mpvkey) {
    url = result.i;
    next = result.s;
  } else {
    url = (await first(result.i3 || "", "img"))?.attributes.src;
    next = /\bnl\(['"]([^'"]+)['"]\)/.exec(result.i6 || "")?.[1];
  }
  if (!url) fail("invalidData", "图片 API 未返回图片");
  inspectPlaceholder(url);
  return {
    url,
    headers: { Referer: base + "/" },
    retryContext: { comicId, pageIndex, nl: typeof next === "string" ? next : null },
  };
}
// Favorites and account authentication
async function favoriteState(comicId, diagnostic) {
  const { html } = await detail(comicId, diagnostic);
  const link = await first(html, "#favoritelink");
  if (!link) return { comicId, isFavorited: null, folderIds: null };
  if (/^Add to Favorites$/i.test(link.text.trim()))
    return { comicId, isFavorited: false, folderIds: [] };
  const fav = await first(html, "#fav");
  let folder;
  const scriptFolder = /\b(?:var\s+)?favcat\s*=\s*["']?([0-9])["']?\s*;/.exec(html);
  if (scriptFolder) folder = scriptFolder[1];
  for (const a of await select(fav?.html || "", "a")) {
    const m = /(?:\?|&)favcat=([0-9])(?:&|$)/.exec(a.attributes.href || "");
    if (m) folder = m[1];
  }
  const styles = [
    fav?.attributes.style,
    ...(await select(fav?.html || "", "[style]")).map((n) => n.attributes.style),
  ];
  if (folder === undefined)
    for (const style of styles) {
      const m = /background-position\s*:\s*0(?:px)?\s+-(\d+)px/i.exec(style || "");
      if (m) {
        const n = (Number(m[1]) - 2) / 19;
        if (Number.isInteger(n) && n >= 0 && n <= 9) folder = String(n);
      }
    }
  if (folder !== undefined) return { comicId, isFavorited: true, folderIds: [folder] };
  if (/Remove from Favorites|Edit Favorites|Favorite Category/i.test(link.text))
    return { comicId, isFavorited: true, folderIds: null };
  return { comicId, isFavorited: null, folderIds: null };
}
function folderId(id, all = false) {
  if ((all && id === "all") || /^[0-9]$/.test(id)) return id;
  fail("invalidData", "无效收藏夹");
}
async function validateAccount(diagnostic) {
  const forum = await request(FORUM + "/", {}, diagnostic);
  const a = await first(forum, "#userlinks p.home b a");
  const m = /(?:\?|&)(?:showuser|u)=([1-9]\d*)/.exec(a?.attributes.href || "");
  if (!a?.text?.trim() || !m) fail("loginRequired", "论坛未确认登录身份");
  const status = { uid: m[1], account: a.text.trim(), eh: false, ex: false, error: "" };
  for (const [key, base] of [
    ["eh", EH],
    ["ex", EX],
  ]) {
    try {
      const html = await request(base + "/", {}, diagnostic);
      if (!(await first(html, "#nb")) || !(await first(html, ".itg, #searchbox, #dms")))
        fail("permissionDenied", "未识别站点访问页面");
      status[key] = true;
    } catch (e) {
      status.error += (status.error ? "; " : "") + key.toUpperCase() + ": " + e.message;
    }
  }
  if (!status.eh) fail("permissionDenied", status.error || "EH 无法访问");
  return status;
}
function cookieValue(value) {
  if (typeof value !== "string" || /[\s;,\u0000-\u001f\u007f]/.test(value) || value.length > 4096)
    fail("invalidData", "Cookie 包含分隔符或控制字符");
  return value;
}
async function login(web, values = {}, diagnostic) {
  let candidate = {},
    ua = null;
  if (web) {
    const auth = await oho.webview.open({
      url: FORUM + "/index.php?act=Login&CODE=00",
      title: "EH 论坛登录，完成后点击完成",
    });
    ua = auth.userAgent || null;
    for (const c of auth.cookies || []) {
      let u;
      try {
        u = https(c.url);
      } catch (_) {
        continue;
      }
      if (
        !["e-hentai.org", "forums.e-hentai.org", "exhentai.org"].includes(u.host) ||
        !(cookieNames.includes(c.name) || /^(?:__)?cf_/.test(c.name))
      )
        continue;
      if (c.domain && c.domain.replace(/^\./, "").toLowerCase() !== u.host) {
        // Parent e-hentai.org is accepted only on its own trusted subdomain.
        if (!(c.domain === ".e-hentai.org" && u.host === "forums.e-hentai.org")) continue;
      }
      const origin = "https://" + u.host;
      (candidate[origin] ||= []).push({
        name: c.name,
        value: cookieValue(c.value),
        // Keep verification cookies on the collecting host, never share them
        // with EH/EX like the account credentials below.
        path: c.path || "/",
        secure: c.secure ?? true,
        httpOnly: c.httpOnly ?? true,
      });
    }
    // Explicit host-only auth sharing to EH/EX is NOT inferred from a cookie
    // collected on an unrelated site. Forum credentials authorize EH family only.
    const creds = candidate[FORUM] || candidate[EH] || [];
    for (const base of [FORUM, EH, EX]) {
      candidate[base] ||= [];
      for (const c of creds)
        if (
          ["ipb_member_id", "ipb_pass_hash"].includes(c.name) &&
          !candidate[base].some((x) => x.name === c.name)
        )
          candidate[base].push({ ...c });
    }
  } else {
    const cookies = [];
    for (const name of cookieNames) {
      const value = values[name] ?? "";
      cookieValue(value);
      if (value) cookies.push({ name, value, path: "/", secure: true, httpOnly: true });
    }
    candidate = {
      [FORUM]: cookies.filter((c) => c.name !== "igneous"),
      [EH]: cookies.filter((c) => c.name !== "igneous"),
      [EX]: cookies,
    };
  }
  const supplied = candidate[FORUM] || [];
  const uid = supplied.find((c) => c.name === "ipb_member_id")?.value;
  if (!/^[1-9]\d*$/.test(uid || "") || !supplied.some((c) => c.name === "ipb_pass_hash" && c.value))
    fail("loginRequired", "缺少必需 Cookie");
  const old = {};
  for (const base of [FORUM, EH, EX]) old[base] = await oho.cookies.get(base + "/");
  const oldUA = await oho.storage.get("authUA");
  try {
    await oho.cookies.clear();
    for (const base of [FORUM, EH, EX]) await oho.cookies.set(base + "/", candidate[base] || []);
    await oho.storage.set("authUA", ua);
    clearCache();
    const status = await validateAccount(diagnostic);
    if (status.uid !== uid) fail("loginRequired", "候选 Cookie 与论坛身份不匹配");
    await oho.storage.set("authStatus", status);
    return {
      message:
        "已登录 " + status.account + "；EH 可用" + (status.ex ? "，EX 可用" : "；" + status.error),
    };
  } catch (e) {
    await oho.cookies.clear();
    for (const base of [FORUM, EH, EX]) await oho.cookies.set(base + "/", old[base]);
    await oho.storage.set("authUA", oldUA);
    clearCache();
    throw e;
  }
}
// Source hooks

// Declarative display and source-owned formatting. Missing parsed values are not clears.
const display = {
  "fields": {
    "author": {
      "label": "artist",
      "type": "text",
      "action": "search",
      "role": "author"
    },
    "team": {
      "label": "group",
      "type": "text",
      "action": "search"
    },
    "language": {
      "label": "language",
      "type": "text",
      "action": "search"
    },
    "parody": {
      "label": "parody",
      "type": "text",
      "action": "search"
    },
    "characters": {
      "label": "character",
      "type": "text",
      "action": "search"
    },
    "female": {
      "label": "female",
      "type": "text",
      "action": "search"
    },
    "male": {
      "label": "male",
      "type": "text",
      "action": "search"
    },
    "mixed": {
      "label": "mixed",
      "type": "text",
      "action": "search"
    },
    "other": {
      "label": "other",
      "type": "text",
      "action": "search"
    },
    "cosplayer": {
      "label": "cosplayer",
      "type": "text",
      "action": "search"
    },
    "reclass": {
      "label": "reclass",
      "type": "text",
      "action": "search"
    },
    "temp": {
      "label": "temp",
      "type": "text",
      "action": "search"
    },
    "category": {
      "label": "分类",
      "type": "text",
      "action": "none"
    },
    "uploader": {
      "label": "上传者",
      "type": "text",
      "action": "none"
    },
    "posted": {
      "label": "时间",
      "type": "text",
      "action": "none"
    },
    "pages": {
      "label": "页数",
      "type": "text",
      "action": "none"
    },
    "favorites": {
      "label": "收藏",
      "type": "text",
      "action": "none"
    },
    "rating": {
      "label": "Rating",
      "type": "rating",
      "action": "none"
    },
    "originalTitle": {
      "label": "Original title",
      "type": "text",
      "action": "none"
    }
  },
  "list": {
    "subtitle": [
      "author",
      "team"
    ],
    "tags": [
      "parody",
      "characters",
      "female",
      "male",
      "mixed",
      "other",
      "cosplayer",
      "reclass",
      "temp",
      "category"
    ],
    "stats": [
      "posted",
      "pages"
    ],
    "badge": [
      "language"
    ],
    "rating": [
      "rating"
    ]
  },
  "detail": [
    "author",
    "team",
    "language",
    "parody",
    "characters",
    "female",
    "male",
    "mixed",
    "other",
    "cosplayer",
    "reclass",
    "temp",
    "category",
    "uploader",
    "posted",
    "pages",
    "favorites",
    "rating"
  ],
  "capabilities": {
    "search": [
      "author",
      "team",
      "language",
      "parody",
      "characters",
      "female",
      "male",
      "mixed",
      "other",
      "cosplayer",
      "reclass",
      "temp",
      "posted",
      "pages",
      "rating"
    ],
    "getList": [
      "author",
      "team",
      "language",
      "parody",
      "characters",
      "female",
      "male",
      "mixed",
      "other",
      "cosplayer",
      "reclass",
      "temp",
      "posted",
      "pages",
      "rating"
    ],
    "getComic": [
      "author",
      "team",
      "language",
      "parody",
      "characters",
      "female",
      "male",
      "mixed",
      "other",
      "cosplayer",
      "reclass",
      "temp",
      "category",
      "uploader",
      "posted",
      "pages",
      "favorites",
      "rating",
      "originalTitle"
    ],
    "getFavoriteComics": [
      "author",
      "team",
      "language",
      "parody",
      "characters",
      "female",
      "male",
      "mixed",
      "other",
      "cosplayer",
      "reclass",
      "temp",
      "posted",
      "pages",
      "rating"
    ]
  }
};
function packDisplayFields(hook, values) {
  const allowed = display.capabilities[hook];
  return Object.fromEntries(Object.keys(display.fields).map(id => [id,
    allowed.includes(id)
      ? values[id] || {state: "unavailable", reason: "absentInResponse"}
      : {state: "unavailable", reason: "notProvidedByEndpoint"},
  ]));
}
defineSource({
  display,
  readingMode: "gallery",
  tagSystem: "ehtag",
  filterScope: "source",
  pagination: { search: "cursor", getList: "cursor", getFavoriteComics: "cursor" },
  settings,
  searchFilters: filters,
  listFilters: filters,
  favorites: { folders: true, membership: "single", create: false },
  explore: [
    { id: "latest", title: "最新", target: { kind: "latest" } },
    { id: "popular", title: "热门", target: { kind: "popular" } },
    { id: "watched", title: "关注", target: { kind: "watched" } },
  ],
  async resolveInput({ input }) {
    const comicId = inputId(input);
    return comicId ? { comicId } : null;
  },
  async formatTagQuery({ namespace, name }) {
    return quoted(namespace, name);
  },
  async search({ query: keyword, filters: values = {}, cursor = null, seek = null }, diagnostic) {
    const { base } = await session();
    const params = searchParams(keyword, values);
    return listing({
      base,
      path: "/",
      params,
      context: JSON.stringify(["search", base, params]),
      cursor,
      seek,
    }, diagnostic);
  },
  async getList({ target, filters: values = {}, cursor = null, seek = null }, diagnostic) {
    const s = await session();
    let base = s.base,
      path = "/",
      params = searchParams("", values),
      rank = false;
    if (target.kind === "popular") path = "/popular";
    else if (target.kind === "watched") {
      const cookies = await oho.cookies.get(base + "/");
      if (
        !cookies.some((c) => c.name === "ipb_member_id" && /^[1-9]\d*$/.test(c.value)) ||
        !cookies.some((c) => c.name === "ipb_pass_hash" && c.value)
      )
        fail("loginRequired", "请先登录 EH 账号后查看关注");
      path = "/watched";
    } else if (target.kind === "ranking") {
      if (!["15", "13", "12", "11"].includes(target.period)) fail("invalidData", "未知排行");
      base = EH;
      path = "/toplist.php";
      params = { tl: target.period };
      rank = true;
    } else if (target.kind !== "latest") fail("unsupported", "未知列表");
    return listing({
      base,
      path,
      params,
      context: JSON.stringify(["list", s.base, base, target, params, values]),
      cursor,
      seek,
      rank,
      rankFilters: values,
      singlePage: target.kind === "popular",
    }, diagnostic);
  },
  async getCategories() {
    return [
      {
        title: "排行榜",
        items: [
          ["15", "昨日"],
          ["13", "本月"],
          ["12", "本年"],
          ["11", "总榜"],
        ].map(([period, title]) => ({ title, target: { kind: "ranking", period } })),
      },
    ];
  },
  async getComic({ comicId }, diagnostic) {
    const { html } = await detail(comicId, diagnostic);
    return parseComic(html, comicId, true);
  },
  async getGallery({ comicId }, diagnostic) {
    const { html } = await detail(comicId, diagnostic);
    const title = await text(html, "#gn");
    if (!title) fail("invalidData", "标题缺失");
    const count = await pageCount(html);
    return { title, pages: Array.from({ length: count }, (_, i) => ({ id: String(i + 1) })) };
  },
  async getThumbnails({ comicId, cursor = null }, diagnostic) {
    identity(comicId);
    const { base } = await session();
    const context = JSON.stringify(["thumb", base, comicId]);
    const url = cursorUrl(cursor, context, base, "/g/" + comicId + "/", {}, ["p"]);
    const p = Number(query(url).p || 0);
    if (!Number.isInteger(p) || p < 0) fail("invalidData", "无效缩略图分页");
    const batch = await thumbnailBatch(comicId, base, p, undefined, undefined, diagnostic);
    return {
      items: batch.entries.map((e) => ({
        id: String(e.pageIndex + 1),
        pageIndex: e.pageIndex,
        image: e.image,
      })),
      nextCursor:
        batch.entries.length && batch.next !== null
          ? contextToken(context, base + "/g/" + comicId + "/?p=" + batch.next)
          : null,
    };
  },
  async resolveImage({ comicId, pageIndex, page }, diagnostic) {
    return resolve(comicId, pageIndex, page, null, diagnostic);
  },
  async onImageError({ comicId, pageIndex, page, request, attempt }, diagnostic) {
    const ctx = request?.retryContext;
    if (attempt > 3 || !ctx?.nl || ctx.comicId !== comicId || ctx.pageIndex !== pageIndex)
      return null;
    return resolve(comicId, pageIndex, page, ctx.nl, diagnostic);
  },
  async resolveCover({ url }) {
    https(url);
    url = url.replace(/^https:\/\/s\.exhentai\.org\//, "https://ehgt.org/");
    const { base } = await session();
    return { url, headers: { Referer: base + "/" } };
  },
  async getComments({ comicId, page }, diagnostic) {
    identity(comicId);
    if (page > 1) return { items: [], totalPages: 1 };
    const { base } = await session();
    const html = await request(base + "/g/" + comicId + "/?hc=1", {}, diagnostic);
    const items = [];
    const occurrences = new Map();
    for (const row of await select(html, "div.c1")) {
      const author = await text(row.html, ".c3 a");
      const content = await plain((await first(row.html, ".c6"))?.html || "");
      if (!author || !content) continue;
      const header = await text(row.html, ".c3");
      const timeText = /Posted on\s+(.+?)\s+by\b/i.exec(header)?.[1]?.trim();
      const vote = (await first(row.html, '[id^="comment_vote_up_"]'))?.attributes.id;
      const raw =
        vote?.replace("comment_vote_up_", "") ||
        row.attributes.id ||
        JSON.stringify([author, timeText, content]);
      const hash = await oho.crypto.decode(
        await oho.crypto.md5(await oho.crypto.encode(raw)),
        "hex",
      );
      const occurrence = occurrences.get(hash) || 0;
      occurrences.set(hash, occurrence + 1);
      const id = hash + (occurrence ? "-" + occurrence : "");
      items.push({ id, author, content, ...(timeText ? { timeText } : {}) });
    }
    return { items, totalPages: 1 };
  },
  async getFavoriteFolders(_, diagnostic) {
    const { base } = await session();
    const html = await request(base + "/favorites.php", {}, diagnostic);
    const names = new Map();
    for (const a of await select(html, "a[href], .fp[onclick]")) {
      const href =
        a.attributes.href ||
        /["']((?:https:\/\/(?:e-hentai\.org|exhentai\.org))?\/favorites\.php\?favcat=[0-9])["']/.exec(
          a.attributes.onclick || "",
        )?.[1];
      if (!href) continue;
      let u;
      try {
        u = siteUrl(href, base);
      } catch (_) {
        continue;
      }
      if (u.split("?")[0] !== base + "/favorites.php") continue;
      const id = query(u).favcat;
      const children = await select(a.html, "div");
      const name = children.length ? children[children.length - 1].text.trim() : a.text.trim();
      if (/^[0-9]$/.test(id || "")) names.set(id, name || "收藏 " + id);
    }
    if (!names.size) fail("loginRequired", "未识别收藏夹，请验证登录");
    return [
      { id: "all", name: "全部收藏", capabilities: [] },
      ...Array.from({ length: 10 }, (_, i) => ({
        id: String(i),
        name: names.get(String(i)) || "收藏 " + i,
        capabilities: ["add", "remove"],
      })),
    ];
  },
  async getFavoriteComics({ folderId: id, cursor = null, seek = null }, diagnostic) {
    folderId(id, true);
    const { base } = await session();
    const params = id === "all" ? {} : { favcat: id };
    return listing({
      base,
      path: "/favorites.php",
      params,
      context: JSON.stringify(["favorites", base, id]),
      cursor,
      seek,
    }, diagnostic);
  },
  async getFavoriteStates({ comicIds }, diagnostic) {
    if (
      !Array.isArray(comicIds) ||
      comicIds.length > 4 ||
      new Set(comicIds).size !== comicIds.length
    )
      fail("invalidData", "状态批次最多四册");
    comicIds.forEach(identity);
    const results = await Promise.all(
      comicIds.map(async (id) => {
        try {
          return { value: await favoriteState(id, diagnostic) };
        } catch (error) {
          return { error };
        }
      }),
    );
    const error = results.find((r) => r.error)?.error;
    if (error) throw error;
    return results.map((r) => r.value);
  },
  async setFavorite({ comicId, folderId: target }, diagnostic) {
    identity(comicId);
    if (target !== null) folderId(target);
    const before = await favoriteState(comicId, diagnostic);
    if (before.isFavorited === null) fail("stateUnknown", "无法确定当前收藏状态，未写入");
    if (
      (target === null && before.isFavorited === false) ||
      (target !== null && before.isFavorited && before.folderIds?.[0] === target)
    )
      return null;
    const { base } = await session();
    const g = identity(comicId);
    let failure;
    try {
      await request(base + "/gallerypopups.php?gid=" + g.gid + "&t=" + g.token + "&act=addfav", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: base + "/g/" + comicId + "/",
        },
        body:
          "favcat=" +
          (target === null ? "favdel" : target) +
          "&favnote=&apply=Apply+Changes&update=1",
      }, diagnostic);
    } catch (e) {
      failure = e;
    }
    // Never replay a mutation, even after timeout. Re-read this gallery only.
    let after;
    try {
      after = await favoriteState(comicId, diagnostic);
    } catch (_) {
      fail("outcomeUnknown", "写入结果无法确认，请在网站核对后重试");
    }
    if (
      (target === null && after.isFavorited === false) ||
      (target !== null && after.isFavorited === true && after.folderIds?.[0] === target)
    )
      return null;
    if (failure && !["timeout", "networkError"].includes(failure.code)) throw failure;
    fail("outcomeUnknown", "网站未确认目标收藏状态；未重放请求");
  },
  async getSettings() {
    const status = await oho.storage.get("authStatus");
    return settings.map((item) =>
      item.role === "login" ? { ...item, loggedIn: !!status?.uid } : item,
    );
  },
  async onAction({ key, values = {} }, diagnostic) {
    if (key === "webLogin") return login(true, {}, diagnostic);
    if (key === "cookieLogin") return login(false, values, diagnostic);
    if (key === "logout") {
      await oho.cookies.clear();
      await oho.storage.remove("authUA");
      await oho.storage.remove("authStatus");
      for (const name of cookieNames) await oho.secrets.remove(name);
      clearCache();
      return { message: "已注销" };
    }
    fail("unsupported", "未知操作");
  },
  async onSettingChanged({ key }) {
    if (key === "domain") clearCache();
  },
});
