/* @oho-source
{
  "id": "nhentai",
  "name": "nhentai",
  "version": "0.1.0",
  "apiVersion": 1,
  "description": "nhentai gallery adapter; no content supplied"
}
*/
/// <reference path="../oho.js" />

// Site configuration
const origin = "https://nhentai.net";
const apiRoot = origin + "/api/v2";
const apiUA = "Oho";
const tokenNames = ["access_token", "__Secure-access_token", "__Host-access_token"];
const sortOptions = [
  ["date", "最近"],
  ["popular-today", "今日热门"],
  ["popular-week", "本周热门"],
  ["popular-month", "本月热门"],
  ["popular", "总热门"],
].map(([value, label]) => ({ value, label }));
/** @type {Filter} */
const sortFilter = {
  key: "sort",
  type: "dropdown",
  label: "排序",
  default: "date",
  options: sortOptions,
};
const languageTags = [
  { id: 29963, name: "chinese", label: "中文" },
  { id: 12227, name: "english", label: "English" },
  { id: 6346, name: "japanese", label: "日本語" },
];
/** @type {Setting[]} */
const settings = [
  { key: "apiKey", type: "textfield", label: "API Key", secret: true, default: "" },
  {
    key: "login",
    type: "button",
    label: "登录",
    role: "login",
    loggedIn: false,
    registerUrl: origin + "/register/",
  },
  { key: "logout", type: "button", label: "注销", role: "logout" },
];
// Authentication revision and bounded public tag cache
let authRevision = 0;
const tagDictionary = new Map();
function rememberTags(tags) {
  for (const tag of tags) {
    if (
      !tag ||
      !Number.isSafeInteger(Number(tag.id)) ||
      Number(tag.id) <= 0 ||
      typeof tag.name !== "string" ||
      !tag.name.trim()
    )
      continue;
    const id = Number(tag.id);
    tagDictionary.delete(id);
    tagDictionary.set(id, { id, type: tag.type || "tag", name: tag.name });
  }
  while (tagDictionary.size > 2048) tagDictionary.delete(tagDictionary.keys().next().value);
}
async function comicsFromApi(items, hook = "getList", context) {
  const missing = new Set();
  for (const item of items) {
    if (Array.isArray(item.tags)) rememberTags(item.tags);
    for (const id of item.tag_ids || [])
      if (Number.isSafeInteger(Number(id)) && Number(id) > 0 && !tagDictionary.has(Number(id)))
        missing.add(Number(id));
  }
  const ids = Array.from(missing);
  // Public taxonomy only; bounded runtime cache, reconstructible after restart.
  // Tag lookup is optional enrichment, never a prerequisite for reading a list.
  const batches = [];
  for (let i = 0; i < Math.min(ids.length, 400); i += 100) batches.push(ids.slice(i, i + 100));
  try {
    await pool(batches, async (batch) => {
      const tags = await apiRequest("/tags/ids", { ids: batch.join(",") }, {}, context);
      if (!Array.isArray(tags)) fail("invalidData", "标签查询数据缺失");
      rememberTags(tags);
    });
  } catch (_) {
    await oho.log("nhentai: optional tag lookup unavailable", context);
  }
  return items.map(item => fromApi(item, hook));
}
// Validation and authenticated API requests
function fail(code, message) {
  throw new oho.Error(code, message);
}
function comicId(value) {
  const id = String(value ?? "").replace(/^(?:nhentai|nh)/i, "");
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
    fail("invalidData", "无效的漫画编号");
  return id;
}
function pageNumber(value) {
  if (!Number.isSafeInteger(value) || value < 1) fail("invalidData", "无效的页码");
  return value;
}
function sortValue(filters = {}) {
  const value = filters.sort ?? "date";
  if (!sortOptions.some((option) => option.value === value)) fail("invalidData", "无效的排序");
  return value;
}
function urlFor(path, params = {}) {
  return (
    apiRoot +
    path +
    (Object.keys(params).length
      ? "?" +
        Object.entries(params)
          .map(([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(value))
          .join("&")
      : "")
  );
}
function credential(value) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 16384 ||
    /[\s;,\u0000-\u001f\u007f]/.test(value)
  )
    fail("invalidData", "无效的认证凭证");
  return value;
}
function tokenFrom(cookies) {
  for (const name of tokenNames) {
    const value = cookies.find((cookie) => cookie.name === name && cookie.value)?.value;
    if (value) return credential(value);
  }
  return null;
}
async function authContext(required = false) {
  const key = String((await oho.settings.get("apiKey")) || "").trim();
  if (key) return { authorization: "Key " + credential(key), kind: "key", revision: authRevision };
  const token = await oho.secrets.get("accessToken");
  if (token)
    return { authorization: "User " + credential(token), kind: "user", revision: authRevision };
  if (required) fail("loginRequired", "请先登录或设置 API Key");
  return { authorization: null, kind: "guest", revision: authRevision };
}
function parseJson(body) {
  if (typeof body !== "string") fail("invalidData", "接口未返回 JSON 文本");
  try {
    return JSON.parse(body);
  } catch (_) {
    fail("invalidData", "接口返回了无效的 JSON");
  }
}
function checkResponse(response) {
  if (
    typeof response.body === "string" &&
    /^\s*</.test(response.body) &&
    /<title>\s*Just a moment|id=["']challenge-form["']|\/cdn-cgi\/challenge-platform\//i.test(
      response.body,
    )
  )
    fail("verificationRequired", "需要在网站完成验证");
  if (response.status === 401) fail("loginRequired", "认证已失效，请重新登录或检查 API Key");
  if (response.status === 403) fail("permissionDenied", "网站拒绝访问，请检查账号权限或网站验证");
  if (response.status === 404) fail("notFound", "作品或接口不存在");
  if (response.status === 429) fail("requestFailed", "请求过于频繁，请稍后重试");
  if (response.status < 200 || response.status >= 300)
    fail("requestFailed", "nhentai HTTP " + response.status);
}
async function apiRequest(path, params = {}, options = {}, context) {
  const auth = options.auth || (await authContext(!!options.required));
  const method = options.method || "GET";
  const ua = options.userAgent || (await oho.storage.get("authUA")) || apiUA;
  const request = async (authorization) => {
    const response = await oho.http.request({
      url: urlFor(path, params),
      method,
      responseType: "text",
      timeoutMs: 8000,
      headers: {
        Accept: "application/json",
        "User-Agent": ua,
        Referer: origin + "/",
        ...(authorization ? { Authorization: authorization } : {}),
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
    }, context);
    if (response.url && !/^https:\/\/nhentai\.net\/api\/v2\//i.test(response.url))
      fail("verificationRequired", "接口重定向到了其他页面");
    return response;
  };
  let response = await request(auth.authorization);
  // Only reads may refresh credentials or fall back to anonymous access. Never replay writes.
  if (
    response.status === 401 &&
    method === "GET" &&
    !options.auth &&
    auth.kind === "user" &&
    auth.revision === authRevision
  ) {
    const refreshed = tokenFrom(await oho.cookies.get(origin + "/"));
    if (refreshed && "User " + refreshed !== auth.authorization) {
      response = await request("User " + refreshed);
      if (response.status >= 200 && response.status < 300 && auth.revision === authRevision)
        await oho.secrets.set("accessToken", refreshed);
    }
    if (response.status === 401 && !options.required && auth.revision === authRevision)
      response = await request(null);
  }
  checkResponse(response);
  const data = response.status === 204 ? null : parseJson(response.body);
  if (data && typeof data === "object" && (data.error || data.success === false))
    fail("requestFailed", "nhentai 接口拒绝了请求");
  return data;
}
// Media URLs, tags and API list snapshots
function mediaUrl(value, thumb = false) {
  let path = typeof value === "string" ? value : value?.path;
  if (!path) return null;
  if (typeof path !== "string" || /[\\\s\u0000-\u001f\u007f]/.test(path))
    fail("invalidData", "无效的图片地址");
  path = path.replace(
    /(\.(?:jpg|jpeg|png|webp|gif))(?:\.(?:jpg|jpeg|png|webp|gif))+(?=[?#]|$)/gi,
    "$1",
  );
  if (path.startsWith("//")) path = "https:" + path;
  if (!/^https?:\/\//i.test(path))
    path = "https://" + (thumb ? "t3" : "i3") + ".nhentai.net/" + path.replace(/^\/+/, "");
  const parsed = /^https?:\/\/([a-z0-9.-]+)(\/[^#]*)?$/i.exec(path);
  if (
    !parsed ||
    !(parsed[1].toLowerCase() === "nhentai.net" || parsed[1].toLowerCase().endsWith(".nhentai.net"))
  )
    fail("invalidData", "图片地址不属于 nhentai");
  if (/\/cover\./i.test(parsed[2] || ""))
    path = path.replace(/^https?:\/\/[it]\d+\.nhentai\.net/i, "https://t3.nhentai.net");
  return path;
}
const galleryCache = new Map();
function rememberGallery(id, data) {
  if (!data || !Array.isArray(data.pages)) return;
  galleryCache.delete(id);
  galleryCache.set(id, { data, expiresAt: Date.now() + 60000 });
  while (galleryCache.size > 4) {
    galleryCache.delete(galleryCache.keys().next().value);
  }
}
function cachedGallery(id) {
  const entry = galleryCache.get(id);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    galleryCache.delete(id);
    return null;
  }
  return entry.data;
}

async function imageRequest(url, uaOverride) {
  const ua = uaOverride !== undefined ? uaOverride : await oho.storage.get("authUA");
  return {
    url: mediaUrl(url),
    headers: { Referer: origin + "/", "User-Agent": ua || "Mozilla/5.0" },
  };
}
function queryToken(namespace, name) {
  if (typeof name !== "string" || !name.trim()) fail("invalidData", "标签名称为空");
  const mapped =
    { female: "tag", male: "tag", mixed: "tag", other: "tag", reclass: "category" }[namespace] ||
    namespace;
  const quoted = '"' + name.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  return ["tag", "artist", "group", "parody", "character", "language", "category"].includes(mapped)
    ? mapped + ":" + quoted
    : quoted;
}
function siteTag(raw) {
  if (!raw || typeof raw.name !== "string" || !raw.name.trim()) return null;
  const ns = String(raw.type || "tag").toLowerCase();
  const name = raw.name.trim();
  const target = { kind: "tag", namespace: ns, name };
  if (Number.isSafeInteger(Number(raw.id)) && Number(raw.id) > 0) target.tagId = Number(raw.id);
  const tag = {
    text: ns === "language" ? ({chinese: "中文", english: "English", japanese: "日本語"})[name] || name : name,
    target,
  };
  if (["language", "artist", "group", "parody", "character"].includes(ns))
    tag.translation = { namespace: ns, name };
  if (
    ns === "category" &&
    [
      "doujinshi",
      "manga",
      "artistcg",
      "gamecg",
      "western",
      "non-h",
      "imageset",
      "cosplay",
      "misc",
    ].includes(name.toLowerCase())
  )
    tag.translation = { namespace: "reclass", name: name.toLowerCase() };
  // Unqualified content tags use the host's unambiguous EhTag name lookup.
  if (ns === "tag") tag.translation = { namespace: "tag", name };
  return tag;
}
function fieldsFromTags(tags) {
  const fields = {};
  const ids = {artist: "author", group: "team", category: "category", language: "language", parody: "series", character: "characters", tag: "content"};
  for (const raw of tags) {
    const id = ids[String(raw.type || "tag").toLowerCase()];
    const item = siteTag(raw);
    if (!id || !item) continue;
    if (!fields[id]) fields[id] = {state: "value", items: []};
    fields[id].items.push(item);
  }
  return fields;
}
function fromApi(item, hook = "getList") {
  if (!item || typeof item !== "object") fail("invalidData", "无效的漫画数据");
  const id = comicId(item.id);
  const title = item.title && typeof item.title === "object" ? item.title : {};
  const name =
    title.pretty ||
    title.english ||
    item.english_title ||
    title.japanese ||
    item.japanese_title ||
    id;
  if (Array.isArray(item.tags)) rememberTags(item.tags);
  const ids = Array.isArray(item.tag_ids) ? item.tag_ids.map(Number) : [];
  const rawTags =
    Array.isArray(item.tags) && item.tags.length
      ? item.tags
      : ids.map((id) => tagDictionary.get(id)).filter(Boolean);
  const values = fieldsFromTags(rawTags);
  for (const language of languageTags) {
    if (ids.includes(language.id) && !rawTags.some(tag => tag.type === "language" && tag.name === language.name)) {
      if (!values.language) values.language = {state: "value", items: []};
      values.language.items.push(siteTag({type: "language", id: language.id, name: language.name}));
    }
  }
  if (title.english && title.english !== name)
    values.originalTitle = {state: "value", items: [{text: String(title.english)}]};
  return {
    id,
    title: String(name),
    ...(hook === "getComic" ? {
      detailSubtitle: title.english && title.english !== name ? String(title.english) : null,
    } : {}),
    coverUrl: mediaUrl(item.cover || item.thumbnail, true),
    fields: packDisplayFields(hook, values),

  };
}
async function apiPage(data, context) {
  if (!data || !Array.isArray(data.result)) fail("invalidData", "列表数据缺失");
  const totalPages = Number(data.num_pages);
  if (!Number.isSafeInteger(totalPages) || totalPages < 0) fail("invalidData", "列表页数缺失");
  return { items: await comicsFromApi(data.result, "getList", context), totalPages: Math.max(1, totalPages) };
}
// HTML fallback and gallery metadata
async function select(html, selector) {
  return oho.html.select(html, selector);
}
async function first(html, selector) {
  return (await select(html, selector))[0];
}
async function text(html, selector) {
  return (await first(html, selector))?.text?.trim() || "";
}
async function plain(html) {
  const clean = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li)>/gi, "\n");
  return text("<body>" + clean + "</body>", "body");
}
async function pool(items, action) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        try {
          results[index] = { value: await action(items[index], index) };
        } catch (error) {
          results[index] = { error };
        }
      }
    }),
  );
  const failed = results.find((result) => result.error);
  if (failed) throw failed.error;
  return results.map((result) => result.value);
}
async function htmlRequest(path, context) {
  const ua = await oho.storage.get("authUA");
  const response = await oho.http.request({
    url: origin + path,
    responseType: "text",
    timeoutMs: 8000,
    headers: { Referer: origin + "/", "User-Agent": ua || "Mozilla/5.0" },
  }, context);
  checkResponse(response);
  if (typeof response.body !== "string" || !response.body.trim())
    fail("invalidData", "网站返回空页面");
  return response.body;
}
async function htmlComic(node, hook = "getList") {
  const a = await first(node.html, "a[href]");
  const match = /^\/(?:g)\/([1-9]\d*)\/?$/.exec(a?.attributes.href || "");
  if (!match) return null;
  const img = await first(node.html, "img");
  const name = await text(node.html, ".caption");
  if (!name) return null;
  const classes = node.attributes.class || "";
  const language = /\blang-cn\b/.test(classes)
    ? languageTags[0]
    : /\blang-gb\b/.test(classes)
      ? languageTags[1]
      : /\blang-jp\b/.test(classes)
        ? languageTags[2]
        : null;
  return {
    id: comicId(match[1]),
    title: name,

    coverUrl: mediaUrl(img?.attributes["data-src"] || img?.attributes.src, true),
    fields: packDisplayFields(hook, fieldsFromTags(language ? [{type: "language", id: language.id, name: language.name}] : [])),

  };
}
async function htmlTags(html) {
  const result = [];
  for (const anchor of await select(html, "#tags a[href]")) {
    const match = /^\/(tag|artist|group|parody|character|language|category)\/([^/?#]+)\/?$/.exec(
      anchor.attributes.href || "",
    );
    if (!match) continue;
    const name = await text(anchor.html, ".name");
    if (!name) continue;
    const tagId = /\btag-(\d+)\b/.exec(anchor.attributes.class || "")?.[1];
    result.push({type: match[1], name, id: tagId});
  }
  return result;
}
function timestamp(value) {
  const numeric = typeof value === "number" ? value : null;
  const time =
    numeric !== null
      ? new Date(numeric * 1000)
      : typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/i.test(value)
        ? new Date(value)
        : null;
  return time && Number.isFinite(time.getTime()) ? time.toISOString() : null;
}
function metadata(comic, data) {
  const count = data.num_pages == null ? NaN : Number(data.num_pages);
  if (Number.isSafeInteger(count) && count >= 0)
    comic.fields.pages = {state: "value", items: [{text: count + "P"}]};
  else if (data.num_pages != null) fail("invalidData", "无效的作品页数");
  const uploaded = timestamp(data.upload_date);
  if (uploaded) comic.fields.uploaded = {state: "value", items: [{text: uploaded.slice(0, 10)}]};
  return comic;
}
async function htmlDetail(id, html) {
  const mainTitle = await text(html, "h1.title");
  const secondaryTitle = await text(html, "h2.title");
  if (!mainTitle && !secondaryTitle) fail("invalidData", "未找到作品详情");
  const image = await first(html, "#cover img");
  const values = fieldsFromTags(await htmlTags(html));
  const uploaded = (await first(html, "time[datetime]"))?.attributes.datetime;
  if (uploaded) values.uploaded = {state: "value", items: [{text: timestamp(uploaded)?.slice(0, 10) || uploaded}]};
  const pages = (await select(html, "#tags .tag-container")).find((node) =>
    /^Pages\s*:/i.test(node.text),
  );
  const count = /\b(\d+)\b/.exec(pages?.text || "")?.[1];
  if (count) values.pages = {state: "value", items: [{text: count + "P"}]};
  if (secondaryTitle && mainTitle !== secondaryTitle && mainTitle)
    values.originalTitle = {state: "value", items: [{text: mainTitle}]};
  return {
    id,
    title: secondaryTitle || mainTitle,
    detailSubtitle: secondaryTitle && mainTitle && mainTitle !== secondaryTitle ? mainTitle : null,
    coverUrl: mediaUrl(image?.attributes["data-src"] || image?.attributes.src, true),
    fields: packDisplayFields("getComic", values),
  };
}
// Coalesce only overlapping requests; every completed detail refresh stays fresh.
const detailLoads = new Map();
async function detailData(id, context) {
  const shared = detailLoads.get(id);
  if (shared) {
    if (context) await oho.log('Reusing an in-flight gallery request', context,
      {related: shared.context, cacheHit: true, comicId: id});
    return shared.promise;
  }
  if (!detailLoads.has(id)) {
    const pending = (async () => {
      try { return { data: await galleryData(id, { include: "related,favorite" }, context) }; }
      catch (error) {
        if (!["requestFailed", "invalidData", "networkError", "timeout", "verificationRequired"].includes(error.code))
          throw error;
        return { html: await htmlRequest("/g/" + id + "/", context) };
      }
    })().finally(() => { if (detailLoads.get(id)?.promise === pending) detailLoads.delete(id); });
    detailLoads.set(id, {promise: pending, context});
  }
  return detailLoads.get(id).promise;
}
async function galleryData(id, params = {}, context) {
  const data = await apiRequest("/galleries/" + comicId(id), params, {}, context);
  if (!data || typeof data !== "object" || comicId(data.id) !== comicId(id))
    fail("invalidData", "作品身份不匹配");
  return data;
}
function galleryPages(data, descriptors = true) {
  if (!Array.isArray(data.pages) || !data.pages.length) fail("invalidData", "作品没有可阅读的图片");
  if (data.pages.length > 10000) fail("limitExceeded", "作品图片数量过多");
  const pages = [];
  let bytes = 0;
  for (let index = 0; index < data.pages.length; index++) {
    const page = data.pages[index];
    const id = String(index + 1);
    const path = page && page.path;
    bytes += 128 + (id.length + (typeof path === "string" ? path.length : 0)) * 2;
    if (bytes > 4 * 1024 * 1024) fail("limitExceeded", "作品图片列表过大");
    if (!mediaUrl(path)) fail("invalidData", "正文图片地址缺失");
    if (descriptors) pages.push({ id, path });
  }
  return pages;
}
// Favorites and browser authentication
function folder(id) {
  if (id !== "favorites") fail("notFound", "收藏夹不存在");
}
async function favoriteState(id, auth, context) {
  // This endpoint is protected: absent favorite data in an anonymous detail is NOT false.
  const data = await apiRequest(
    "/galleries/" + comicId(id) + "/favorite",
    {},
    { required: true, auth },
    context,
  );
  const value = typeof data?.favorited === "boolean" ? data.favorited : null;
  return {
    comicId: comicId(id),
    isFavorited: value,
    folderIds: value === null ? null : value ? ["favorites"] : [],
  };
}
async function login(context) {
  const revision = ++authRevision;
  // Manual completion lets native code collect HttpOnly cookies; page titles do not prove login.
  const auth = await oho.webview.open({ url: origin + "/login", title: "nhentai 登录" });
  const cookies = [];
  for (const cookie of auth.cookies || []) {
    if (!/^https:\/\/nhentai\.net(?:\/|$)/i.test(cookie.url || "")) continue;
    if (cookie.domain && cookie.domain.replace(/^\./, "").toLowerCase() !== "nhentai.net") continue;
    if (
      !tokenNames.includes(cookie.name) &&
      !["cf_clearance", "csrftoken", "sessionid"].includes(cookie.name)
    )
      continue;
    if (!cookies.some((item) => item.name === cookie.name))
      cookies.push({
        name: cookie.name,
        value: credential(cookie.value),
        path: "/",
        secure: true,
        httpOnly: cookie.name !== "csrftoken",
      });
  }
  const token = tokenFrom(cookies);
  if (!token) fail("loginRequired", "未找到登录凭证，请完成网站登录后再点击完成");
  // Explicit candidate auth bypasses a configured API Key, validating THIS WebView account.
  const profile = await apiRequest(
    "/user",
    {},
    {
      auth: { authorization: "User " + token, kind: "user", revision },
      required: true,
      userAgent: auth.userAgent || apiUA,
      cookie: cookies.map((cookie) => cookie.name + "=" + cookie.value).join("; "),
    },
    context,
  );
  if (
    !Number.isSafeInteger(profile?.id) ||
    profile.id <= 0 ||
    typeof profile.username !== "string" ||
    !profile.username.trim()
  )
    fail("loginRequired", "接口未确认登录身份");
  if (revision !== authRevision) fail("cancelled", "登录状态已变更");
  await oho.cookies.clear();
  await oho.cookies.set(origin + "/", cookies);
  await oho.secrets.set("accessToken", token);
  await oho.storage.set("authUA", auth.userAgent || null);
  return { message: "已登录" };
}
// Source hooks

// Declarative display and source-owned formatting. Missing parsed values are not clears.
const display = {
  "fields": {
    "author": {
      "label": "艺术家",
      "type": "text",
      "action": "list",
      "role": "author"
    },
    "team": {
      "label": "团体",
      "type": "text",
      "action": "list"
    },
    "category": {
      "label": "分类",
      "type": "text",
      "action": "list"
    },
    "language": {
      "label": "语言",
      "type": "text",
      "action": "list"
    },
    "series": {
      "label": "原作",
      "type": "text",
      "action": "list"
    },
    "characters": {
      "label": "角色",
      "type": "text",
      "action": "list"
    },
    "content": {
      "label": "标签",
      "type": "text",
      "action": "list"
    },
    "pages": {
      "label": "页数",
      "type": "text",
      "action": "none"
    },
    "uploaded": {
      "label": "上传",
      "type": "text",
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
      "category",
      "series",
      "characters",
      "content"
    ],
    "stats": [
      "pages",
      "uploaded"
    ],
    "badge": [
      "language"
    ],
    "rating": []
  },
  "detail": [
    "author",
    "team",
    "category",
    "language",
    "series",
    "characters",
    "content",
    "pages",
    "uploaded"
  ],
  "capabilities": {
    "getRecommendations": ["author", "team", "category", "language", "series", "characters", "content", "originalTitle"],
    "getHome": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "content",
      "originalTitle"
    ],
    "getList": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "content",
      "originalTitle"
    ],
    "search": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "content",
      "originalTitle"
    ],
    "getComic": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "content",
      "pages",
      "uploaded",
      "originalTitle"
    ],
    "getFavoriteComics": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "content",
      "originalTitle"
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
  settings,
  searchFilters: [sortFilter],
  listFilters: [sortFilter],
  explore: [{ id: "home", title: "主页", target: { kind: "home" } }],
  favorites: { folders: false, membership: "single" },
  async getHome(_, context) {
    const [popular, latest] = await Promise.all([
      apiRequest("/galleries/popular", {}, {}, context),
      apiRequest("/galleries", { page: 1 }, {}, context),
    ]);
    if (!Array.isArray(popular)) fail("invalidData", "热门列表数据缺失");
    const recent = await apiPage(latest, context);
    return {
      sections: [
        {
          id: "popular",
          title: "当前热门",
          comics: await comicsFromApi(popular, "getList", context),
          more: { kind: "popular" },
        },
        { id: "latest", title: "最新上传", comics: recent.items, more: { kind: "latest" } },
      ],
    };
  },
  async getListFilters({ target }) {
    return target.kind === "popular" ? [] : [sortFilter];
  },
  async getList({ target, page, filters = {} }, context) {
    pageNumber(page);
    const sort = sortValue(filters);
    if (target.kind === "popular") {
      const data = await apiRequest("/galleries/popular", {}, {}, context);
      if (!Array.isArray(data)) fail("invalidData", "热门列表数据缺失");
      return { items: await comicsFromApi(data, "getList", context), singlePage: true };
    }
    if (["latest", "home"].includes(target.kind) && sort === "date")
      return apiPage(await apiRequest("/galleries", { page }, {}, context), context);
    if (["latest", "home", "ranking"].includes(target.kind))
      return apiPage(await apiRequest("/search", { query: "*", sort, page }, {}, context), context);
    if (target.kind === "tag") {
      if (target.tagId !== undefined) {
        if (!Number.isSafeInteger(target.tagId) || target.tagId <= 0)
          fail("invalidData", "无效的标签编号");
        return apiPage(await apiRequest("/galleries/tagged", { tag_id: target.tagId, sort, page }, {}, context), context);
      }
      return apiPage(
        await apiRequest("/search", {
          query: queryToken(target.namespace, target.name),
          sort,
          page,
        }, {}, context),
        context,
      );
    }
    fail("unsupported", "未知的列表入口");
  },
  async search({ query, page, filters = {} }, context) {
    pageNumber(page);
    return apiPage(await apiRequest("/search", { query, sort: sortValue(filters), page }, {}, context), context);
  },
  async getCategories() {
    return [
      { title: "浏览", items: [{ title: "排行榜", target: { kind: "ranking" } }] },
      {
        title: "语言",
        items: languageTags.map((value) => ({
          title: value.label,
          target: { kind: "tag", namespace: "language", name: value.name, tagId: value.id },
        })),
      },
    ];
  },
  async formatTagQuery({ namespace, name }) {
    return queryToken(namespace, name);
  },
  async resolveInput({ input }) {
    const value = input.trim();
    const match =
      /^(?:(?:nhentai|nh))?([1-9]\d*)$/i.exec(value) ||
      /^(?:https?:\/\/)?nhentai\.net\/g\/([1-9]\d*)\/?(?:[?#][^\s]*)?$/i.exec(value);
    return match && Number.isSafeInteger(Number(match[1])) ? { comicId: match[1] } : null;
  },
  async getComic({ comicId: id }, context) {
    id = comicId(id);
    const result = await detailData(id, context);
    if (result.html === undefined) rememberGallery(id, result.data);
    return result.html !== undefined ? htmlDetail(id, result.html)
      : metadata(fromApi(result.data, "getComic"), result.data);
  },
  async getRecommendations({ comicId: id }, context) {
    id = comicId(id);
    const result = await detailData(id, context);
    const items = result.html !== undefined
      ? (await pool(await select(result.html, "#related-container .gallery, #related .gallery"), node => htmlComic(node, "getRecommendations"))).filter(Boolean)
      : Array.isArray(result.data.related) ? await comicsFromApi(result.data.related, "getRecommendations", context) : [];
    return { items };
  },
  async getGallery({ comicId: id }, context) {
    id = comicId(id);
    const data = cachedGallery(id) || await galleryData(id, {}, context);
    rememberGallery(id, data);
    return { title: fromApi(data).title, pages: galleryPages(data) };
  },
  async resolveImage({ comicId: id, pageIndex, page }) {
    comicId(id);
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || page.id !== String(pageIndex + 1))
      fail("invalidData", "图片页码不匹配");
    const url = mediaUrl(page.path);
    if (!url) fail("invalidData", "正文图片地址缺失");
    return imageRequest(url);
  },
  async resolveCover({ url }) {
    return imageRequest(url);
  },
  async getThumbnails({ comicId: id, cursor = null }, context) {
    id = comicId(id);
    let offset = 0;
    if (cursor !== null) {
      let parsed;
      try {
        parsed = JSON.parse(cursor);
      } catch (_) {
        fail("invalidData", "无效的缩略图游标");
      }
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        parsed.comicId !== id ||
        !Number.isSafeInteger(parsed.offset) ||
        parsed.offset < 1
      )
        fail("invalidData", "缩略图游标不匹配");
      offset = parsed.offset;
    }
    let pages;
    try {
      const data = cachedGallery(id) || await galleryData(id, {}, context);
      galleryPages(data, false);
      rememberGallery(id, data);
      pages = data.pages;
    } catch (error) {
      if (
        ![
          "requestFailed",
          "invalidData",
          "networkError",
          "timeout",
          "verificationRequired",
        ].includes(error.code)
      )
        throw error;
      const html = await htmlRequest("/g/" + id + "/", context);
      const anchors = await select(html, "a.gallerythumb");
      pages = await pool(anchors, async (anchor) => {
        const link = /^\/g\/([1-9]\d*)\/([1-9]\d*)\/?$/.exec(anchor.attributes.href || "");
        if (!link || link[1] !== id || !Number.isSafeInteger(Number(link[2])))
          fail("invalidData", "缩略图作品或页码不匹配");
        const img = await first(anchor.html, "img");
        return {
          number: Number(link[2]),
          thumbnail: img?.attributes["data-src"] || img?.attributes.src,
        };
      });
    }
    const batch = pages.slice(offset, offset + 80);
    const ua = await oho.storage.get("authUA");
    const items = [];
    for (let i = 0; i < batch.length; i++) {
      const pageIndex = batch[i].number ? Number(batch[i].number) - 1 : offset + i;
      if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) fail("invalidData", "缩略图页码缺失");
      const url = mediaUrl(batch[i].thumbnail, true);
      if (url) items.push({ id: String(pageIndex + 1), pageIndex, image: await imageRequest(url, ua) });
    }
    const next = offset + batch.length;
    // Skip no-index gaps within a batch, but never emit an empty nonterminal batch.
    if (!items.length && next < pages.length) fail("invalidData", "缩略图批次缺少图片");
    return {
      items,
      nextCursor: next < pages.length ? JSON.stringify({ comicId: id, offset: next }) : null,
    };
  },
  async getComments({ comicId: id, page }, context) {
    pageNumber(page);
    const data = await apiRequest("/galleries/" + comicId(id) + "/comments", { page }, {}, context);
    if (!data || !Array.isArray(data.result)) fail("invalidData", "评论列表缺失");
    const totalPages = Number(data.num_pages);
    if (!Number.isSafeInteger(totalPages) || totalPages < 0) fail("invalidData", "评论页数缺失");
    const items = (
      await pool(data.result, async (comment, index) => {
        const content = typeof comment.body === "string" ? await plain(comment.body) : "";
        const author = comment.poster?.username;
        if (!content || typeof author !== "string" || !author.trim()) return null;
        const date = timestamp(comment.post_date);
        const avatarUrl = mediaUrl(comment.poster?.avatar_url);
        return {
          id: String(comment.id ?? "page-" + page + "-" + index),
          author: author.trim(),
          content,
          ...(date
            ? { createdAt: date }
            : typeof comment.post_date === "string" && comment.post_date.trim()
              ? { timeText: comment.post_date }
              : {}),
          ...(avatarUrl ? { avatarUrl } : {}),
        };
      })
    ).filter(Boolean);
    return { items, totalPages: Math.max(1, totalPages) };
  },
  async getFavoriteFolders() {
    await authContext(true);
    return [{ id: "favorites", name: "在线收藏", capabilities: ["add", "remove"] }];
  },
  async getFavoriteComics({ folderId, page }, context) {
    folder(folderId);
    pageNumber(page);
    return apiPage(await apiRequest("/favorites", { page }, { required: true }, context), context);
  },
  async getFavoriteStates({ comicIds }, context) {
    if (
      !Array.isArray(comicIds) ||
      comicIds.length > 4 ||
      new Set(comicIds).size !== comicIds.length
    )
      fail("invalidData", "状态批次最多四册");
    const auth = await authContext(true);
    return pool(comicIds, (id) => favoriteState(id, auth, context));
  },
  async setFavorite({ comicId: id, folderId }, context) {
    id = comicId(id);
    if (folderId !== null) folder(folderId);
    const auth = await authContext(true);
    const before = await favoriteState(id, auth, context);
    if (before.isFavorited === null) fail("stateUnknown", "无法确定当前收藏状态，未写入");
    const desired = folderId !== null;
    if (before.isFavorited === desired) return null;
    if (auth.revision !== authRevision) fail("cancelled", "登录状态已变更，未写入");
    let failure;
    try {
      await apiRequest(
        "/galleries/" + id + "/favorite",
        {},
        { auth, required: true, method: desired ? "POST" : "DELETE" },
        context,
      );
    } catch (error) {
      failure = error;
    }
    // Check only this gallery. Never replay a mutation after an uncertain result.
    let after;
    try {
      after = await favoriteState(id, auth, context);
    } catch (_) {
      fail("outcomeUnknown", "无法确认收藏结果，请在网站核对后重试");
    }
    if (after.isFavorited === desired) return null;
    if (failure && !["timeout", "networkError", "invalidData"].includes(failure.code))
      throw failure;
    fail("outcomeUnknown", "网站未确认目标收藏状态，未重放请求");
  },
  async getSettings() {
    const loggedIn = !!(await oho.secrets.get("accessToken"));
    return settings.map((item) => (item.role === "login" ? { ...item, loggedIn } : item));
  },
  async onAction({ key }, context) {
    if (key === "login") return login(context);
    if (key === "logout") {
      authRevision++;
      await oho.secrets.remove("accessToken");
      await oho.storage.remove("authUA");
      await oho.cookies.clear();
      return { message: "已注销" };
    }
    fail("unsupported", "未知的操作");
  },
  async onSettingChanged({ key }) {
    if (key === "apiKey") authRevision++;
  },
});
