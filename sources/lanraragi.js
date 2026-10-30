/* @oho-source
{
  "id": "lanraragi",
  "name": "LANraragi",
  "version": "0.2.0",
  "apiVersion": 1,
  "description": "连接自建 LANraragi。每个压缩包作为一本漫画；分类页展示服务端分类。"
}
*/

// Oho Source API v1. No Node.js, DOM, URL, TextEncoder or btoa required.
// API reference: https://sugoi.gitbook.io/lanraragi/api-documentation
const sorts = [
  { value: "date_added:desc", label: "最新添加" },
  { value: "date_added:asc", label: "最早添加" },
  { value: "title:asc", label: "标题升序" },
  { value: "title:desc", label: "标题降序" },
  { value: "lastread:desc", label: "最近阅读" },
];

const settings = [
  { key: "baseUrl", type: "textfield", label: "服务器地址", default: "" },
  { key: "apiKey", type: "textfield", label: "API Key", secret: true },
  { key: "connect", type: "button", label: "测试连接" },
];

const filters = [
  { key: "sort", type: "dropdown", label: "排序", default: "date_added:desc", options: sorts },
  { key: "newOnly", type: "dropdown", label: "加入时间", default: "false", options: [
    { value: "false", label: "全部" }, { value: "true", label: "仅新加入" },
  ] },
  { key: "untaggedOnly", type: "dropdown", label: "标签", default: "false", options: [
    { value: "false", label: "全部" }, { value: "true", label: "仅未打标签" },
  ] },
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

async function request(config, path, params = {}, method = "GET") {
  const query = Object.keys(params).map(key => encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key]))).join("&");
  const response = await oho.http.request({
    url: config.base + "/api/" + path + (method === "GET" && query ? "?" + query : ""),
    method,
    headers: method === "GET" ? config.headers : { ...config.headers, "Content-Type": "application/x-www-form-urlencoded" },
    ...(method !== "GET" ? { body: query } : {}),
    responseType: "json",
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
  if (Number.isInteger(item.pagecount) && item.pagecount > 0) tags.push({ kind: "pages", name: String(item.pagecount) });
  if (typeof item.extension === "string" && item.extension) tags.push({ kind: "format", name: item.extension });
  const dateTag = rawTags.map(value => value.trim()).find(value => /^date_added:\d+$/.test(value));
  const added = dateTag ? new Date(Number(dateTag.slice(11)) * 1000) : null;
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
    ...(added && Number.isFinite(added.getTime()) ? { addedAt: added.toISOString() } : {}),
  };
}

// Category directories are loaded after confirmed connection settings change.
async function loadCategories(config) {
  const categories = await request(config, "categories");
  if (!Array.isArray(categories)) fail("invalidData", "LANraragi 分类列表格式错误。");
  const seen = new Set(["all"]);
  const items = [];
  for (const category of categories) {
    if (!category || typeof category.id !== "string" || !category.id.trim() || seen.has(category.id)) continue;
    seen.add(category.id);
    items.push({ value: category.id, label: typeof category.name === "string" && category.name.trim() ? category.name.trim() : category.id });
  }
  return items;
}

