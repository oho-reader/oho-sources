/* @oho-source
{
  "id": "lanraragi",
  "name": "LANraragi",
  "version": "0.1.0",
  "apiVersion": 1,
  "description": "连接自建 LANraragi。每个压缩包作为一本漫画；分类页展示服务端分类，排序在书源设置中选择。"
}
*/

// Oho Source API v1. No Node.js, DOM, URL, TextEncoder or btoa required.
// API reference: https://sugoi.gitbook.io/lanraragi/api-documentation
const sorts = [
  { value: "date_added:desc", label: "最新添加" },
  { value: "date_added:asc", label: "最早添加" },
  { value: "title:asc", label: "标题升序" },
  { value: "title:desc", label: "标题降序" },
  { value: "lastread:desc", label: "最近阅读（需服务端进度记录）" },
];

const settings = [
  { key: "baseUrl", type: "textfield", label: "服务器地址（含 http:// 或 https://，不是 /api 地址）", default: "" },
  { key: "apiKey", type: "textfield", label: "API Key（原文，无需 Base64 编码）", secret: true },
  { key: "connect", type: "button", label: "测试连接并刷新分类" },
  { key: "category", type: "dropdown", label: "分类（影响浏览和搜索）", default: "all",
    options: [{ value: "all", label: "全部" }] },
  { key: "sort", type: "dropdown", label: "排序（影响浏览和搜索）", default: "date_added:desc", options: sorts },
  { key: "newOnly", type: "switch", label: "仅新加入", default: false },
  { key: "untaggedOnly", type: "switch", label: "仅未打标签", default: false },
];

function fail(code, message) {
  throw new oho.Error(code, message);
}

// Small HTTP URL parser: the host does not promise a WHATWG URL global.
function parseHttpUrl(value) {
  if (typeof value !== "string" || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  const match = /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]+))?(\/[^#]*)?$/i.exec(value);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const port = match[3] ? Number(match[3]) : (scheme === "https" ? 443 : 80);
  if (port < 1 || port > 65535) return null;
  const host = match[2].toLowerCase();
  const authority = host + (port === (scheme === "https" ? 443 : 80) ? "" : ":" + port);
  return { origin: scheme + "://" + authority, path: match[4] || "" };
}

function base64Utf8(value) {
  const bytes = [];
  const encoded = encodeURIComponent(value);
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === "%") {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    result += alphabet[(n >>> 18) & 63] + alphabet[(n >>> 12) & 63]
      + (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : "=")
      + (i + 2 < bytes.length ? alphabet[n & 63] : "=");
  }
  return result;
}

async function connection() {
  const raw = String((await oho.settings.get("baseUrl")) || "").trim().replace(/\/+$/, "");
  const parsed = parseHttpUrl(raw);
  if (!parsed || /[?#]/.test(raw) || /(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c/i.test(parsed.path)) {
    fail("requestFailed", "请设置有效的 HTTP(S) 服务器地址，不要包含账号密码、查询参数或片段。");
  }
  if (/\/api$/i.test(parsed.path)) fail("requestFailed", "服务器地址请填写 LANraragi 首页地址，不要以 /api 结尾。");
  const base = parsed.origin + parsed.path;
  const key = await oho.settings.get("apiKey");
  const headers = {};
  if (key) headers.Authorization = "Bearer " + base64Utf8(String(key));
  return { base, origin: parsed.origin, prefix: parsed.path, headers };
}

async function request(config, path, params = {}) {
  const query = Object.keys(params).map(key => encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key]))).join("&");
  const response = await oho.http.request({
    url: config.base + "/api/" + path + (query ? "?" + query : ""),
    method: "GET", headers: config.headers, responseType: "json",
  });
  // Do not include server bodies or URLs in errors: they may contain credentials.
  if (response.status === 401 || response.status === 403) fail("loginRequired", "LANraragi 拒绝访问，请检查 API Key 和服务器访问权限。");
  if (response.status === 404) fail("notFound", "资源不存在，请检查服务器地址或漫画是否已被删除。");
  if (response.status === 204) fail("requestFailed", "LANraragi 搜索尚未就绪，请稍后重试。");
  if (response.status < 200 || response.status >= 300) fail("requestFailed", "LANraragi 请求失败（HTTP " + response.status + "）。");
  const body = response.body;
  if (!body || typeof body !== "object") fail("invalidData", "LANraragi 未返回有效 JSON，请检查服务器地址。");
  if (body.error || body.success === 0 || body.success === false) fail("requestFailed", "LANraragi 未能完成请求，请检查服务端状态。");
  return body;
}

function requireArchive(id) {
  if (typeof id !== "string" || !/^[0-9a-f]{40}$/.test(id)) fail("notFound", "无效的漫画 ID；本源仅支持独立压缩包。");
}

function archivePath(id, suffix) {
  requireArchive(id);
  return "archives/" + id + "/" + suffix;
}

