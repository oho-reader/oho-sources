/* @oho-source
{
  "id": "picacg",
  "name": "Picacg",
  "version": "0.1.0",
  "apiVersion": 1
}
*/
/// <reference path="../oho.js" />

// Site configuration
const PICA_API = "https://picaapi.picacomic.com";
const PICA_KEY = "C69BAF41DA5ABD1FFEDC6D2FEA56B";
const PICA_SIGN_KEY = "~d}$Q7$eIni=V)9\\RK/P.RM4;9[7|@/CA}b~OW!3?EV`:<>M7pddUBL5n|0/*Cn";
const PICA_SORTS = [
  { value: "dd", label: "新到旧" },
  { value: "da", label: "旧到新" },
  { value: "ld", label: "最多喜欢" },
  { value: "vd", label: "最多指名" },
];
/** @type {Filter} */
const PICA_SORT = {
  key: "sort",
  type: "dropdown",
  label: "排序",
  default: "dd",
  options: PICA_SORTS,
};
/** @type {Setting[]} */
const PICA_SETTINGS = [
  {
    key: "base_url",
    type: "textfield",
    label: "API地址",
    default: PICA_API,
    address: { allowPath: true },
  },
  {
    key: "imageQuality",
    type: "dropdown",
    label: "图片质量",
    default: "original",
    options: ["original", "medium", "low"].map((value) => ({
      value,
      label: value,
    })),
  },
  {
    key: "appChannel",
    type: "dropdown",
    label: "分流",
    default: "3",
    options: ["1", "2", "3"].map((value) => ({ value, label: value })),
  },
  {
    key: "favoriteSort",
    type: "dropdown",
    label: "收藏排序",
    default: "dd",
    options: PICA_SORTS.slice(0, 2),
  },
  { key: "email", type: "textfield", label: "邮箱" },
  { key: "password", type: "textfield", label: "密码", secret: true },
  {
    key: "login",
    type: "button",
    label: "登录",
    role: "login",
    loggedIn: false,
    form: ["email", "password"],
    registerUrl: "https://manhuabika.com/pregister/?",
  },
  { key: "logout", type: "button", label: "注销", role: "logout" },
];
const PICA_CATEGORIES = [
  "大家都在看",
  "大濕推薦",
  "那年今天",
  "官方都在看",
  "嗶咔漢化",
  "全彩",
  "長篇",
  "同人",
  "短篇",
  "圓神領域",
  "碧藍幻想",
  "CG雜圖",
  "英語 ENG",
  "生肉",
  "純愛",
  "百合花園",
  "耽美花園",
  "偽娘哲學",
  "後宮閃光",
  "扶他樂園",
  "單行本",
  "姐姐系",
  "妹妹系",
  "SM",
  "性轉換",
  "足の恋",
  "人妻",
  "NTR",
  "強暴",
  "非人類",
  "艦隊收藏",
  "Love Live",
  "SAO 刀劍神域",
  "Fate",
  "東方",
  "WEBTOON",
  "禁書目錄",
  "歐美",
  "Cosplay",
  "重口地帶",
];
/** @type {ExploreEntry[]} */
const PICA_EXPLORE = [
  { id: "random", title: "随机", target: { kind: "random" } },
  { id: "latest", title: "最新", target: { kind: "latest" } },
];
// Serialized session persistence and per-comic favorite writes
let picaRelogin = null;
let picaReloginContext = null;
let picaAuthEpoch = 0;
let picaAuthStore = Promise.resolve();
const picaWrites = new Map();
// Validation and media descriptors
function picaError(code, message) {
  return new oho.Error(code, message);
}
function picaObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw picaError("invalidData", "哔咔返回了无效数据");
  return value;
}
function picaArray(value) {
  if (!Array.isArray(value)) throw picaError("invalidData", "哔咔返回了无效列表");
  return value;
}
function picaText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function picaCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function picaLikesCount(data) {
  const raw = data.totalLikes ?? data.likesCount;
  if (raw == null) return null;
  const count = picaCount(raw);
  if (count === null) throw picaError("invalidData", "哔咔返回了无效的点赞数");
  return count;
}
function picaId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value))
    throw picaError("invalidData", "无效的哔咔编号");
  return value;
}
function picaPage(page) {
  if (!Number.isSafeInteger(page) || page < 1) throw picaError("invalidData", "页码必须是正整数");
  return page;
}
function picaPaged(value) {
  const data = picaObject(value);
  const pages = picaCount(data.pages);
  const docs = picaArray(data.docs);
  if (pages === null || (pages === 0 && docs.length))
    throw picaError("invalidData", "哔咔未返回有效的总页数");
  return { docs, pages: Math.max(1, pages) };
}
function picaMedia(value) {
  const media = picaObject(value);
  if (!picaText(media.fileServer) || !picaText(media.path))
    throw picaError("invalidData", "哔咔图片地址缺失");
  const url = media.fileServer.replace(/\/+$/, "") + "/static/" + media.path.replace(/^\/+/, "");
  if (!/^https?:\/\/[^\s/@?#]+(?:\/[^\s]*)?$/i.test(url))
    throw picaError("invalidData", "无效的哔咔图片地址");
  return url;
}
function picaImageRequest(url) {
  return { url, headers: { "user-agent": "okhttp/3.8.1" } };
}

// Signed requests and authenticated sessions
async function picaBase() {
  return (await oho.settings.get("base_url")) || PICA_API;
}
async function picaConfig(context) {
  const [rawBase, rawQuality, rawChannel] = await Promise.all([
    oho.settings.get("base_url"),
    oho.settings.get("imageQuality"),
    oho.settings.get("appChannel"),
  ]);
  const base = rawBase || PICA_API;
  const quality = rawQuality || "original";
  const channel = rawChannel || "3";
  if (!["original", "medium", "low"].includes(quality) || !["1", "2", "3"].includes(channel))
    throw picaError("invalidData", "无效的哔咔设置");
  return {
    base,
    quality,
    channel,
    context,
    epoch: picaAuthEpoch,
    deadline: Date.now() + 24000,
  };
}
function picaStoreSession(config, session) {
  const pending = picaAuthStore.then(async () => {
    if (config && config.epoch !== picaAuthEpoch)
      throw picaError("cancelled", "登录状态已改变，请重试");
    if (session === null) await oho.secrets.remove("session");
    else await oho.secrets.set("session", session);
  });
  picaAuthStore = pending.catch(() => {});
  return pending;
}
async function picaSession(config) {
  await picaAuthStore;
  if (config.epoch !== picaAuthEpoch) throw picaError("cancelled", "登录状态已改变，请重试");
  const session = await oho.secrets.get("session");
  if (!session || session.base !== config.base || !picaText(session.token))
    throw picaError("loginRequired", "请先登录哔咔");
  return session;
}
let picaSignKeyBytes = null;
async function picaHeaders(config, path, method, token) {
  // Nonces identify requests, not encryption keys. Match the UUID-v4 wire shape.
  const nonce = "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16);
    return (c === "y" ? (n & 3) | 8 : n).toString(16);
  });
  const time = String(Math.floor(Date.now() / 1000));
  const [bytes, key] = await Promise.all([
    oho.crypto.encode((path + time + nonce + method + PICA_KEY).toLowerCase()),
    picaSignKeyBytes || oho.crypto.encode(PICA_SIGN_KEY),
  ]);
  if (!picaSignKeyBytes) picaSignKeyBytes = key;
  const signature = await oho.crypto.decode(await oho.crypto.hmacSha256({ bytes, key }), "hex");
  return {
    "api-key": PICA_KEY,
    accept: "application/vnd.picacomic.com.v1+json",
    "app-channel": config.channel,
    authorization: token || "",
    time,
    nonce,
    signature,
    "app-version": "2.2.1.3.3.4",
    "app-uuid": "defaultUuid",
    "image-quality": config.quality,
    "app-platform": "android",
    "app-build-version": "45",
    "Content-Type": "application/json; charset=UTF-8",
    "user-agent": "okhttp/3.8.1",
    version: "v1.5.4",
    http_client: "dart:io",
  };
}
async function picaRaw(config, path, method, body, token) {
  const headers = await picaHeaders(config, path, method, token);
  if (config.epoch !== picaAuthEpoch) throw picaError("cancelled", "登录状态已改变，请重试");
  const remaining = config.deadline - Date.now();
  if (remaining < 1) throw picaError("requestFailed", "哔咔请求超时，请重试");
  const response = await oho.http.request({
    url: config.base + "/" + path,
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    responseType: "text",
    timeoutMs: Math.min(5000, remaining),
  }, config.context);
  if (config.epoch !== picaAuthEpoch) throw picaError("cancelled", "登录状态已改变，请重试");
  if (response.status !== 200) {
    const error = picaError(
      response.status === 401
        ? "loginRequired"
        : response.status === 404
          ? "notFound"
          : "requestFailed",
      response.status === 401
        ? "登录已过期，请重新登录"
        : "哔咔请求失败（HTTP " + response.status + "）",
    );
    error.rejected = response.status >= 400 && response.status < 500;
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(response.body);
  } catch (_) {
    throw picaError("invalidData", "哔咔未返回有效 JSON");
  }
  const result = picaObject(parsed);
  if (result.code !== undefined && result.code !== 200) {
    const error = picaError("requestFailed", "哔咔拒绝了请求");
    error.rejected = true;
    throw error;
  }
  return result.data === undefined ? {} : picaObject(result.data);
}
async function picaLogin(config, email, password) {
  const data = await picaRaw(config, "auth/sign-in", "POST", {
    email,
    password,
  });
  if (!picaText(data.token)) throw picaError("invalidData", "哔咔未返回登录凭据");
  if (config.epoch !== picaAuthEpoch) throw picaError("cancelled", "登录状态已改变，请重试");
  const session = { base: config.base, email, password, token: data.token };
  await picaStoreSession(config, session);
  if (config.epoch !== picaAuthEpoch) throw picaError("cancelled", "登录状态已改变，请重试");
  return session;
}
async function picaRead(config, path, body) {
  // Advanced search is read-only POST; only reads use this retry path.
  const method = body === undefined ? "GET" : "POST";
  const session = await picaSession(config);
  try {
    return await picaRaw(config, path, method, body, session.token);
  } catch (error) {
    if (error.code !== "loginRequired") throw error;
    let current = await picaSession(config);
    if (current.token === session.token) {
      const reused = !!picaRelogin;
      if (!picaRelogin) {
        picaReloginContext = config.context;
        picaRelogin = picaLogin(config, session.email, session.password);
      }
      const pending = picaRelogin;
      const owner = picaReloginContext;
      try {
        if (reused && config.context) await oho.log('Waiting for a shared session refresh', config.context,
          {related: owner});
        current = await pending;
      } finally {
        if (picaRelogin === pending) picaRelogin = null;
      }
    }
    return picaRaw(config, path, method, body, current.token);
  }
}
// Comic snapshots, pagination and chapter directories
function picaDisplayCount(value, suffix) {
  if (value == null) return unavailableDisplay();
  if (!Number.isSafeInteger(value) || value < 0)
    throw picaError("invalidData", "哔咔返回了无效的统计数量");
  return displayText(String(value) + suffix);
}
function picaContent(value, param) {
  if (value == null) return unavailableDisplay();
  const values = typeof value === "string" ? [value] : value;
  if (!Array.isArray(values) || values.some(item => typeof item !== "string"))
    throw picaError("invalidData", "哔咔返回了无效的内容字段");
  const items = values.filter(item => item.trim()).map(item => {
    const text = item.trim();
    return {text, ...(param ? {target: {kind: "category", param, name: text}} : {query: text})};
  });
  // Only validated explicit empty strings/collections are authoritative empties.
  return items.length ? {state: "value", items} : values.every(item => !item.trim()) ? {state: "empty"} : unavailableDisplay();
}
function picaComic(value, hook = "getList") {
  const data = picaObject(value);
  const title = picaText(data.title);
  if (!title) throw picaError("invalidData", "哔咔漫画标题缺失");
  const values = {
    author: picaContent(data.author, "a"),
    categories: picaContent(data.categories, "c"),
    content: picaContent(data.tags),
  };
  if (display.capabilities[hook].includes("pages")) values.pages = picaDisplayCount(data.pagesCount, "P");
  if (hook === "getComic") {
    const date = picaText(data.updated_at);
    values.team = picaContent(data.chineseTeam);
    values.uploader = displayText(data._creator && data._creator.name);
    values.updated = displayText(date && /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : date);
  }
  return {
    id: picaId(data._id), title, coverUrl: picaMedia(data.thumb),
    commentCount: picaCount(data.commentsCount),
    fields: packDisplayFields(hook, values),
  };
}
function picaSort(filters = {}) {
  const value = filters.sort || "dd";
  if (!PICA_SORTS.some((sort) => sort.value === value))
    throw picaError("invalidData", "无效的排序选项");
  return value;
}
async function picaAllPages(config, path, key, project) {
  const first = await picaRead(config, path + 1);
  const firstPage = picaPaged(first[key]);
  const pages = firstPage.pages;
  const title = picaText(first.ep && first.ep.title);
  if (pages > 1000 || firstPage.docs.length > 10000)
    throw picaError("limitExceeded", "哔咔目录或章节过大");
  const pageResults = new Array(pages);
  pageResults[0] = firstPage.docs;
  if (pages > 1) {
    let nextPage = 2;
    const concurrency = Math.min(4, pages - 1);
    const workers = [];
    for (let w = 0; w < concurrency; w++) {
      workers.push(
        (async () => {
          while (nextPage <= pages) {
            const page = nextPage++;
            const response = await picaRead(config, path + page);
            const next = picaPaged(response[key]);
            if (next.pages !== pages) {
              throw picaError("invalidData", "哔咔分页数据已改变，请刷新");
            }
            pageResults[page - 1] = next.docs;
          }
        })(),
      );
    }
    await Promise.all(workers);
  }
  const docs = [];
  let bytes = 0;
  for (let i = 0; i < pageResults.length; i++) {
    const pageDocs = pageResults[i] || [];
    if (docs.length + pageDocs.length > 10000)
      throw picaError("limitExceeded", "哔咔目录或章节过大");
    for (const raw of pageDocs) {
      const item = project(raw);
      bytes += 128 + JSON.stringify(item).length * 2;
      if (bytes > 4 * 1024 * 1024) throw picaError("limitExceeded", "哔咔目录或章节过大");
      docs.push(item);
    }
  }
  return { docs, title };
}
async function picaEpisodes(config, id) {
  // The API does not promise ascending directory pages. Collect then sort,
  // within the shared request deadline rather than returning a false cursor.
  const seen = new Set();
  const { docs } = await picaAllPages(config, "comics/" + id + "/eps?page=", "eps", (value) => {
    const ep = picaObject(value),
      order = picaCount(ep.order);
    if (order === null || seen.has(order) || !picaText(ep.title))
      throw picaError("invalidData", "哔咔章节数据无效");
    seen.add(order);
    // The reading endpoint accepts order, not _id or a renumbered position.
    return { id: String(order), title: ep.title, order };
  });
  return docs.sort((a, b) => a.order - b.order);
}
// Favorite state and guarded toggle writes
async function picaState(config, comicId) {
  const comic = picaObject((await picaRead(config, "comics/" + comicId)).comic);
  return typeof comic.isFavourite === "boolean" ? comic.isFavourite : null;
}
async function picaSetFavorite(comicId, folderId, context) {
  const id = picaId(comicId);
  if (folderId !== null && folderId !== "favorites")
    throw picaError("invalidData", "无效的收藏目标");
  const prior = picaWrites.get(id) || Promise.resolve();
  const pending = prior
    .catch(() => {})
    .then(async () => {
      const config = await picaConfig(context);
      const actual = await picaState(config, id),
        desired = folderId !== null;
      if (actual === null) throw picaError("stateUnknown", "无法确认当前收藏状态，未执行操作");
      if (actual === desired) return null;
      let failure = null;
      try {
        const session = await picaSession(config);
        // Toggle is never automatically replayed, including after 401.
        await picaRaw(config, "comics/" + id + "/favourite", "POST", {}, session.token);
      } catch (error) {
        if (error.rejected) throw error;
        failure = error;
      }
      let confirmed;
      try {
        confirmed = await picaState(config, id);
      } catch (_) {
        throw picaError("outcomeUnknown", "收藏结果未确认，请重新查询状态");
      }
      if (confirmed !== desired) {
        throw picaError(
          failure || confirmed === null ? "outcomeUnknown" : "requestFailed",
          "收藏未确认达到目标状态，不会重试切换",
        );
      }
      return null;
    });
  picaWrites.set(id, pending);
  try {
    return await pending;
  } finally {
    if (picaWrites.get(id) === pending) picaWrites.delete(id);
  }
}
function picaComments(value) {
  const data = picaPaged(value);
  return {
    totalPages: data.pages,
    items: data.docs.map((value) => {
      const comment = picaObject(value),
        user =
          comment._user && typeof comment._user === "object" && !Array.isArray(comment._user)
            ? comment._user
            : null;
      const createdAt = picaText(comment.created_at);
      const validDate =
        createdAt &&
        /(?:Z|[+-]\d{2}:\d{2})$/i.test(createdAt) &&
        Number.isFinite(Date.parse(createdAt));
      const author = picaText(user && user.name) || "匿名";
      const content = picaText(comment.content) || "（空评论）";
      let avatarUrl = null;
      if (user && user.avatar) {
        try {
          avatarUrl = picaMedia(user.avatar);
        } catch (_) {}
      }
      return {
        id: picaId(comment._id),
        author,
        content,
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(validDate ? { createdAt } : createdAt ? { timeText: createdAt } : {}),
        replyCount: picaCount(comment.commentsCount) ?? 0,
      };
    }),
  };
}

