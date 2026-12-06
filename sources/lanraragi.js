/* @oho-source
{
  "id": "lanraragi",
  "name": "LANraragi",
  "version": "0.1.0",
  "apiVersion": 1,
  "description": "连接自建 LANraragi，支持 Tankoubon、文件内 TOC 章节及按文件分组阅读和下载。"
}
*/

/// <reference path="../oho.js" />

// Server configuration
const sorts = [
  { value: "date_added:desc", label: "最新添加" },
  { value: "date_added:asc", label: "最早添加" },
  { value: "title:asc", label: "标题升序" },
  { value: "title:desc", label: "标题降序" },
  { value: "lastread:desc", label: "最近阅读" },
];

/** @type {Setting[]} */
const settings = [
  {
    key: "baseUrl",
    type: "textfield",
    label: "服务器地址",
    default: "",
    address: { allowPath: true },
  },
  { key: "apiKey", type: "textfield", label: "API Key", secret: true },
  { key: "connect", type: "button", label: "测试连接", actionLabel: "测试" },
];

/** @type {Filter[]} */
const filters = [
  { key: "sort", type: "dropdown", label: "排序", default: "date_added:desc", options: sorts },
  {
    key: "newOnly",
    type: "dropdown",
    label: "加入时间",
    default: "false",
    options: [
      { value: "false", label: "全部" },
      { value: "true", label: "仅新加入" },
    ],
  },
  {
    key: "untaggedOnly",
    type: "dropdown",
    label: "标签",
    default: "false",
    options: [
      { value: "false", label: "全部" },
      { value: "true", label: "仅未打标签" },
    ],
  },
];

function fail(code, message) {
  throw new oho.Error(code, message);
}

// Parse origin/path for same-server image checks; address input is normalized by the host.
// The host does not promise a WHATWG URL global.
function parseHttpUrl(value) {
  if (typeof value !== "string" || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  const match = /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]+))?(\/[^#]*)?$/i.exec(value);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const port = match[3] ? Number(match[3]) : scheme === "https" ? 443 : 80;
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
    result +=
      alphabet[(n >>> 18) & 63] +
      alphabet[(n >>> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : "=") +
      (i + 2 < bytes.length ? alphabet[n & 63] : "=");
  }
  return result;
}

async function connection(context) {
  const raw = String((await oho.settings.get("baseUrl")) || "")
    .trim()
    .replace(/\/+$/, "");
  const parsed = parseHttpUrl(raw);
  if (!parsed || /[?#]/.test(raw) || /(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c/i.test(parsed.path)) {
    fail("requestFailed", "请设置有效的 HTTP(S) 服务器地址，不要包含账号密码、查询参数或片段。");
  }
  if (/\/api$/i.test(parsed.path))
    fail("requestFailed", "服务器地址请填写 LANraragi 首页地址，不要以 /api 结尾。");
  const base = parsed.origin + parsed.path;
  const key = await oho.settings.get("apiKey");
  const headers = {};
  if (key) headers.Authorization = "Bearer " + base64Utf8(String(key));
  return { base, origin: parsed.origin, prefix: parsed.path, headers, context };
}

async function request(config, path, params = {}, method = "GET") {
  const query = Object.keys(params)
    .map((key) => encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key])))
    .join("&");
  const response = await oho.http.request({
    url: config.base + "/api/" + path + (method === "GET" && query ? "?" + query : ""),
    method,
    headers:
      method === "GET"
        ? config.headers
        : { ...config.headers, "Content-Type": "application/x-www-form-urlencoded" },
    ...(method !== "GET" ? { body: query } : {}),
    responseType: "json",
  }, config.context);
  // Do not include server bodies or URLs in errors: they may contain credentials.
  if (response.status === 401 || response.status === 403)
    fail("loginRequired", "LANraragi 拒绝访问，请检查 API Key 和服务器访问权限。");
  if (response.status === 404) fail("notFound", "资源不存在，请检查服务器地址或漫画是否已被删除。");
  if (response.status === 204) fail("requestFailed", "LANraragi 搜索尚未就绪，请稍后重试。");
  if (response.status < 200 || response.status >= 300)
    fail("requestFailed", "LANraragi 请求失败（HTTP " + response.status + "）。");
  const body = response.body;
  if (!body || typeof body !== "object")
    fail("invalidData", "LANraragi 未返回有效 JSON，请检查服务器地址。");
  if (body.error || body.success === 0 || body.success === false)
    fail("requestFailed", "LANraragi 未能完成请求，请检查服务端状态。");
  return body;
}

