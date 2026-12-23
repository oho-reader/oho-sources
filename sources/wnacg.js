/* @oho-source
{
  "id": "wnacg",
  "name": "紳士漫畫",
  "version": "0.1.0",
  "apiVersion": 1
}
*/
/// <reference path="../oho.js" />

// Site configuration
/** @type {Setting[]} */
const WN_SETTINGS = [
  { key: "publishPage", type: "textfield", label: "发布页地址", default: "https://wnacglink.com/", address: { allowPath: true } },
  { key: "refreshDomains", type: "button", label: "刷新域名列表", actionLabel: "刷新" },
  { key: "refreshDomainsOnStart", type: "switch", label: "启动时刷新域名列表", default: true },
  {
    key: "domainSelection",
    type: "dropdown",
    label: "域名选择",
    default: "0",
    options: [{ value: "0", label: "自定义域名" }],
  },
  {
    key: "domain0",
    type: "textfield",
    label: "自定义域名",
    default: "wnacg.com",
    address: { allowPath: false },
  },
  {
    key: "login",
    type: "button",
    label: "网页登录（支持滑块验证）",
    role: "login",
    loggedIn: false,
  },
  { key: "logout", type: "button", label: "注销", role: "logout" },
];
const WN_GROUPS = [
  ["最新", ["最新"], [null]],
  [
    "同人誌",
    ["同人誌", "漢化", "日語", "English", "CG畫集", "3D漫畫", "寫真Cosplay"],
    [5, 1, 12, 16, 2, 22, 3],
  ],
  ["單行本", ["單行本", "漢化", "日語", "English"], [6, 9, 13, 17]],
  ["雜誌短篇", ["雜誌短篇", "漢化", "日語", "English"], [7, 10, 14, 18]],
  ["韓漫", ["韓漫", "漢化", "生肉"], [19, 20, 21]],
];
const WN_CARDS = "div.grid div.gallary_wrap > ul.cc > li";
// Source HTML parsers target the desktop layout, independently of the login WebView.
const WN_DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WN_MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
// Domain discovery and short-lived reading cache
let wnBoot = null;
let wnRefreshing = null;
const wnImageCache = new Map();
let wnImageWork = Promise.resolve();
const WN_IMAGE_BYTES = 4 * 1024 * 1024;
function wnTrimImageCache() {
  let bytes = 0;
  for (const [key, entry] of wnImageCache) {
    if (entry.expires <= Date.now()) wnImageCache.delete(key);
    else bytes += entry.bytes;
  }
  while (wnImageCache.size > 8 || bytes > WN_IMAGE_BYTES) {
    const key = wnImageCache.keys().next().value;
    bytes -= wnImageCache.get(key).bytes;
    wnImageCache.delete(key);
  }
}
// Validation, HTML helpers and site requests
function wnError(code, message) {
  return new oho.Error(code, message);
}
function wnId(value) {
  const id = String(value == null ? "" : value);
  if (!/^\d{1,24}$/.test(id)) throw wnError("invalidData", "无效的紳士漫畫编号");
  return id;
}
function wnPage(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw wnError("invalidData", "无效的页码");
  return value;
}
async function wnSelect(html, selector) {
  if (typeof html !== "string" || !html.trim()) return [];
  return oho.html.select(html, selector);
}
async function wnFirst(html, selector) {
  return (await wnSelect(html, selector))[0] || null;
}
async function wnText(html, selector) {
  return ((await wnFirst(html, selector))?.text || "").trim();
}
async function wnAttr(html, selector, name) {
  return (await wnFirst(html, selector))?.attributes[name] || "";
}
function wnMedia(value, base) {
  const url = String(value || "").trim();
  // The site actually emits ////host/path for some detail covers.
  const resolved = /^\/{2,}/.test(url)
    ? "https:" + url.replace(/^\/+/, "//")
    : url.startsWith("/")
      ? base + url
      : url;
  if (!/^https?:\/\/[^\s/@?#\\]+(?:\/[^\s\\]*)?$/i.test(resolved)) {
    throw wnError("invalidData", "无效的图片地址");
  }
  return resolved;
}
async function wnDomains() {
  const saved = await oho.storage.get("domains");
  return Array.isArray(saved)
    ? saved.filter(
        (value) => typeof value === "string" && /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(value),
      )
    : [];
}
function wnRefreshDomains(context) {
  if (!wnRefreshing) {
    wnRefreshing = wnFetchDomains(context).finally(() => {
      wnRefreshing = null;
    });
  }
  return wnRefreshing;
}
const wnSyncedMirrors = new Set();

function wnPublishUrl(url) {
  const value = String(url || "").trim();
  const origin = wnOrigin(value);
  if (!origin) return null;
  return value === origin ? origin + "/" : value;
}
function wnResolveSibling(baseUrl, file) {
  const clean = String(baseUrl || "").split(/[?#]/, 1)[0];
  const origin = wnOrigin(clean);
  if (!origin) return null;
  const path = clean.slice(origin.length);
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "/";
  return origin + dir + file;
}
function wnExtractJsonObject(source, startIndex) {
  const open = source.indexOf("{", startIndex);
  if (open < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(open, i + 1));
          return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
        } catch (_) {
          return null;
        }
      }
    }
  }
  return null;
}
function wnParsePublishConfig(config) {
  if (!config || typeof config !== "object") return { domains: [], publishers: [] };
  const domains = [];
  if (Array.isArray(config.sites)) {
    for (const site of config.sites) {
      const origin = wnOrigin(site && typeof site === "object" ? site.url : site);
      if (!origin) continue;
      const address = origin.replace(/^http:/, "https:");
      if (!domains.includes(address)) domains.push(address);
    }
  }
  const publishers = [];
  for (const candidate of [config.releasePageUrl, config.releaseBackupUrl]) {
    const publishUrl = wnPublishUrl(candidate);
    if (publishUrl && !publishers.includes(publishUrl)) publishers.push(publishUrl);
  }
  return { domains, publishers };
}
async function wnParsePublishBody(body, finalUrl, context) {
  const trimmed = body.trim();
  let config = null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) config = parsed;
    } catch (_) {}
  } else {
    const match = /\bwindow\.__INITIAL_CONFIG__\s*=\s*(?=\{)/.exec(body);
    if (match) config = wnExtractJsonObject(body, match.index + match[0].length);
  }
  if (!config && /['"]\.\/config\.json\b/.test(body)) {
    const configUrl = wnResolveSibling(finalUrl, "config.json");
    if (configUrl) {
      try {
        const res = await oho.http.request({ url: configUrl, timeoutMs: 4000 }, context);
        if (res.status === 200 && typeof res.body === "string") {
          const parsed = JSON.parse(res.body);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) config = parsed;
        }
      } catch (_) {}
    }
  }
  if (config) {
    const result = wnParsePublishConfig(config);
    if (result.domains.length) return result;
  }
  // Fallback for legacy publish page markup (.content-top > ul > li).
  const domains = [];
  const publishers = [];
  for (const row of await wnSelect(body, ".content-top > ul > li")) {
    const mirror = /紳士漫畫最新地址/.test(row.text);
    const publisher = /發[佈布]頁地址/.test(row.text);
    if (!mirror && !publisher) continue;
    for (const link of await wnSelect(row.html, "a[href]")) {
      const href = link.attributes.href || "";
      const origin = wnOrigin(href);
      if (!origin) continue;
      if (mirror) {
        const address = origin.replace(/^http:/, "https:");
        if (!domains.includes(address)) domains.push(address);
      } else {
        const publishUrl = wnPublishUrl(href);
        if (publishUrl && !publishers.includes(publishUrl)) publishers.push(publishUrl);
      }
    }
  }
  return { domains, publishers };
}
async function wnFetchDomains(context) {
  const [configured, saved] = await Promise.all([
    oho.settings.get("publishPage"),
    oho.storage.get("publishPages"),
  ]);
  const urls = [...new Set([configured, ...(Array.isArray(saved) ? saved : [])].map(wnPublishUrl))]
    .filter(Boolean).slice(0, 4);
  const responses = await Promise.all(
    urls.map(async (url) => {
      try {
        const res = await oho.http.request({ url, timeoutMs: 4000 }, context);
        if (res.status !== 200 || typeof res.body !== "string") return null;
        return { url, res };
      } catch (_) {
        return null;
      }
    }),
  );
  for (const entry of responses) {
    if (!entry) continue;
    const { url, res } = entry;
    const finalUrl = wnPublishUrl(res.url) || url;
    const { domains, publishers } = await wnParsePublishBody(res.body, finalUrl, context);
    if (!domains.length) continue;
    await oho.storage.set("publishPages", [...new Set([...publishers, finalUrl])]);
    await oho.storage.set("domains", domains);
    return true;
  }
  return false; // Discovery failure never destroys the saved list.
}
async function wnBase(start = true, context) {
  if (start && !wnBoot) {
    wnBoot = (async () => {
      if (await oho.settings.get("refreshDomainsOnStart")) await wnRefreshDomains(context);
    })();
  }
  if (start) await wnBoot;
  const selected = (await oho.settings.get("domainSelection")) || "0";
  if (selected === "0") {
    const base = await oho.settings.get("domain0");
    if (!base) throw wnError("invalidData", "未设置自定义域名");
    return base;
  }
  if (!(await wnDomains()).includes(selected))
    throw wnError("invalidData", "所选域名不可用，请先刷新域名列表");
  return selected;
}
async function wnRequest(base, path, body, timeoutMs = 10000, userAgent, context, syncAccount = userAgent === undefined) {
  if (syncAccount) {
    const account = await oho.storage.get("account");
    if (account) {
      const origin = account.origin || account.base;
      if (account.base === base) {
        base = origin;
      } else if (wnOrigin(base) !== wnOrigin(origin)) {
        const syncKey = origin + "->" + base;
        if (!wnSyncedMirrors.has(syncKey)) {
          // Explicit mirror reuse: re-scope the current login cookies to the selected host.
          // Whether the server accepts them is determined by the real request, not a base guard.
          const cookies = await oho.cookies.get(origin + "/");
          await oho.cookies.set(base + "/", cookies.map(({ domain, ...cookie }) => cookie));
          wnSyncedMirrors.add(syncKey);
        }
      }
    }
  }
  if (userAgent === undefined) userAgent = WN_DESKTOP_UA;
  const headers = userAgent ? { "User-Agent": userAgent } : {};
  if (body !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded";
  const res = await oho.http.request({
    url: base + path,
    timeoutMs,
    headers,
    ...(body !== undefined ? { method: "POST", body } : {}),
  }, context);
  if (res.status === 401 || res.status === 403)
    throw wnError("loginRequired", "请登录紳士漫畫或检查站点访问权限");
  if (res.status === 404) throw wnError("notFound", "内容不存在");
  if (res.status !== 200 || typeof res.body !== "string")
    throw wnError("requestFailed", "紳士漫畫请求失败（HTTP " + res.status + "）");
  if (/id=["']login_form["']/.test(res.body) || /您沒有權限，需要登錄/.test(res.body))
    throw wnError("loginRequired", "请先登录紳士漫畫");
  return res.body;
}
async function wnAuthBase(context) {
  const base = await wnBase(true, context);
  if (!(await oho.storage.get("account")))
    throw wnError("loginRequired", "请先登录紳士漫畫");
  return base;
}
// List snapshots and context-bound thumbnail cursors
async function wnPages(html) {
  let total = 1;
  for (const node of await wnSelect(
    html,
    "div.f_left.paginator a, div.f_left.paginator .thispage",
  )) {
    const link = /-page-(\d+)(?:-|\.)/.exec(node.attributes.href || "");
    const text = node.text.trim();
    const page = link ? Number(link[1]) : /^\d+$/.test(text) ? Number(text) : 0;
    if (Number.isSafeInteger(page)) total = Math.max(total, page);
  }
  return total;
}
async function wnCards(html, base, hook = "getList", selector = WN_CARDS) {
  const nodes = await wnSelect(html, selector);
  return Promise.all(
    nodes.map(async (node) => {
      const [href, title, cover, info] = await Promise.all([
        wnAttr(node.html, "div.pic_box > a", "href"),
        wnText(node.html, "div.info > div.title > a"),
        wnAttr(node.html, "div.pic_box > a > img", "src"),
        wnText(node.html, "div.info > div.info_col"),
      ]);
      const id = /-aid-(\d+)/.exec(href)?.[1];
      if (!id || !title) throw wnError("invalidData", "漫画列表格式异常");
      const count = /[\d,]+\s*張圖片/.exec(info)?.[0].replace(/\s+/g, "");
      const date = /\d{4}-\d{2}-\d{2}/.exec(info)?.[0];
      return {
        id,
        title,
        fields: packDisplayFields(hook, {pages: displayText(count), posted: displayText(date)}),
        ...(cover ? { coverUrl: wnMedia(cover, base) } : {}),
      };
    }),
  );
}
function wnAlbumPath(value, base) {
  const path = String(value || "").replace(base, "");
  if (!/^\/albums(?:-[a-z0-9_%.-]+)?\.html$/i.test(path))
    throw wnError("invalidData", "无效的分类地址");
  return path;
}
function wnCursor(cursor, base, id, kind) {
  if (cursor == null) return { page: 1, offset: 0 };
  let data;
  try {
    data = JSON.parse(cursor);
  } catch (_) {
    throw wnError("invalidData", "无效的分页标记");
  }
  if (
    !data ||
    typeof data !== "object" ||
    data.base !== base ||
    data.id !== id ||
    data.kind !== kind ||
    !Number.isSafeInteger(data.offset) ||
    data.offset < 0
  )
    throw wnError("invalidData", "分页标记已失效");
  return { page: wnPage(data.page), offset: data.offset };
}
function wnNext(base, id, page, offset, kind) {
  return JSON.stringify({ base, id, page, offset, kind });
}
function wnDetailPath(id, page = 1) {
  return `/photos-index-page-${page}-aid-${wnId(id)}.html?order=asc&mode=list`;
}
async function wnDetailHtml(base, id, page = 1, context) {
  const path = wnDetailPath(id, page);
  const desktop = await wnRequest(base, path, undefined, undefined, undefined, context);
  if (desktop.trim()) return desktop;
  return wnRequest(base, path, undefined, undefined, WN_MOBILE_UA, context, true);
}
// Decode only string literals. Never eval script returned by a remote website.
function wnString(literal) {
  const quote = literal[0];
  if ((quote !== '"' && quote !== "'") || literal[literal.length - 1] !== quote)
    throw wnError("invalidData", "图片数据格式异常");
  return literal.slice(1, -1).replace(/\\(?:u[0-9a-f]{4}|x[0-9a-f]{2}|\r?\n|.)/gi, (escape) => {
    const token = escape.slice(1);
    if (token[0] === "u" || token[0] === "x")
      return String.fromCharCode(parseInt(token.slice(1), 16));
    const known = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" };
    return /\r?\n/.test(token) ? "" : (known[token] ?? token);
  });
}
// Reading descriptors reconstructed from comic/chapter IDs
async function wnImages(base, id, context) {
  id = wnId(id);
  const key = base + ":" + id;
  wnTrimImageCache();
  const cached = wnImageCache.get(key);
  if (cached && cached.expires > Date.now()) {
    if (context) await oho.log('Reusing cached gallery images', context,
      {related: cached.context, cacheHit: true, comicId: id});
    return cached.promise;
  }
  const entry = { expires: Date.now() + 60000, bytes: 0, promise: null, context };
  // Parsing duplicates the HTML and produces a descriptor tree. Admit one
  // such working set at a time, independently of the retained-cache budget.
  entry.promise = wnImageWork.then(async () => {
    const body = await wnRequest(base, `/photos-gallery-aid-${id}.html`, undefined, undefined, undefined, context);
    if (body.length * 2 > 8 * 1024 * 1024)
      throw wnError("limitExceeded", "漫画图片列表页面过大");
    const decoded = body.replace(
      /document\.write(?:ln)?\(\s*("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')\s*\)\s*;?/g,
      (_, literal) => wnString(literal),
    );
    const list = /\b(?:var|let|const)\s+imglist\s*=\s*\[([\s\S]*?)\]\s*;/.exec(decoded)?.[1];
    if (!list) throw wnError("invalidData", "未找到漫画图片列表");
    const pages = [];
    let bytes = 0;
    const pattern =
      /\burl\s*:\s*(?:fast_img_host\s*\+\s*)?("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')/g;
    for (const match of list.matchAll(pattern)) {
      const url = wnString(match[1]);
      // Relative paths here are bookmark prompts, not comic pages.
      if (!/^(?:https?:)?\/\//i.test(url)) continue;
      const page = { id: String(pages.length + 1), url: wnMedia(url, base) };
      bytes += 128 + (page.id.length + page.url.length) * 2;
      if (pages.length >= 10000 || bytes > WN_IMAGE_BYTES)
        throw wnError("limitExceeded", "漫画图片列表过大");
      pages.push(page);
    }
    if (!pages.length) throw wnError("invalidData", "漫画图片列表为空");
    entry.bytes = bytes;
    wnTrimImageCache();
    return pages;
  });
  wnImageWork = entry.promise.then(() => {}, () => {});
  entry.promise.catch(() => {
    if (wnImageCache.get(key) === entry) wnImageCache.delete(key);
  });
  wnImageCache.delete(key);
  wnImageCache.set(key, entry);
  wnTrimImageCache();
  return entry.promise;
}
async function wnReading(base, id, context) {
  const [pages, html] = await Promise.all([wnImages(base, id, context), wnDetailHtml(base, id, 1, context)]);
  const title = (await wnText(html, "div.userwrap > h2")) || (await wnText(html, "#comicName"));
  if (!title) throw wnError("invalidData", "漫画标题缺失");
  return { title, pages };
}
// Favorite folders and confirmed membership writes
async function wnFolders(base, userAgent, context) {
  const html = await wnRequest(base, "/users-addfav-id-210814.html", undefined, 10000, userAgent, context);
  const folders = [];
  for (const option of await wnSelect(html, "option")) {
    const id = option.attributes.value;
    if (!id || folders.some((folder) => folder.id === id)) continue;
    folders.push({
      id: wnId(id),
      name: option.text.trim() || id,
      capabilities: ["delete", "add", "remove"],
    });
  }
  if (!folders.length && !(await wnFirst(html, "select")))
    throw wnError("invalidData", "未找到收藏夹");
  return folders;
}
async function wnFavorites(base, folderId, page, context) {
  // The favorites endpoint uses a doubled .html suffix.
  const html = await wnRequest(
    base,
    `/users-users_fav-page-${wnPage(page)}-c-${wnId(folderId)}.html.html`,
    undefined, undefined, undefined, context,
  );
  const items = [];
  for (const node of await wnSelect(html, "div.asTB")) {
    const href = await wnAttr(node.html, "div.box_cel.u_listcon > p.l_title > a", "href");
    const id = /-aid-(\d+)/.exec(href)?.[1];
    if (!id) continue;
    const title = await wnText(node.html, "div.box_cel.u_listcon > p.l_title > a");
    const cover = await wnAttr(node.html, "div.asTBcell.thumb > div > img", "src");
    const time = (await wnText(node.html, "div.box_cel.u_listcon > p.l_catg > span"))
      .replace("創建時間：", "")
      .trim();
    const del = await wnAttr(node.html, "div.box_cel.u_listcon > p.alopt > a", "onclick");
    const favoriteId = /del-id-(\d+)/.exec(del)?.[1];
    if (!title || !favoriteId) throw wnError("invalidData", "收藏列表格式异常");
    // The server's local timestamp has no known zone: do not invent addedAt.
    items.push({
      id,
      title,
      favoriteId,
      fields: packDisplayFields("getFavoriteComics", {posted: displayText(time)}),
      ...(cover ? { coverUrl: wnMedia(cover, base) } : {}),
    });
  }
  return { items, totalPages: await wnPages(html) };
}
async function wnMutation(base, path, body, context) {
  const text = await wnRequest(base, path, body, 8000, undefined, context);
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    /* Some endpoints return plain text/HTML. */
  }
  if (
    data &&
    (data.ret === false ||
      data.ret === 0 ||
      data.status === false ||
      data.status === 0 ||
      data.success === false ||
      data.success === 0 ||
      data.error)
  ) {
    throw wnError("requestFailed", "紳士漫畫未能完成收藏操作");
  }
}
// Adding is explicit, not a toggle. Use only the write response for confirmation;
// never scan bookshelf pages before or after this operation.
async function wnAddFavorite(base, folderId, comicId, context) {
  let text;
  try {
    text = await wnRequest(
      base,
      `/users-save_fav-id-${comicId}.html`,
      "favc_id=" + encodeURIComponent(folderId),
      8000,
      undefined, context,
    );
  } catch (error) {
    if (error.code === "loginRequired" || error.code === "notFound") throw error;
    throw wnError("outcomeUnknown", "收藏请求结果未知，请到网站核对；未自动重试");
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw wnError("outcomeUnknown", "收藏响应无法确认，请到网站核对；未自动重试");
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw wnError("outcomeUnknown", "收藏响应无法确认，请到网站核对；未自动重试");
  const flags = [data.ret, data.success, data.status];
  if (data.error || flags.some((value) => value === false || value === 0))
    throw wnError("requestFailed", "紳士漫畫未能完成收藏操作");
  if (!flags.some((value) => value === true || value === 1))
    throw wnError("outcomeUnknown", "收藏响应无法确认，请到网站核对；未自动重试");
}
function wnOrigin(url) {
  const match = /^(https?):\/\/([a-z0-9.-]+)(:\d+)?(?:[/?#]|$)/i.exec(String(url || ""));
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const port = match[3] || "";
  return scheme + "://" + match[2].toLowerCase() +
    ((scheme === "https" && port === ":443") || (scheme === "http" && port === ":80") ? "" : port);
}

async function wnVerifyLogin(base, userAgent, context) {
  // Account access, not the markup of one album's add-to-favorites dialog, proves login.
  const html = await wnRequest(base, "/users-index.html", undefined, 10000, userAgent, context);
  for (const node of await wnSelect(html, "a[href]")) {
    const href = String(node.attributes.href || "").replace(/&amp;/g, "&");
    const path = href.replace(/^https?:\/\/[^/]+/i, "");
    if (/^\/(?:users-logout(?:-[a-z0-9_-]+)?\.html|(?:index\.php)?\?ctl=users&act=logout)(?:[?#&]|$)/i.test(path))
      return;
  }
  // Mobile templates use the account avatar link instead of the desktop account menu.
  if (await wnFirst(html, 'a.icon.head[href="/users-index.html"]')) return;
  throw wnError("loginRequired", "网页登录凭证未能通过验证，请确认已完成登录后再点击完成");
}

// Keep browser credentials host-only and verify them before replacing account state.
async function wnLogin(context) {
  const base = await wnBase(true, context);
  const auth = await oho.webview.open({
    url: base + "/users-login.html",
    title: "紳士漫畫：登录并完成滑块验证后，点击完成",
  });
  const origin = wnOrigin(auth.url);
  if (!origin) throw wnError("invalidData", "无法读取登录完成后的网页地址");
  const host = origin.replace(/^https?:\/\//, "").replace(/:\d+$/, "");
  const cookies = [];
  const seen = new Set();
  for (const cookie of auth.cookies || []) {
    if (wnOrigin(cookie.url) !== origin) continue;
    const domain = String(cookie.domain || host).replace(/^\./, "").toLowerCase();
    if (domain !== host && !(domain.includes(".") && host.endsWith("." + domain))) continue;
    if (!cookie.name || typeof cookie.value !== "string") continue;
    const key = cookie.name + "\n" + (cookie.path || "/");
    if (seen.has(key)) continue;
    seen.add(key);
    cookies.push({
      name: cookie.name,
      value: cookie.value,
      path: cookie.path || "/",
      secure: cookie.secure ?? origin.startsWith("https:"),
      httpOnly: cookie.httpOnly ?? true,
      ...(cookie.expires ? { expires: cookie.expires } : {}),
    });
  }
  if (!cookies.length)
    throw wnError("loginRequired", "未找到登录凭证，请完成网站登录后再点击完成");
  const account = await oho.storage.get("account");
  const previous = new Map();
  // clear() affects the entire source jar, so preserve all configured hosts for rollback.
  for (const url of new Set([origin, base, account?.origin, account?.base, await wnBase(false), ...(await wnDomains())])) {
    if (url) previous.set(url, await oho.cookies.get(url + "/"));
  }
  const userAgent = WN_DESKTOP_UA;
  try {
    await oho.cookies.clear();
    await oho.cookies.set(origin + "/", cookies);
    await wnVerifyLogin(origin, userAgent, context);
    await oho.storage.set("account", { base, origin, userAgent });
    wnImageCache.clear();
    return { message: "登录成功" };
  } catch (error) {
    await oho.cookies.clear();
    for (const [url, saved] of previous) await oho.cookies.set(url + "/", saved);
    if (account) await oho.storage.set("account", account);
    else await oho.storage.remove("account");
    throw error;
  }
}

// Source hooks

// Declarative display and source-owned formatting. Missing parsed values are not clears.
const display = {
  fields: {
    category: {label: "分類", type: "text", action: "search"},
    content: {label: "標籤", type: "text", action: "search"},
    pages: {label: "頁數", type: "text", action: "none"},
    chapters: {label: "章節", type: "text", action: "none"},
    uploader: {label: "上傳者", type: "text", action: "none"},
    posted: {label: "时间", type: "text", action: "none"},
  },
  list: {
    subtitle: [],
    tags: ["category", "content"],
    stats: ["pages", "chapters", "posted"],
    badge: [],
    rating: [],
  },
  detail: ["category", "content", "pages", "chapters", "uploader", "posted"],
  capabilities: {
    getHome: ["pages", "posted"],
    getList: ["pages", "posted"],
    search: ["pages", "posted"],
    getComic: ["category", "content", "pages", "chapters", "uploader", "posted"],
    getFavoriteComics: ["pages", "posted"],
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
  settings: WN_SETTINGS,
  readingMode: "gallery",
  explore: [{ id: "home", title: "首页", target: { kind: "home" } }],
  favorites: { folders: true, create: true, state: "none" },
  async getSettings() {
    const domains = await wnDomains();
    const account = await oho.storage.get("account");
    return WN_SETTINGS.map((setting) =>
      setting.key === "domainSelection"
        ? {
            ...setting,
            options: [
              { value: "0", label: "自定义域名" },
              ...domains.map((value) => ({ value, label: value.replace(/^https:\/\//, "") })),
            ],
          }
        : setting.key === "login"
          ? { ...setting, loggedIn: !!account }
          : setting,
    );
  },
  async onAction({ key }, context) {
    if (key === "refreshDomains") {
      const refreshed = await wnRefreshDomains(context);
      wnBoot = Promise.resolve();
      return { message: refreshed ? "域名列表已更新" : "刷新失败，已保留原域名列表" };
    }
    if (key === "logout") {
      await oho.cookies.clear();
      await oho.storage.remove("account");
      wnImageCache.clear();
      return null;
    }
    if (key !== "login") throw wnError("unsupported", "未知操作");
    return wnLogin(context);
  },
  async onSettingChanged() {
    wnImageCache.clear();
    return null;
  },
  async getCategories() {
    return [
      ...WN_GROUPS.map(([title, names, ids]) => ({
        title,
        items: names.map((name, i) => ({
          title: name,
          target: {
            kind: "category",
            path: ids[i] == null ? "/albums.html" : `/albums-index-cate-${ids[i]}.html`,
          },
        })),
      })),
      { title: "排行", items: [{ title: "排行", target: { kind: "ranking" } }] },
    ];
  },
  async getListFilters({ target }) {
    return target.kind === "ranking"
      ? [
          {
            key: "period",
            type: "dropdown",
            label: "排行",
            default: "day",
            options: [
              { value: "day", label: "日" },
              { value: "week", label: "周" },
              { value: "month", label: "月" },
            ],
          },
        ]
      : [];
  },
  async getHome(_, context) {
    const base = await wnBase(true, context);
    const html = await wnRequest(base, "/", undefined, undefined, undefined, context);
    const titles = await wnSelect(html, "div.title_sort");
    const blocks = await wnSelect(html, "div.bodywrap");
    if (!titles.length || titles.length !== blocks.length)
      throw wnError("invalidData", "首页格式异常");
    const sections = [];
    for (let i = 0; i < titles.length; i++) {
      const title = (await wnText(titles[i].html, "div.title_h2")).replace(/\s+/g, "");
      const path = wnAlbumPath(await wnAttr(titles[i].html, "div.r > a", "href"), base);
      sections.push({
        id: path,
        title,
        comics: await wnCards(blocks[i].html, base, "getHome", "div.gallary_wrap > ul.cc > li"),
        more: { kind: "category", path },
      });
    }
    return { sections };
  },
  async getList({ target, page, filters = {} }, context) {
    const base = await wnBase(true, context);
    wnPage(page);
    let path;
    if (target.kind === "ranking") {
      const period = filters.period || "day";
      if (!["day", "week", "month"].includes(period))
        throw wnError("invalidData", "无效的排行周期");
      path = `/albums-favorite_ranking-page-${page}-type-${period}.html`;
    } else if (target.kind === "category") {
      const original = wnAlbumPath(target.path, base).replace(/-page-\d+/g, "");
      const suffix = original.slice(7, -5).replace(/^-index/, "");
      path = `/albums-index-page-${page}${suffix}.html`;
    } else {
      throw wnError("invalidData", "无效的分类");
    }
    const html = await wnRequest(base, path, undefined, undefined, undefined, context);
    return { items: await wnCards(html, base), totalPages: await wnPages(html) };
  },
  async search({ query, page }, context) {
    const base = await wnBase(true, context);
    const html = await wnRequest(
      base,
      `/search/?q=${encodeURIComponent(query)}&f=_all&s=create_time_DESC&syn=yes&p=${wnPage(page)}`,
      undefined, undefined, undefined, context,
    );
    const items = await wnCards(html, base, "search");
    const count = (await wnText(html, "p.result > b")).replace(/,/g, "");
    return {
      items,
      ...(/^\d+$/.test(count) ? { totalPages: Math.max(1, Math.ceil(Number(count) / 24)) } : {}),
    };
  },
  async getComic({ comicId }, context) {
    const base = await wnBase(true, context);
    const id = wnId(comicId);
    const html = await wnDetailHtml(base, id, 1, context);
    const desktopTitle = await wnText(html, "div.userwrap > h2");
    if (!desktopTitle) {
      const mobileTitle = await wnText(html, "#comicName");
      if (!mobileTitle) throw wnError("invalidData", "漫画详情格式异常");
      const [chList, chMore, chNodes, category, countText, tagNodes, uploader, descText, cover] =
        await Promise.all([
          wnFirst(html, "#dv-ch-list"),
          wnFirst(html, "#dv-ch-more"),
          wnSelect(html, "#dv-ch-list > li[data-chid]"),
          wnText(html, 'div.Introduct_Sub a[href*="albums-index-cate-"]'),
          wnText(html, "div.Introduct_Sub span.date"),
          wnSelect(html, "#mo-tags-wrap a.dv-tag"),
          wnText(html, "div.Introduct_Sub a.introName"),
          wnText(html, "div.dv-desc-text"),
          wnAttr(html, "#Cover > img", "src"),
        ]);
      const series = !!chList;
      const count = countText.split(/[·・]/)[0].trim();
      const content = tagNodes
        .map((item) => item.text.trim())
        .filter(Boolean)
        .map((text) => ({ text, query: text }));
      const values = {
        [series ? "chapters" : "pages"]: displayText(count),
        category: displayText(category, category ? { query: category } : undefined),
        content: displayItems(content),
        uploader: displayText(uploader),
      };
      const cleanedDesc = descText
        .replace(/^(?:簡介|简介)\s*[：:]\s*/, "")
        .trim();
      const description = /^(?:暫無簡介|暂无简介)$/.test(cleanedDesc) ? "" : cleanedDesc;
      const chapters = [];
      if (series) {
        const seen = new Set();
        let bytes = 0;
        const pushChapter = (rawId, rawTitle) => {
          const chId = wnId(rawId);
          if (seen.has(chId)) return false;
          seen.add(chId);
          const chapter = {
            id: chId,
            title: String(rawTitle || "").trim() || chId,
            order: chapters.length + 1,
          };
          bytes += 128 + JSON.stringify(chapter).length * 2;
          if (chapters.length >= 10000 || bytes > 4 * 1024 * 1024)
            throw wnError("limitExceeded", "章节目录过大");
          chapters.push(chapter);
          return true;
        };
        const firstTitles = await Promise.all(
          chNodes.map((node) => wnAttr(node.html, "a", "title")),
        );
        for (let i = 0; i < chNodes.length; i++) {
          pushChapter(
            chNodes[i].attributes["data-chid"],
            firstTitles[i] || chNodes[i].text.trim(),
          );
        }
        const total = Number(chMore?.attributes["data-total"]) || chapters.length;
        const limit = Math.max(1, Number(chMore?.attributes["data-limit"]) || 12);
        const totalPages = Math.max(1, Math.ceil(total / limit));
        if (totalPages > 1000) throw wnError("limitExceeded", "章节目录过大");
        if (totalPages > 1) {
          const pageLists = new Array(totalPages - 1);
          let nextPage = 2;
          const workers = [];
          for (let w = 0; w < Math.min(4, totalPages - 1); w++) {
            workers.push(
              (async () => {
                while (nextPage <= totalPages) {
                  const page = nextPage++;
                  const text = await wnRequest(
                    base,
                    `/?ctl=photos&act=chapters&sid=${id}&page=${page}&order=asc`,
                    undefined,
                    undefined,
                    WN_MOBILE_UA,
                    context,
                    true,
                  );
                  let data;
                  try {
                    data = JSON.parse(text);
                  } catch (_) {
                    throw wnError("invalidData", "章节目录格式异常");
                  }
                  if (!data || data.code !== 0 || !Array.isArray(data.list))
                    throw wnError("invalidData", "章节目录格式异常");
                  pageLists[page - 2] = data.list;
                }
              })(),
            );
          }
          await Promise.all(workers);
          for (let i = 0; i < pageLists.length; i++) {
            let added = 0;
            for (const item of pageLists[i]) {
              const name = String(item?.name || "").trim();
              const idx = item?.idx;
              const title = name
                ? idx != null
                  ? `第${idx}話《${name}》`
                  : name
                : idx != null
                  ? `第 ${idx} 話`
                  : "";
              if (pushChapter(item?.id, title)) added++;
            }
            if (!added && i < pageLists.length - 1)
              throw wnError("invalidData", "章节目录为空或重复");
          }
        }
        if (!chapters.length) throw wnError("invalidData", "章节目录为空或重复");
      }
      return {
        id,
        title: mobileTitle,
        readingMode: series ? "chapters" : "gallery",
        ...(series ? { chapters } : {}),
        fields: packDisplayFields("getComic", values),
        description: description || null,
        ...(cover ? { coverUrl: wnMedia(cover, base) } : {}),
      };
    }
    const title = desktopTitle;
    const [srPub, labels, tagNodes, uploader, paragraphs, cover] = await Promise.all([
      wnFirst(html, "#sr_pub"),
      wnSelect(html, "div.asTBcell.uwconn > label"),
      wnSelect(html, "div.asTBcell.uwconn a.tagshow"),
      wnText(html, "div.asTBcell.uwuinfo > a > p"),
      wnSelect(html, "div.asTBcell.uwconn > p"),
      wnAttr(html, "div.userwrap > div.asTB > div.asTBcell.uwthumb > img", "src"),
    ]);
    const series = !!srPub;
    const labelText = index => labels[index]?.text.split(/[：:]/).slice(1).join("：").trim();
    const category = labelText(0);
    const content = tagNodes
      .map(item => item.text.trim()).filter(Boolean).map(text => ({text, query: text}));
    const values = {
      [series ? "chapters" : "pages"]: displayText(labelText(1)),
      category: displayText(category, category ? {query: category} : undefined),
      content: displayItems(content),
      uploader: displayText(uploader),
    };
    const description = paragraphs
      .map((node) => node.text.trim())
      .filter(Boolean)
      .join("\n")
      .replace(/^(?:簡介|简介)\s*[：:]\s*/, "")
      .trim();
    const chapters = [];
    if (series) {
      const seen = new Set();
      const totalPages = await wnPages(html);
      if (totalPages > 1000) throw wnError("limitExceeded", "章节目录过大");
      const pageHtmls = new Array(totalPages);
      pageHtmls[0] = html;
      if (totalPages > 1) {
        let nextPage = 2;
        const workers = [];
        for (let w = 0; w < Math.min(4, totalPages - 1); w++) {
          workers.push(
            (async () => {
              while (nextPage <= totalPages) {
                const page = nextPage++;
                pageHtmls[page - 1] = await wnRequest(
                  base,
                  wnDetailPath(comicId, page),
                  undefined,
                  undefined,
                  undefined,
                  context,
                );
              }
            })(),
          );
        }
        await Promise.all(workers);
      }
      let bytes = 0;
      for (let page = 1; page <= totalPages; page++) {
        const pageHtml = pageHtmls[page - 1];
        if (await wnPages(pageHtml) !== totalPages)
          throw wnError("invalidData", "章节目录已改变，请刷新");
        let added = 0;
        for (const node of await wnSelect(pageHtml, "a[data-chid]")) {
          const id = wnId(node.attributes["data-chid"]);
          if (seen.has(id)) continue;
          seen.add(id);
          const chapter = { id, title: node.text.trim() || id, order: chapters.length + 1 };
          bytes += 128 + JSON.stringify(chapter).length * 2;
          if (chapters.length >= 10000 || bytes > 4 * 1024 * 1024)
            throw wnError("limitExceeded", "章节目录过大");
          chapters.push(chapter);
          added++;
        }
        if (!added && (page === 1 || page < totalPages))
          throw wnError("invalidData", "章节目录为空或重复");
      }
    }
    return {
      id: wnId(comicId),
      title,
      readingMode: series ? "chapters" : "gallery",
      ...(series ? { chapters } : {}),
      fields: packDisplayFields("getComic", values),
      description: description || null,
      ...(cover ? { coverUrl: wnMedia(cover, base) } : {}),
    };
  },
  async getGallery({ comicId }, context) {
    const base = await wnBase(true, context);
    return wnReading(base, wnId(comicId), context);
  },
  async getChapter({ comicId, chapterId }, context) {
    wnId(comicId);
    const base = await wnBase(true, context);
    return wnReading(base, wnId(chapterId), context);
  },
  async resolveImage({ comicId, chapterId, pageIndex }, context) {
    const pages = await wnImages(await wnBase(true, context), chapterId || comicId, context);
    if (!Number.isSafeInteger(pageIndex) || !pages[pageIndex])
      throw wnError("notFound", "图片页不存在");
    return { url: pages[pageIndex].url };
  },
  async getThumbnails({ comicId, cursor = null }, context) {
    const base = await wnBase(true, context);
    const id = wnId(comicId);
    const { page, offset } = wnCursor(cursor, base, id, "thumbnails");
    const html = await wnRequest(base, wnDetailPath(id, page), undefined, undefined, undefined, context);
    if (await wnFirst(html, "#sr_pub")) return { items: [], nextCursor: null };
    const nodes = await wnSelect(html, "li.gallary_item");
    const imgs = await Promise.all(
      nodes.map((node) => wnFirst(node.html, "div.pic_box.tb > a > img")),
    );
    const items = [];
    for (const img of imgs) {
      if (!img) continue;
      // Ascending list order matches the gallery, unlike arbitrary filenames
      // such as 00 (cover), nonnumeric names, or numbering that starts at 1.
      const pageIndex = offset + items.length;
      items.push({
        id: String(pageIndex + 1),
        pageIndex,
        image: { url: wnMedia(img.attributes.src, base) },
      });
    }
    const total = await wnPages(html);
    return {
      items,
      nextCursor:
        items.length && page < total
          ? wnNext(base, id, page + 1, offset + items.length, "thumbnails")
          : null,
    };
  },
  async getFavoriteFolders(_, context) {
    return wnFolders(await wnAuthBase(context), undefined, context);
  },
  async getFavoriteComics({ folderId, page }, context) {
    return wnFavorites(await wnAuthBase(context), folderId, page, context);
  },
  async createFavoriteFolder({ name }, context) {
    const base = await wnAuthBase(context);
    const before = await wnFolders(base, undefined, context);
    await wnMutation(base, "/users-favc_save-id.html", "favc_name=" + encodeURIComponent(name), context);
    const after = await wnFolders(base, undefined, context);
    const created = after.find(
      (folder) => folder.name === name && !before.some((old) => old.id === folder.id),
    );
    if (!created) throw wnError("outcomeUnknown", "未能确认收藏夹创建结果，请刷新列表");
    return { id: created.id };
  },
  async deleteFavoriteFolder({ folderId }, context) {
    const base = await wnAuthBase(context);
    await wnMutation(
      base,
      `/users-favclass_del-id-${wnId(folderId)}.html?ajax=true&_t=${Math.random()}`,
      undefined, context,
    );
    if ((await wnFolders(base, undefined, context)).some((folder) => folder.id === folderId))
      throw wnError("outcomeUnknown", "未能确认收藏夹删除结果");
    return null;
  },
  async addFavorite({ folderId, comicIds }, context) {
    const folder = wnId(folderId);
    if (!Array.isArray(comicIds)) throw wnError("invalidData", "无效的漫画列表");
    const ids = [...new Set(comicIds.map(wnId))];
    if (!ids.length) return null;
    const base = await wnAuthBase(context);
    for (const id of ids) await wnAddFavorite(base, folder, id, context);
    return null;
  },
  async removeFavoriteRecords({ folderId, favoriteIds }, context) {
    wnId(folderId);
    if (!Array.isArray(favoriteIds)) throw wnError("invalidData", "无效的收藏记录列表");
    const ids = [...new Set(favoriteIds.map(wnId))];
    if (!ids.length) return null;
    const base = await wnAuthBase(context);
    for (const id of ids) {
      await wnMutation(base, `/users-fav_del-id-${id}.html?ajax=true&_t=${Math.random()}`, undefined, context);
    }
    return null;
  },
});