// Source hooks

// Declarative display and source-owned formatting. Missing parsed values are not clears.
const display = {
  fields: {
    author: {label: "作者", type: "text", action: "list", role: "author"},
    team: {label: "汉化组", type: "text", action: "search"},
    categories: {label: "分类", type: "text", action: "list"},
    content: {label: "标签", type: "text", action: "search"},
    pages: {label: "页数", type: "text", action: "none"},
    updated: {label: "更新时间", type: "text", action: "none"},
    uploader: {label: "上传者", type: "text", action: "none"},
  },
  list: {
    subtitle: ["author"],
    tags: ["categories", "content"],
    stats: ["pages"],
    badge: [],
    rating: [],
  },
  detail: ["author", "team", "categories", "content", "pages", "updated", "uploader"],
  capabilities: {
    getList: ["author", "categories", "content", "pages"],
    getRecommendations: ["author", "categories", "content", "pages"],
    search: ["author", "categories", "content"],
    getComic: ["author", "team", "categories", "content", "pages", "updated", "uploader"],
    getFavoriteComics: ["author", "categories", "content", "pages"],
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
  settings: PICA_SETTINGS,
  explore: PICA_EXPLORE,
  searchFilters: [PICA_SORT],
  favorites: { folders: false, create: false, membership: "single" },
  async getSettings() {
    const base = await picaBase();
    await picaAuthStore;
    const session = await oho.secrets.get("session");
    return PICA_SETTINGS.map((setting) =>
      setting.key === "login"
        ? {
            ...setting,
            loggedIn: !!(session && session.base === base && picaText(session.token)),
          }
        : setting,
    );
  },
  async onAction({ key, values = {} }, context) {
    if (key === "logout") {
      picaAuthEpoch++;
      picaRelogin = null;
      await picaStoreSession(null, null);
      await oho.cookies.clear();
      return null;
    }
    if (key !== "login") throw picaError("unsupported", "未知操作");
    const email = picaText(values.email),
      password = values.password;
    if (!email || typeof password !== "string" || !password)
      throw picaError("loginRequired", "请输入邮箱和密码");
    picaAuthEpoch++;
    picaRelogin = null;
    await picaLogin(await picaConfig(context), email, password);
    return null;
  },
  async onSettingChanged({ key }) {
    if (key === "base_url") {
      const base = await picaBase();
      await picaAuthStore;
      const session = await oho.secrets.get("session");
      if (session && session.base === base) return null;
      picaAuthEpoch++;
      picaRelogin = null;
      await picaStoreSession(null, null);
      await oho.cookies.clear();
    }
    return null;
  },
  async getListFilters({ target }) {
    return target.kind === "category" ? [PICA_SORT] : [];
  },
  async getCategories() {
    return [
      {
        title: "排行",
        items: ["H24", "D7", "D30"].map((period, i) => ({
          title: ["日", "周", "月"][i],
          target: { kind: "ranking", period },
        })),
      },
      {
        title: "主题",
        items: PICA_CATEGORIES.map((name) => ({
          title: name,
          target: { kind: "category", param: "c", name },
        })),
      },
    ];
  },
  async getList({ target, page, filters = {} }, context) {
    picaPage(page);
    const config = await picaConfig(context);
    await picaSession(config);
    let path;
    if (target.kind === "random") {
      // Each requested page draws a fresh batch; the endpoint has no page parameter.
      return {
        items: picaArray((await picaRead(config, "comics/random")).comics).map(item => picaComic(item, "getList")),
      };
    }
    if (target.kind === "ranking") {
      if (!["H24", "D7", "D30"].includes(target.period))
        throw picaError("invalidData", "无效的排行周期");
      if (page > 1) return { items: [], singlePage: true };
      path = "comics/leaderboard?tt=" + target.period + "&ct=VC";
      return {
        items: picaArray((await picaRead(config, path)).comics).map(item => picaComic(item, "getList")),
        singlePage: true,
      };
    }
    if (target.kind === "latest") path = "comics?page=" + page + "&s=dd";
    else if (target.kind === "category") {
      const param = target.param || "c",
        name = picaText(target.name);
      if (!["c", "a"].includes(param) || !name) throw picaError("invalidData", "无效的分类");
      path =
        "comics?page=" +
        page +
        "&" +
        param +
        "=" +
        encodeURIComponent(name) +
        "&s=" +
        picaSort(filters);
    } else throw picaError("unsupported", "未知的哔咔栏目");
    const data = picaPaged((await picaRead(config, path)).comics);
    return { items: data.docs.map(item => picaComic(item, "getList")), totalPages: data.pages };
  },
  async search({ query, page, filters = {} }, context) {
    picaPage(page);
    if (typeof query !== "string") throw picaError("invalidData", "无效的搜索关键词");
    const data = picaPaged(
      (
        await picaRead(await picaConfig(context), "comics/advanced-search?page=" + page, {
          keyword: query,
          sort: picaSort(filters),
        })
      ).comics,
    );
    return { items: data.docs.map(item => picaComic(item, "search")), totalPages: data.pages };
  },
  async setLike({ comicId, isLiked }, context) {
    const id = picaId(comicId), config = await picaConfig(context);
    if (typeof isLiked !== "boolean") throw picaError("invalidData", "无效的点赞状态");
    const session = await picaSession(config);
    // Toggle writes bypass picaRead: no automatic login/replay on failure.
    await picaRaw(config, "comics/" + id + "/like", "POST", {}, session.token);
    const data = picaObject((await picaRead(config, "comics/" + id)).comic);
    return {
      isLiked: typeof data.isLiked === "boolean" ? data.isLiked : isLiked,
      likesCount: picaLikesCount(data),
    };
  },
  async getComic({ comicId }, context) {
    const id = picaId(comicId),
      config = await picaConfig(context);
    const [response, chapters] = await Promise.all([
      picaRead(config, "comics/" + id),
      picaEpisodes(config, id),
    ]);
    const data = picaObject(response.comic);
    const comic = picaComic(data, "getComic");
    if (comic.id !== id) throw picaError("invalidData", "哔咔漫画编号不匹配");
    return {
      ...comic,
      likesCount: picaLikesCount(data),
      isLiked: data.isLiked === true,
      description: typeof data.description === "string" ? data.description : null,
      chapters,
    };
  },
  async getRecommendations({ comicId }, context) {
    const id = picaId(comicId), config = await picaConfig(context);
    return { items: picaArray(
      (await picaRead(config, "comics/" + id + "/recommendation")).comics,
    ).map(item => picaComic(item, "getRecommendations")) };
  },
  async getChapter({ comicId, chapterId }, context) {
    const id = picaId(comicId);
    if (
      typeof chapterId !== "string" ||
      !/^(0|[1-9][0-9]*)$/.test(chapterId) ||
      !Number.isSafeInteger(Number(chapterId))
    )
      throw picaError("invalidData", "无效的章节编号");
    const config = await picaConfig(context);
    const seen = new Set();
    const { docs: pages, title: firstTitle } = await picaAllPages(
      config,
      "comics/" + id + "/order/" + chapterId + "/pages?page=",
      "pages",
      (value) => {
        const page = picaObject(value),
          pageId = picaId(page._id);
        if (seen.has(pageId)) throw picaError("invalidData", "哔咔返回了重复图片");
        seen.add(pageId);
        return { id: pageId, url: picaMedia(page.media) };
      },
    );
    if (!pages.length) throw picaError("notFound", "章节没有可读图片");
    const title =
      firstTitle || (await picaEpisodes(config, id)).find((ep) => ep.id === chapterId)?.title;
    if (!title) throw picaError("notFound", "章节已不存在，请刷新目录");
    return { title, pages };
  },
  async resolveImage({ page }) {
    return picaImageRequest(page.url);
  },
  async resolveCover({ url }) {
    return picaImageRequest(url);
  },
  async getComments({ comicId, page }, context) {
    return picaComments(
      (
        await picaRead(
          await picaConfig(context),
          "comics/" + picaId(comicId) + "/comments?page=" + picaPage(page),
        )
      ).comments,
    );
  },
  async getCommentReplies({ comicId, commentId, page }, context) {
    picaId(comicId);
    return picaComments(
      (
        await picaRead(
          await picaConfig(context),
          "comments/" + picaId(commentId) + "/childrens?page=" + picaPage(page),
        )
      ).comments,
    );
  },
  async getFavoriteFolders(_, context) {
    await picaSession(await picaConfig(context));
    return [{ id: "favorites", name: "收藏", capabilities: ["add", "remove"] }];
  },
  async getFavoriteComics({ folderId, page }, context) {
    if (folderId !== "favorites") throw picaError("invalidData", "无效的收藏目标");
    const config = await picaConfig(context),
      sort = (await oho.settings.get("favoriteSort")) || "dd";
    if (!["dd", "da"].includes(sort)) throw picaError("invalidData", "无效的收藏排序");
    const data = picaPaged(
      (await picaRead(config, "users/favourite?page=" + picaPage(page) + "&s=" + sort)).comics,
    );
    return { items: data.docs.map(item => picaComic(item, "getFavoriteComics")), totalPages: data.pages };
  },
  async getFavoriteStates({ comicIds }, context) {
    if (
      !Array.isArray(comicIds) ||
      comicIds.length > 200 ||
      new Set(comicIds).size !== comicIds.length
    )
      throw picaError("invalidData", "无效的漫画编号列表");
    comicIds.forEach(picaId);
    const config = await picaConfig(context),
      states = [];
    for (let i = 0; i < comicIds.length; i += 4) {
      const results = await Promise.allSettled(
        comicIds.slice(i, i + 4).map(async (comicId) => {
          const isFavorited = await picaState(config, comicId);
          return {
            comicId,
            isFavorited,
            folderIds: isFavorited === null ? null : isFavorited ? ["favorites"] : [],
          };
        }),
      );
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
      states.push(...results.map((result) => result.value));
    }
    return states;
  },
  async setFavorite({ comicId, folderId }, context) {
    return picaSetFavorite(comicId, folderId, context);
  },
});