// Archive identities and comic snapshots
function isTank(id) {
  return typeof id === "string" && /^TANK_[0-9]{10}$/.test(id);
}

function isComic(id) {
  return typeof id === "string" && (/^[0-9a-f]{40}$/.test(id) || isTank(id));
}

function requireComic(id) {
  if (!isComic(id)) fail("notFound", "无效的漫画 ID。");
}

function requireArchive(id) {
  if (typeof id !== "string" || !/^[0-9a-f]{40}$/.test(id)) fail("notFound", "无效的文件 ID。");
}

function archivePath(id, suffix) {
  requireArchive(id);
  return "archives/" + id + "/" + suffix;
}

function toComic(item, config, hook = "getList") {
  if (!item || typeof item !== "object") fail("invalidData", "漫画元数据格式错误。");
  requireComic(item.arcid);
  const authors = [], teams = [], content = [];
  const rawTags = typeof item.tags === "string" ? item.tags.split(",") : [];
  let dateTag = null;
  for (const value of rawTags) {
    const raw = value.trim();
    if (!raw) continue;
    if (!dateTag && /^date_added:\d+$/.test(raw)) {
      dateTag = raw;
      continue;
    }
    const colon = raw.indexOf(":");
    const namespace = colon > 0 ? raw.slice(0, colon).trim().toLowerCase() : "";
    const text = colon > 0 ? raw.slice(colon + 1).trim() : raw;
    if (!text || namespace === "date_added" || namespace === "source" || raw.includes("://")) continue;
    const destination = ["artist", "艺术家", "藝術家"].includes(namespace) ? authors
      : ["group", "团队", "團隊"].includes(namespace) ? teams : content;
    // Exact website namespace/query syntax is opaque to the reader.
    destination.push({text, query: '"' + raw + '"'});
  }
  const extension = isTank(item.arcid) ? "tank" : item.extension;
  const added = dateTag ? new Date(Number(dateTag.slice(11)) * 1000) : null;
  const description = typeof item.summary === "string" ? item.summary.trim() : "";
  return {
    id: item.arcid,
    title: (typeof item.title === "string" && item.title.trim()) ||
      (typeof item.filename === "string" && item.filename.trim()) || item.arcid,
    coverUrl: config.base + "/api/" + (isTank(item.arcid) ? "tankoubons/" : "archives/") + item.arcid + "/thumbnail",
    description: description || null,
    fields: packDisplayFields(hook, {
      author: displayItems(authors), team: displayItems(teams), content: displayItems(content),
      pages: Number.isSafeInteger(item.pagecount) && item.pagecount >= 0 ? displayText(item.pagecount + "P") : unavailableDisplay(),
      fileType: displayText(extension),
    }),
    ...(added && Number.isFinite(added.getTime()) ? {addedAt: added.toISOString()} : {}),
  };
}

// Settings save individually; categories are loaded only when browsing needs them.
async function loadCategories(config) {
  const categories = await request(config, "categories");
  if (!Array.isArray(categories)) fail("invalidData", "LANraragi 分类列表格式错误。");
  const seen = new Set(["all"]);
  const items = [];
  for (const category of categories) {
    if (
      !category ||
      typeof category.id !== "string" ||
      !category.id.trim() ||
      seen.has(category.id)
    )
      continue;
    seen.add(category.id);
    items.push({
      value: category.id,
      label:
        typeof category.name === "string" && category.name.trim()
          ? category.name.trim()
          : category.id,
    });
  }
  return items;
}

const pageSizeCache = { base: null, value: 0, expiresAt: 0 };

async function serverPageSize(config) {
  const now = Date.now();
  if (pageSizeCache.base === config.base && now < pageSizeCache.expiresAt) {
    return pageSizeCache.value;
  }
  const info = await request(config, "info");
  const pageSize = info.archives_per_page;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
    fail("invalidData", "LANraragi 未返回有效的每页数量。");
  }
  pageSizeCache.base = config.base;
  pageSizeCache.value = pageSize;
  pageSizeCache.expiresAt = now + 5 * 60 * 1000;
  return pageSize;
}