async function list(query, page, filters, categoryOverride) {
  if (!Number.isSafeInteger(page) || page < 1) fail("invalidData", "页码必须为正整数。");
  const config = await connection();
  const sort = filters.sort || "date_added:desc";
  for (const key of ["newOnly", "untaggedOnly"]) {
    if (filters[key] !== undefined && filters[key] !== "true" && filters[key] !== "false") {
      fail("invalidData", "无效的筛选选项。");
    }
  }
  if (!sorts.some(option => option.value === sort)) fail("invalidData", "无效的排序选项。");
  const [sortby, order] = sort.split(":");
  const params = {
    filter: query, sortby, order, groupby_tanks: false,
    newonly: filters.newOnly === "true", untaggedonly: filters.untaggedOnly === "true",
  };
  const category = categoryOverride;
  if (category && category !== "all") params.category = category;
  const info = await request(config, "info");
  const pageSize = info.archives_per_page;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
    fail("invalidData", "LANraragi 未返回有效的每页数量。");
  }
  const start = (page - 1) * pageSize;
  if (!Number.isSafeInteger(start)) fail("invalidData", "页码过大。");
  const body = await request(config, "search", { ...params, start });
  if (!Array.isArray(body.data) || !Number.isSafeInteger(body.recordsFiltered) || body.recordsFiltered < 0) {
    fail("invalidData", "LANraragi 搜索结果格式错误。");
  }
  const items = body.data.map(item => toComic(item, config));
  // Offsets describe server slots, not returned metadata. Missing files can
  // shorten a page without changing its position or the declared total.
  return {
    items,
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

async function changeMembers(folderId, comicIds, method) {
  const config = await connection();
  const path = "categories/" + encodeURIComponent(folderId);
  const category = await request(config, path);
  if (category.search) fail("unsupported", "动态分类由网站筛选规则决定，不能手动修改成员。");
  if (!Array.isArray(comicIds)) fail("invalidData", "无效的漫画列表。");
  for (const id of comicIds) {
    requireArchive(id);
    await request(config, path + "/" + id, {}, method);
  }
}

// Top level contains declarations only; host operations happen inside hooks.
defineSource({
  settings,
  favorites: { create: true },
  searchFilters: filters,
  listFilters: filters,
  explore: [{ id: "library", title: "书库", target: { kind: "library" } }],

  async onAction({ key }) {
    if (key !== "connect") fail("unsupported", "未知操作。");
    const config = await connection();
    // Test authentication and the actual browse endpoint, including No-Fun Mode.
    // Do not fetch categories or mutate settings/storage here.
    const result = await request(config, "search", { start: 0, groupby_tanks: false });
    if (!Array.isArray(result.data)) fail("invalidData", "LANraragi 搜索结果格式错误。");
    return { message: "连接成功" };
  },

  async search({ query, page, filters = {} }) {
    return list(String(query || "").trim(), page, filters);
  },

  async getCategories() {
    const items = await loadCategories(await connection());
    return [
      { title: "书库", items: [{ title: "全部", target: { kind: "category", id: "all" } }] },
      ...(items.length ? [{ title: "分类", items: items.map(item => ({
        title: item.label, target: { kind: "category", id: item.value },
      })) }] : []),
    ];
  },

  async getList({ target, page, filters = {} }) {
    // Categories belong to explicit browse targets, never global settings.
    if (target && target.kind === "category") {
      if (typeof target.id !== "string" || !target.id.trim()) fail("invalidData", "无效的分类 ID。");
      return list("", page, filters, target.id);
    }
    if (target && target.kind === "library") return list("", page, filters);
    if (target && target.kind === "tag" && typeof target.query === "string") return list(target.query, page, filters);
    fail("unsupported", "不支持的书库栏目。");
  },

  async getFavoriteFolders() {
    const config = await connection();
    const categories = await request(config, "categories");
    if (!Array.isArray(categories)) fail("invalidData", "LANraragi 分类列表格式错误。");
    return categories.map(category => ({
      id: category.id,
      name: category.name || category.id,
      ...(!category.search && Array.isArray(category.archives) ? { count: category.archives.filter(id => /^[0-9a-f]{40}$/.test(id)).length } : {}),
      capabilities: ["rename", "delete", ...(!category.search ? ["add", "remove"] : [])],
      sorts,
    }));
  },

  async getFavoriteComics({ folderId, page, sort }) {
    if (typeof folderId !== "string" || !folderId.trim()) fail("invalidData", "无效的收藏文件夹 ID。");
    return list("", page, { sort: sort || "title:asc" }, folderId);
  },

  async createFavoriteFolder({ name }) {
    if (typeof name !== "string" || !name.trim()) fail("invalidData", "名称不能为空。");
    const result = await request(await connection(), "categories", { name: name.trim() }, "PUT");
    return { id: result.category_id };
  },

  async renameFavoriteFolder({ folderId, name }) {
    const config = await connection();
    const path = "categories/" + encodeURIComponent(folderId);
    const current = await request(config, path);
    if (typeof name !== "string" || !name.trim()) fail("invalidData", "名称不能为空。");
    await request(config, path, { name: name.trim(), pinned: current.pinned == 1 }, "PUT");
  },

  async deleteFavoriteFolder({ folderId }) {
    await request(await connection(), "categories/" + encodeURIComponent(folderId), {}, "DELETE");
  },

  async addFavorite({ folderId, comicIds }) {
    await changeMembers(folderId, comicIds, "PUT");
  },

  async removeFavorite({ folderId, comicIds }) {
    await changeMembers(folderId, comicIds, "DELETE");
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