function toComic(item, config) {
  if (!item || typeof item !== "object") fail("invalidData", "漫画元数据格式错误。");
  requireArchive(item.arcid);
  const tags = [];
  const rawTags = typeof item.tags === "string" ? item.tags.split(",") : [];
  for (const value of rawTags) {
    const raw = value.trim();
    if (!raw) continue;
    const colon = raw.indexOf(":");
    const namespace = colon > 0 ? raw.slice(0, colon).trim().toLowerCase() : "genre";
    const name = colon > 0 ? raw.slice(colon + 1).trim() : raw;
    if (!name || namespace === "date_added" || namespace === "source" || raw.includes("://")) continue;
    tags.push({
      kind: namespace === "artist" ? "author" : namespace,
      ...(colon > 0 ? { group: namespace } : {}),
      name,
      target: { kind: "tag", query: '"' + raw.replace(/"/g, "") + '$"' },
    });
  }
  const description = [];
  if (typeof item.summary === "string" && item.summary.trim()) description.push(item.summary.trim());
  if (Number.isInteger(item.pagecount) && item.pagecount >= 0) description.push("页数：" + item.pagecount);
  if (typeof item.extension === "string" && item.extension) description.push("格式：" + item.extension);
  return {
    id: item.arcid,
    title: (typeof item.title === "string" && item.title.trim())
      || (typeof item.filename === "string" && item.filename.trim()) || item.arcid,
    coverUrl: config.base + "/api/archives/" + item.arcid + "/thumbnail",
    tags, description: description.join("\n"),
  };
}

// Shared by the connection check and the Category page. Fetch afresh, but
// persist only dropdown entries so settings remain available without networking.
async function refreshCategories(config) {
  const categories = await request(config, "categories");
  if (!Array.isArray(categories)) fail("invalidData", "LANraragi 分类列表格式错误。");
  const seen = new Set(["all"]);
  const items = [];
  for (const category of categories) {
    if (!category || typeof category.id !== "string" || !category.id.trim() || seen.has(category.id)) continue;
    seen.add(category.id);
    items.push({ value: category.id, label: typeof category.name === "string" && category.name.trim() ? category.name.trim() : category.id });
  }
  await oho.storage.set("categories", { base: config.base, items });
  return items;
}

async function list(query, cursor, filters, categoryOverride) {
  const config = await connection();
  const [savedCategory, savedSort, newOnly, untaggedOnly] = await Promise.all([
    oho.settings.get("category"), oho.settings.get("sort"),
    oho.settings.get("newOnly"), oho.settings.get("untaggedOnly"),
  ]);
  const sort = filters.sort || savedSort || "date_added:desc";
  if (!sorts.some(option => option.value === sort)) fail("invalidData", "无效的排序选项。");
  const [sortby, order] = sort.split(":");
  const params = {
    filter: query, sortby, order, groupby_tanks: false,
    newonly: newOnly === true, untaggedonly: untaggedOnly === true,
  };
  const category = categoryOverride === undefined ? savedCategory : categoryOverride;
  if (category && category !== "all") params.category = category;
  const scope = JSON.stringify([config.base, params]);
  let start = 0;
  let pageSize = null;
  if (cursor !== null && cursor !== undefined) {
    let token;
    try { token = JSON.parse(cursor); } catch (_) { fail("invalidData", "分页游标无效，请重新打开列表。"); }
    if (!token || token.scope !== scope || !Number.isSafeInteger(token.start) || token.start < 1
      || !Number.isSafeInteger(token.pageSize) || token.pageSize < 1) {
      fail("invalidData", "分页条件已变化或游标无效，请重新打开列表。");
    }
    start = token.start;
    pageSize = token.pageSize;
  }
  if (pageSize === null) {
    const info = await request(config, "info");
    pageSize = info.archives_per_page;
    if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
      fail("invalidData", "LANraragi 未返回有效的每页数量。");
    }
  }
  const body = await request(config, "search", { ...params, start });
  if (!Array.isArray(body.data) || !Number.isSafeInteger(body.recordsFiltered) || body.recordsFiltered < 0) {
    fail("invalidData", "LANraragi 搜索结果格式错误。");
  }
  const items = body.data.map(item => toComic(item, config));
  // Search counts/offsets describe server slots, not returned metadata. Missing
  // files may be omitted from data without reducing recordsFiltered. Advancing
  // by items.length would re-read the same window and invent extra pages.
  const next = start + pageSize;
  return {
    items,
    nextCursor: items.length > 0 && next < body.recordsFiltered
      ? JSON.stringify({ scope, start: next, pageSize }) : null,
    totalPages: Math.max(1, Math.ceil(body.recordsFiltered / pageSize)),
  };
}

// Only return URLs under this server's configured path. Never forward the API
// key to absolute external URLs supplied by server data or stale cover records.
function imageUrl(config, value) {
  if (typeof value !== "string" || !value || /[\s\\\x00-\x1f\x7f#]/.test(value)) {
    fail("invalidData", "图片地址无效。");
  }
  let url;
  if (/^https?:\/\//i.test(value)) {
    url = value;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) {
    fail("invalidData", "不支持的图片地址。");
  } else if (value.startsWith("/")) {
    // LANraragi can return /api/... even behind a reverse-proxy prefix.
    url = value.startsWith("/api/") ? config.base + value : config.origin + value;
  } else {
    url = config.base + "/" + value.replace(/^\.\//, "");
  }
  const parsed = parseHttpUrl(url);
  const path = parsed ? parsed.path.split("?")[0] : "";
  if (!parsed || parsed.origin !== config.origin || !path.startsWith(config.prefix + "/")
    || /(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c/i.test(path)) {
    fail("invalidData", "图片地址不属于当前 LANraragi 服务器，请刷新漫画信息。");
  }
  return parsed.origin + parsed.path;
}

async function metadata(config, comicId) {
  const body = await request(config, archivePath(comicId, "metadata"));
  if (body.arcid !== comicId) fail("invalidData", "漫画元数据 ID 不匹配。");
  return toComic(body, config);
}

function requireChapter(chapterId) {
  if (chapterId !== "main") fail("notFound", "章节不存在。");
}

// Top level contains declarations only; host operations happen inside hooks.
defineSource({
  settings,
  explore: [{ id: "library", title: "书库", target: { kind: "library" } }],

  async getSettings() {
    const cached = await oho.storage.get("categories");
    const selected = await oho.settings.get("category");
    const raw = String((await oho.settings.get("baseUrl")) || "").trim().replace(/\/+$/, "");
    const parsed = parseHttpUrl(raw);
    const base = parsed ? parsed.origin + parsed.path : null;
    const options = [{ value: "all", label: "全部" }];
    if (cached && cached.base === base && Array.isArray(cached.items)) options.push(...cached.items);
    if (selected && !options.some(option => option.value === selected)) {
      options.push({ value: selected, label: "已保存分类（请刷新分类）" });
    }
    return settings.map(setting => setting.key === "category" ? { ...setting, options } : setting);
  },

  async onAction({ key }) {
    if (key !== "connect") fail("unsupported", "未知操作。");
    const config = await connection();
    // Test the actual browse endpoint as well as category access, including No-Fun Mode.
    const result = await request(config, "search", { start: 0, groupby_tanks: false });
    if (!Array.isArray(result.data)) fail("invalidData", "LANraragi 搜索结果格式错误。");
    const items = await refreshCategories(config);
    return { message: "连接成功，已刷新 " + items.length + " 个分类。" };
  },

  async onSettingChanged({ key }) {
    if (key === "baseUrl" || key === "apiKey") await oho.storage.remove("categories");
    return null;
  },

  async search({ query, cursor = null, filters = {} }) {
    return list(String(query || "").trim(), cursor, filters);
  },

  async getCategories() {
    const items = await refreshCategories(await connection());
    return [
      { title: "书库", items: [{ title: "全部", target: { kind: "category", id: "all" } }] },
      ...(items.length ? [{ title: "分类", items: items.map(item => ({
        title: item.label, target: { kind: "category", id: item.value },
      })) }] : []),
    ];
  },

  async getList({ target, cursor = null, filters = {} }) {
    // Explicit entries override the saved browse/search category, including All.
    if (target && target.kind === "category") {
      if (typeof target.id !== "string" || !target.id.trim()) fail("invalidData", "无效的分类 ID。");
      return list("", cursor, filters, target.id);
    }
    if (target && target.kind === "library") return list("", cursor, filters);
    if (target && target.kind === "tag" && typeof target.query === "string") return list(target.query, cursor, filters);
    fail("unsupported", "不支持的书库栏目。");
  },

  async getComic({ comicId }) {
    return metadata(await connection(), comicId);
  },

  // A single archive is a complete ascending directory with one stable chapter.
  async getChapters({ comicId, cursor = null }) {
    requireArchive(comicId);
    if (cursor !== null) fail("invalidData", "本漫画只有一页章节目录，请刷新目录。");
    const comic = await metadata(await connection(), comicId);
    return { items: [{ id: "main", title: comic.title, order: 1 }], nextCursor: null, totalPages: 1 };
  },

  async getChapter({ comicId, chapterId }) {
    requireChapter(chapterId);
    const config = await connection();
    const body = await request(config, archivePath(comicId, "files"), { force: false });
    if (!Array.isArray(body.pages) || body.pages.length === 0) fail("invalidData", "漫画没有可阅读的页面，请检查服务端解压状态后重试。");
    return {
      title: "正文",
      pages: body.pages.map((path, index) => ({ id: "page-" + (index + 1), path: imageUrl(config, path) })),
    };
  },

  async resolveImage({ comicId, chapterId, page }) {
    requireArchive(comicId);
    requireChapter(chapterId);
    const config = await connection();
    return { url: imageUrl(config, page && page.path), headers: config.headers };
  },

  async resolveCover({ url }) {
    const config = await connection();
    return { url: imageUrl(config, url), headers: config.headers };
  },
});