async function list(query, page, filters, categoryOverride, websiteDefault = false, hook = "getList", context) {
  if (!Number.isSafeInteger(page) || page < 1) fail("invalidData", "页码必须为正整数。");
  const config = await connection(context);
  const sort = filters.sort || "date_added:desc";
  for (const key of ["newOnly", "untaggedOnly"]) {
    if (filters[key] !== undefined && filters[key] !== "true" && filters[key] !== "false") {
      fail("invalidData", "无效的筛选选项。");
    }
  }
  if (!sorts.some((option) => option.value === sort)) fail("invalidData", "无效的排序选项。");
  const [sortby, order] = sort.split(":");
  const params = {
    filter: query,
    ...(websiteDefault ? {} : { sortby, order }),
    groupby_tanks: true,
    newonly: filters.newOnly === "true",
    untaggedonly: filters.untaggedOnly === "true",
  };
  const category = categoryOverride;
  if (category && category !== "all") params.category = category;
  const pageSize = await serverPageSize(config);
  const start = (page - 1) * pageSize;
  if (!Number.isSafeInteger(start)) fail("invalidData", "页码过大。");
  const body = await request(config, "search", { ...params, start });
  if (
    !Array.isArray(body.data) ||
    !Number.isSafeInteger(body.recordsFiltered) ||
    body.recordsFiltered < 0
  ) {
    fail("invalidData", "LANraragi 搜索结果格式错误。");
  }
  const items = body.data.map((item) => toComic(item, config, hook));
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
  if (
    !parsed ||
    parsed.origin !== config.origin ||
    !path.startsWith(config.prefix + "/") ||
    /(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c/i.test(path)
  ) {
    fail("invalidData", "图片地址不属于当前 LANraragi 服务器，请刷新漫画信息。");
  }
  return parsed.origin + parsed.path;
}

// Archive/Tankoubon metadata and chapter boundaries
async function archiveMetadata(config, id) {
  const body = await request(config, archivePath(id, "metadata"));
  if (body.arcid !== id) fail("invalidData", "漫画元数据 ID 不匹配。");
  return body;
}

async function tankMetadata(config, id, full = false) {
  const body = await request(
    config,
    "tankoubons/" + id + (full ? "/full" : ""),
    full ? { page: -1 } : {},
  );
  const tank = full ? body.result : body;
  if (
    !tank ||
    tank.id !== id ||
    !Array.isArray(tank.archives) ||
    new Set(tank.archives).size !== tank.archives.length
  ) {
    fail("invalidData", "Tankoubon 元数据格式错误。");
  }
  for (const archiveId of tank.archives) requireArchive(archiveId);
  return tank;
}

function tankArchives(tank) {
  if (!Array.isArray(tank.full_data)) fail("invalidData", "Tankoubon 未返回文件详情。");
  const byId = new Map();
  for (const meta of tank.full_data) {
    if (!meta) continue;
    requireArchive(meta.arcid);
    if (byId.has(meta.arcid) || !tank.archives.includes(meta.arcid)) {
      fail("invalidData", "Tankoubon 文件详情不匹配。");
    }
    byId.set(meta.arcid, meta);
  }
  return tank.archives.map((id) => {
    if (!byId.has(id)) fail("notFound", "Tankoubon 包含不可用的文件，请检查服务端。");
    return byId.get(id);
  });
}

function chapters(archives, tank) {
  const members = archives.map((meta) => ({ meta, sections: archiveSections(meta) }));
  const grouped = tank && members.some((member) => member.sections.length > 1);
  const items = [];
  for (const { meta, sections } of members) {
    for (const section of sections) {
      items.push({
        id: tank ? meta.arcid + ":" + section.id : section.id,
        title: section.title,
        order: items.length + 1,
        ...(grouped ? { group: { id: meta.arcid, title:
          typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : meta.arcid } } : {}),
      });
    }
  }
  return items;
}
async function metadata(config, comicId) {
  requireComic(comicId);
  if (!isTank(comicId)) {
    const archive = await archiveMetadata(config, comicId);
    return { ...toComic(archive, config, "getComic"), chapters: chapters([archive], false) };
  }
  const tank = await tankMetadata(config, comicId, true);
  const archives = tankArchives(tank);
  // /full contains the Tank's own tags and member metadata; there is no
  // separate Tankoubon /tags endpoint. Preserve member order and exact case.
  const tags = new Set();
  for (const meta of [tank, ...archives]) {
    if (typeof meta.tags !== "string") continue;
    for (const value of meta.tags.split(",")) {
      const tag = value.trim();
      if (tag) tags.add(tag);
    }
  }
  return { ...toComic(
    {
      arcid: tank.id,
      title: tank.name,
      summary: tank.summary,
      tags: [...tags].join(","),
      pagecount: archives.every(meta => Number.isSafeInteger(meta.pagecount) && meta.pagecount >= 0) ? archives.reduce(
        (total, meta) =>
          total + (Number.isSafeInteger(meta.pagecount) && meta.pagecount > 0 ? meta.pagecount : 0),
        0,
      ) : undefined,
    },
    config,
    "getComic",
  ), chapters: chapters(archives, true) };
}

// ToC entries identify starts, never arbitrary ranges. File boundaries remain
// boundaries even when multiple archives are read as one Tankoubon.
function archiveSections(meta) {
  if (meta.toc == null || (Array.isArray(meta.toc) && meta.toc.length === 0)) {
    return [
      {
        id: "main",
        title: typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : meta.arcid,
        start: 1,
      },
    ];
  }
  if (!Array.isArray(meta.toc)) fail("invalidData", "文件章节目录格式错误。");
  const seen = new Set();
  const sections = meta.toc
    .map((entry) => {
      if (
        !entry ||
        !Number.isSafeInteger(entry.page) ||
        entry.page < 1 ||
        (Number.isSafeInteger(meta.pagecount) &&
          meta.pagecount > 0 &&
          entry.page > meta.pagecount) ||
        typeof entry.name !== "string" ||
        !entry.name.trim() ||
        seen.has(entry.page)
      ) {
        fail("invalidData", "文件章节起点或名称无效。");
      }
      seen.add(entry.page);
      return { id: "p" + entry.page, title: entry.name.trim(), start: entry.page };
    })
    .sort((a, b) => a.start - b.start);
  if (sections[0].start > 1) sections.unshift({ id: "p1", title: "未命名章节", start: 1 });
  return sections;
}

// Include archive identity, not its position in a Tankoubon, in chapter IDs.
function chapterLocation(comicId, chapterId) {
  requireComic(comicId);
  let archiveId = comicId;
  let sectionId = chapterId;
  if (isTank(comicId)) {
    if (typeof chapterId !== "string") fail("notFound", "章节不存在。");
    const parts = chapterId.split(":");
    if (parts.length !== 2) fail("notFound", "章节不存在。");
    [archiveId, sectionId] = parts;
    requireArchive(archiveId);
  }
  if (
    sectionId !== "main" &&
    (typeof sectionId !== "string" ||
      !/^p[1-9][0-9]*$/.test(sectionId) ||
      !Number.isSafeInteger(Number(sectionId.slice(1))))
  ) {
    fail("notFound", "章节不存在。");
  }
  return { archiveId, sectionId };
}

// Static category membership writes
async function changeMembers(folderId, comicIds, method, context) {
  const config = await connection(context);
  const path = "categories/" + encodeURIComponent(folderId);
  const category = await request(config, path);
  if (category.search) fail("unsupported", "动态分类由网站筛选规则决定，不能手动修改成员。");
  if (!Array.isArray(comicIds)) fail("invalidData", "无效的漫画列表。");
  for (const id of comicIds) {
    requireComic(id);
    await request(config, path + "/" + id, {}, method);
  }
}

// Source hooks

// Declarative display and source-owned formatting. Missing parsed values are not clears.
const display = {
  fields: {
    author: {label: "artist", type: "text", action: "search", role: "author"},
    team: {label: "group", type: "text", action: "search"},
    content: {label: "Content", type: "text", action: "search"},
    pages: {label: "页数", type: "text", action: "none"},
    fileType: {label: "文件类型", type: "text", action: "none"},
  },
  list: {
    subtitle: ["author", "team"],
    tags: ["content"],
    stats: ["pages", "fileType"],
    badge: [],
    rating: [],
  },
  detail: ["author", "team", "content", "pages", "fileType"],
  capabilities: {
    search: ["author", "team", "content", "pages", "fileType"],
    getList: ["author", "team", "content", "pages", "fileType"],
    getFavoriteComics: ["author", "team", "content", "pages", "fileType"],
    getComic: ["author", "team", "content", "pages", "fileType"],
  },
};
function unavailableDisplay() {
  return {state: "unavailable", reason: "absentInResponse"};
}
function displayItems(items) {
  return items.length ? {state: "value", items} : unavailableDisplay();
}
function displayText(value, navigation) {
  if (typeof value !== "string" || !value.trim()) return unavailableDisplay();
  return {state: "value", items: [{text: value.trim(), ...navigation}]};
}
function packDisplayFields(hook, values) {
  const fields = {};
  const supported = display.capabilities[hook];
  for (const id of Object.keys(display.fields)) {
    fields[id] = supported.includes(id)
      ? values[id] || unavailableDisplay()
      : {state: "unavailable", reason: "notProvidedByEndpoint"};
  }
  return fields;
}

defineSource({
  display,
  readingMode: "chapters",
  settings,
  favorites: { folders: true, create: true },
  searchFilters: filters,
  listFilters: filters,
  explore: [{ id: "library", title: "书库", target: { kind: "library" } }],

  async onAction({ key }, context) {
    if (key !== "connect") fail("unsupported", "未知操作。");
    const config = await connection(context);
    // Optional connection check using the already saved server address/API Key.
    // Test the actual browse endpoint, including No-Fun Mode; keep this read-only.
    // Do not fetch categories or mutate settings/storage here.
    const result = await request(config, "search", { start: 0, groupby_tanks: true });
    if (!Array.isArray(result.data)) fail("invalidData", "LANraragi 搜索结果格式错误。");
    return { message: "连接成功" };
  },

  async search({ query, page, filters = {} }, context) {
    return list(String(query || "").trim(), page, filters, undefined, false, "search", context);
  },

  async getCategories(_, context) {
    const items = await loadCategories(await connection(context));
    return [
      { title: "书库", items: [{ title: "全部", target: { kind: "category", id: "all" } }] },
      ...(items.length
        ? [
            {
              title: "分类",
              items: items.map((item) => ({
                title: item.label,
                target: { kind: "category", id: item.value },
              })),
            },
          ]
        : []),
    ];
  },

  async getList({ target, page, filters = {} }, context) {
    // Categories belong to explicit browse targets, never global settings.
    if (target && target.kind === "category") {
      if (typeof target.id !== "string" || !target.id.trim())
        fail("invalidData", "无效的分类 ID。");
      return list("", page, filters, target.id, false, "getList", context);
    }
    if (target && target.kind === "library") return list("", page, filters, undefined, false, "getList", context);
    fail("unsupported", "不支持的书库栏目。");
  },

  async getFavoriteFolders(_, context) {
    const config = await connection(context);
    const categories = await request(config, "categories");
    if (!Array.isArray(categories)) fail("invalidData", "LANraragi 分类列表格式错误。");
    return categories.map((category) => ({
      id: category.id,
      name: category.name || category.id,
      ...(!category.search && Array.isArray(category.archives)
        ? { count: category.archives.filter(isComic).length }
        : {}),
      capabilities: ["rename", "delete", ...(!category.search ? ["add", "remove"] : [])],
    }));
  },

  async getFavoriteComics({ folderId, page }, context) {
    if (typeof folderId !== "string" || !folderId.trim())
      fail("invalidData", "无效的收藏文件夹 ID。");
    return list("", page, {}, folderId, true, "getFavoriteComics", context);
  },

  async getFavoriteStates({ comicIds }, context) {
    // The host sends one four-request wave per hook to stay within its 30s budget.
    if (
      !Array.isArray(comicIds) ||
      comicIds.length > 4 ||
      new Set(comicIds).size !== comicIds.length
    )
      fail("invalidData", "收藏状态批次最多四册，且漫画 ID 不能重复。");
    comicIds.forEach(requireComic);
    if (comicIds.length === 0) return [];
    const config = await connection(context);
    const results = await Promise.all(
      comicIds.map(async (comicId) => {
        try {
          // This endpoint accepts both archive and Tankoubon IDs and returns
          // exact static memberships. Dynamic search matches are not favorites.
          const body = await request(config, "archives/" + comicId + "/categories");
          if (body.success !== 1 || !Array.isArray(body.categories))
            fail("invalidData", "LANraragi 收藏状态格式错误。");
          const folderIds = [];
          const seen = new Set();
          for (const category of body.categories) {
            if (
              !category ||
              typeof category.id !== "string" ||
              !category.id.trim() ||
              seen.has(category.id) ||
              category.search
            )
              fail("invalidData", "LANraragi 收藏状态包含无效或重复的静态分类。");
            seen.add(category.id);
            folderIds.push(category.id);
          }
          return { value: { comicId, isFavorited: folderIds.length > 0, folderIds } };
        } catch (error) {
          return { error };
        }
      }),
    );
    // Settle the entire wave before reporting a failure; never replace it with
    // an empty membership or leave requests running after the hook completes.
    const error = results.find((result) => result.error)?.error;
    if (error) throw error;
    return results.map((result) => result.value);
  },

  async createFavoriteFolder({ name }, context) {
    if (typeof name !== "string" || !name.trim()) fail("invalidData", "名称不能为空。");
    const result = await request(await connection(context), "categories", { name: name.trim() }, "PUT");
    return { id: result.category_id };
  },

  async renameFavoriteFolder({ folderId, name }, context) {
    const config = await connection(context);
    const path = "categories/" + encodeURIComponent(folderId);
    const current = await request(config, path);
    if (typeof name !== "string" || !name.trim()) fail("invalidData", "名称不能为空。");
    await request(config, path, { name: name.trim(), pinned: current.pinned == 1 }, "PUT");
  },

  async deleteFavoriteFolder({ folderId }, context) {
    await request(await connection(context), "categories/" + encodeURIComponent(folderId), {}, "DELETE");
  },

  async addFavorite({ folderId, comicIds }, context) {
    await changeMembers(folderId, comicIds, "PUT", context);
  },

  async removeFavorite({ folderId, comicIds }, context) {
    await changeMembers(folderId, comicIds, "DELETE", context);
  },

  async getComic({ comicId }, context) {
    return metadata(await connection(context), comicId);
  },

  async getChapter({ comicId, chapterId }, context) {
    const { archiveId, sectionId } = chapterLocation(comicId, chapterId);
    const config = await connection(context);
    const [tank, archiveMeta, body] = await Promise.all([
      isTank(comicId) ? tankMetadata(config, comicId) : null,
      archiveMetadata(config, archiveId),
      request(config, archivePath(archiveId, "files"), { force: false }),
    ]);
    if (tank && !tank.archives.includes(archiveId)) {
      fail("notFound", "该文件已不属于此 Tankoubon，请刷新目录。");
    }
    const sections = archiveSections(archiveMeta);
    const index = sections.findIndex((section) => section.id === sectionId);
    if (index < 0) fail("notFound", "章节划分已变化，请刷新目录。");
    const start = sections[index].start;
    const end = index + 1 < sections.length ? sections[index + 1].start - 1 : null;
    const title = sections[index].title;
    if (!Array.isArray(body.pages) || body.pages.length === 0)
      fail("invalidData", "漫画没有可阅读的页面，请检查服务端解压状态后重试。");
    if (start > body.pages.length || (end !== null && end > body.pages.length)) {
      fail("invalidData", "章节范围超出文件实际页数，请检查服务端目录。");
    }
    const stop = end === null ? body.pages.length : end;
    if (stop - start + 1 > 10000) fail("limitExceeded", "章节图片数量过多。");
    const pages = [];
    let bytes = 0;
    // Do not expand unrelated archive pages into full URLs and descriptors.
    for (let index = start - 1; index < stop; index++) {
      const page = { id: "page-" + (index + 1), path: imageUrl(config, body.pages[index]) };
      bytes += 128 + (page.id.length + page.path.length) * 2;
      if (bytes > 4 * 1024 * 1024) fail("limitExceeded", "章节图片列表过大。");
      pages.push(page);
    }
    return { title, pages };
  },

  async resolveImage({ comicId, chapterId, page }) {
    chapterLocation(comicId, chapterId);
    const config = await connection();
    return { url: imageUrl(config, page && page.path), headers: config.headers };
  },

  async resolveCover({ url }) {
    const config = await connection();
    return { url: imageUrl(config, url), headers: config.headers };
  },
});
