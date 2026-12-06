/* @oho-source
{
  "id": "hitomi",
  "name": "hitomi.la",
  "version": "0.1.0",
  "apiVersion": 1,
  "description": "Hitomi gallery adapter; no content supplied"
}
*/
/// <reference path="../oho.js" />

// Site configuration
const origin = "https://hitomi.la/";
const indexOrigin = "https://ltn.gold-usergeneratedcontent.net/";
const imageDomain = "gold-usergeneratedcontent.net";
const namespaces = [
  "artist",
  "character",
  "female",
  "group",
  "language",
  "male",
  "series",
  "tag",
  "type",
];
const sortLabels = [
  "Date Added",
  "Date Published",
  "Popular:Today",
  "Popular:Week",
  "Popular:Month",
  "Popular:Year",
  "Random",
];
/** @type {Filter} */
const sortFilter = {
  key: "sort",
  type: "dropdown",
  label: "sort",
  default: "0",
  options: sortLabels.map((label, i) => ({ value: String(i), label })),
};
const periods = ["today", "week", "month", "year"];
/** @type {Filter} */
const rankingFilter = {
  key: "period",
  type: "dropdown",
  label: "排行榜",
  default: "today",
  options: periods.map((value, i) => ({
    value,
    label: ["Today", "Week", "Month", "Year"][i],
  })),
};
// Runtime caches and bounded request scheduling
const galleryCache = new Map();
const searchCache = new Map();
const galleryCacheBytes = 4 * 1024 * 1024;
function trimGalleryCache() {
  let bytes = 0;
  for (const entry of galleryCache.values()) bytes += entry.bytes;
  while (bytes > galleryCacheBytes) {
    const key = galleryCache.keys().next().value;
    bytes -= galleryCache.get(key).bytes;
    galleryCache.delete(key);
  }
}
// Only one matcher may retain full indexes/bitmaps at a time.
let searchWork = Promise.resolve();
let routing;
let routingLoad;
let activeRequests = 0;
const requestWaiters = [];
async function withRequestSlot(action) {
  if (activeRequests < 6) activeRequests++;
  else await new Promise((resolve) => requestWaiters.push(resolve));
  try {
    return await action();
  } finally {
    const next = requestWaiters.shift();
    if (next) next();
    else activeRequests--;
  }
}
function fail(message, code = "invalidData") {
  throw new oho.Error(code, message);
}
function idOf(value) {
  const id = String(value);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) fail("无效的漫画 ID");
  return id;
}
function hashOf(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail("无效的图片哈希");
  return value;
}
function remember(cache, key, value, limit) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) cache.delete(cache.keys().next().value);
  return value;
}
async function pool(items, action, concurrency = 6) {
  const result = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        result[i] = await action(items[i], i);
      }
    }),
  );
  return result;
}
async function request(path, { bytes = false, range = null } = {}, context) {
  const response = await withRequestSlot(() =>
    oho.http.request({
      url: indexOrigin + path,
      headers: {
        Referer: origin,
        ...(range ? { Range: `bytes=${range[0]}-${range[1]}` } : {}),
      },
      responseType: bytes ? "bytes" : "text",
      timeoutMs: 8000,
    }, context),
  );
  if (![200, 206, 404, 416].includes(response.status))
    fail("Hitomi HTTP " + response.status, "requestFailed");
  return response;
}
function header(response, name) {
  const entry = Object.entries(response.headers || {}).find(([key]) => key.toLowerCase() === name);
  return entry ? (Array.isArray(entry[1]) ? entry[1][0] : entry[1]) : "";
}
// Binary indexes and range requests
function uint32(bytes, offset) {
  if (offset < 0 || offset + 4 > bytes.length) fail("索引数据不完整");
  return (
    bytes[offset] * 16777216 +
    bytes[offset + 1] * 65536 +
    bytes[offset + 2] * 256 +
    bytes[offset + 3]
  );
}
function uint64(bytes, offset) {
  const value = uint32(bytes, offset) * 4294967296 + uint32(bytes, offset + 4);
  if (!Number.isSafeInteger(value)) fail("索引偏移超出范围");
  return value;
}
function galleryIds(bytes, start = 0) {
  if (!(bytes instanceof Uint8Array) || (bytes.length - start) % 4 !== 0) fail("无效的画廊索引");
  const count = (bytes.length - start) / 4;
  if (count > 2000000) fail("搜索索引过大", "limitExceeded");
  return Array.from({ length: count }, (_, i) => uint32(bytes, start + i * 4));
}
function sortState(sort = "0") {
  if (!/^[0-6]$/.test(String(sort))) fail("无效的排序");
  const n = Number(sort);
  return {
    area: "all",
    tag: "index",
    language: "all",
    order: n >= 2 && n <= 5 ? "popular" : "date",
    key: n >= 2 && n <= 5 ? periods[n - 2] : n === 1 ? "published" : "added",
  };
}
function termState(term, state) {
  const result = { ...state };
  if (!term || !term.value) return result;
  if (term.namespace === "language") result.language = term.value;
  else {
    result.area = ["female", "male"].includes(term.namespace) ? "tag" : term.namespace;
    result.tag = ["female", "male"].includes(term.namespace)
      ? term.namespace + ":" + term.value
      : term.value;
  }
  return result;
}
function indexPath(state, full = false) {
  let parts;
  if (state.order !== "date" || state.key === "published") {
    parts =
      state.area === "all"
        ? [state.order, state.key + "-" + state.language]
        : [state.area, state.order, state.key, state.tag + "-" + state.language];
  } else
    parts =
      state.area === "all"
        ? [state.tag + "-" + state.language]
        : [state.area, state.tag + "-" + state.language];
  // Keep namespace colons, but never allow a tag to introduce paths or queries.
  return (
    (full ? "n/" : "") +
    parts.map((part) => encodeURIComponent(part).replace(/%3A/gi, ":")).join("/") +
    ".nozomi"
  );
}
async function nozomi(state, page = null, context) {
  if (page === null) return { ids: await fullIndex(indexPath(state), context), count: null };
  const range = [(page - 1) * 100, page * 100 - 1];
  const response = await request(indexPath(state), { bytes: true, range }, context);
  if (response.status === 404) return { ids: [], count: 0 };
  const match = /^bytes (?:\d+-\d+|\*)\/(\d+)$/i.exec(header(response, "content-range"));
  if (response.status === 416) return { ids: [], count: match ? Number(match[1]) / 4 : 0 };
  if (response.status === 206) {
    const bounds = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(header(response, "content-range"));
    if (
      !bounds ||
      Number(bounds[1]) !== range[0] ||
      Number(bounds[2]) - Number(bounds[1]) + 1 !== response.body.length
    )
      fail("列表索引范围不匹配");
  }
  if (!(response.body instanceof Uint8Array) || response.body.length % 4) fail("无效的画廊索引");
  if (response.body.length > maxIndexBytes) fail("搜索索引过大", "limitExceeded");
  const count = match ? Number(match[1]) / 4 : response.body.length / 4;
  if (!Number.isSafeInteger(count)) fail("无效的索引总数");
  // A server ignoring Range must not turn a single list page into a
  // million-element JS number array.
  const bytes =
    response.status === 200 ? response.body.subarray((page - 1) * 100, page * 100) : response.body;
  const ids = galleryIds(bytes);
  return { ids, count };
}
// Bound temporary HTTP buffers independently of the complete index size.
const chunkBytes = 524288;
const maxIndexBytes = 8000000;
async function rangeBytes(path, offset, length, context) {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    length > 8000004
  )
    fail("无效的索引范围");
  if (length > chunkBytes) {
    const bytes = new Uint8Array(length);
    await pool(
      Array.from({ length: Math.ceil(length / chunkBytes) }, (_, i) => i * chunkBytes),
      async (start) => {
        bytes.set(
          await rangeBytes(path, offset + start, Math.min(chunkBytes, length - start), context),
          start,
        );
      },
    );
    return bytes;
  }
  const response = await request(path, {
    bytes: true,
    range: [offset, offset + length - 1],
  }, context);
  if (response.status !== 206 && response.status !== 200) fail("无法读取搜索索引", "requestFailed");
  const bytes = response.body;
  if (!(bytes instanceof Uint8Array)) fail("无效的二进制响应");
  if (response.status === 200) {
    if (bytes.length > maxIndexBytes + 4) fail("搜索索引过大", "limitExceeded");
    if (bytes.length < offset + length) fail("索引范围缺失");
    return bytes.slice(offset, offset + length);
  }
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(header(response, "content-range"));
  if (!match || Number(match[1]) !== offset || bytes.length !== length) fail("索引范围不匹配");
  return bytes;
}
async function fullIndex(path, context) {
  const first = await request(path, {
    bytes: true,
    range: [0, chunkBytes - 1],
  }, context);
  if (first.status === 404 || first.status === 416) return new Uint8Array(0);
  const match = /^bytes 0-\d+\/(\d+)$/i.exec(header(first, "content-range"));
  const length = match ? Number(match[1]) : first.body.length;
  if (
    !Number.isSafeInteger(length) ||
    length % 4 ||
    length > maxIndexBytes ||
    length < first.body.length
  )
    fail("搜索索引过大或格式无效", "limitExceeded");
  if (first.status === 200) {
    if (first.body.length !== length) fail("服务器未提供完整索引");
    return first.body;
  }
  const bytes = new Uint8Array(length);
  bytes.set(first.body);
  const offsets = [];
  for (let offset = first.body.length; offset < length; offset += chunkBytes) offsets.push(offset);
  await pool(offsets, async (offset) =>
    bytes.set(await rangeBytes(path, offset, Math.min(chunkBytes, length - offset), context), offset),
  );
  return bytes;
}
function membership(bytes, union = null) {
  if (bytes.length > maxIndexBytes) fail("搜索索引过大", "limitExceeded");
  if (bytes.length % 4) fail("无效的索引长度");
  let max = 0;
  for (let i = 0; i < bytes.length; i += 4) max = Math.max(max, uint32(bytes, i));
  if (max > 67108863) fail("画廊 ID 超出索引范围", "limitExceeded");
  const bits = union || new Uint8Array((max >>> 3) + 1);
  for (let i = 0; i < bytes.length; i += 4) {
    const id = uint32(bytes, i);
    bits[id >>> 3] |= 1 << (id & 7);
  }
  return bits;
}
function includesId(bits, id) {
  return Boolean(bits[id >>> 3] & (1 << (id & 7)));
}
function decodeNode(bytes) {
  let pos = 0;
  const read32 = () => {
    const n = uint32(bytes, pos);
    pos += 4;
    return n;
  };
  const count = read32();
  if (count > 16) fail("无效的搜索节点");
  const keys = [];
  for (let i = 0; i < count; i++) {
    const size = read32();
    if (size < 1 || size > 32 || pos + size > bytes.length) fail("无效的搜索键");
    keys.push(bytes.slice(pos, pos + size));
    pos += size;
  }
  const records = read32();
  if (records !== count) fail("索引记录数量不匹配");
  const values = [];
  for (let i = 0; i < records; i++) {
    const offset = uint64(bytes, pos);
    pos += 8;
    values.push([offset, read32()]);
  }
  const children = [];
  for (let i = 0; i < 17; i++) {
    children.push(uint64(bytes, pos));
    pos += 8;
  }
  return { keys, values, children };
}
function compareBytes(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}
async function wordIds(word, version, context) {
  const digest = await oho.crypto.sha256(await oho.crypto.encode(word));
  const key = digest.slice(0, 4);
  const prefix = "galleriesindex/galleries." + version;
  let address = 0;
  const seen = new Set();
  for (let depth = 0; depth < 32; depth++) {
    if (seen.has(address)) fail("搜索索引包含循环");
    seen.add(address);
    const node = decodeNode(await rangeBytes(prefix + ".index", address, 464, context));
    let i = 0;
    while (i < node.keys.length && compareBytes(key, node.keys[i]) > 0) i++;
    if (i < node.keys.length && compareBytes(key, node.keys[i]) === 0) {
      const [offset, length] = node.values[i];
      const bytes = await rangeBytes(prefix + ".data", offset, length, context);
      const count = uint32(bytes, 0);
      if (count * 4 + 4 !== bytes.length) fail("搜索记录长度不匹配");
      return bytes.slice(4);
    }
    address = node.children[i];
    if (!address) return new Uint8Array(0);
  }
  fail("搜索索引层级过深");
}
// Search syntax and index set operations
function parseQuery(query) {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const positive = [],
    negative = [],
    groups = [];
  let group = null;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === "or") {
      if (i === 0 || i === tokens.length - 1 || tokens[i - 1] === "or" || tokens[i + 1] === "or")
        fail("不合法的或搜索");
      continue;
    }
    let token = tokens[i];
    const excluded = token.startsWith("-");
    if (excluded) token = token.slice(1);
    const pieces = token.split(":");
    if (pieces.length > 2) fail("不合法的标签，请使用namespace:tag的格式");
    const namespace = pieces.length === 2 ? pieces[0] : null;
    if (namespace !== null && !namespaces.includes(namespace)) fail("不合法的namespace");
    const value = pieces[pieces.length - 1].replace(/_/g, " ");
    if (!value) fail("不合法，标签为空");
    const term = { namespace, value };
    if (tokens[i - 1] === "or" || tokens[i + 1] === "or") {
      if (excluded) fail("不合法，或搜索中只能使用正向关键词");
      if (!group) {
        group = [];
        groups.push(group);
      }
      group.push(term);
      if (tokens[i + 1] !== "or") group = null;
    } else (excluded ? negative : positive).push(term);
  }
  if (tokens.length > 63) fail("搜索条件过多", "limitExceeded");
  return { positive, negative, groups };
}
let indexVersionCache = { value: null, expiresAt: 0 };
async function matchingIds(parsed, state, context) {
  const allTerms = [...parsed.positive, ...parsed.negative, ...parsed.groups.flat()];
  let version;
  if (allTerms.some((term) => !term.namespace)) {
    const now = Date.now();
    if (indexVersionCache.value && now < indexVersionCache.expiresAt) {
      version = indexVersionCache.value;
    } else {
      const response = await request("galleriesindex/version?_=" + now, {}, context);
      version = String(response.body).trim();
      if (response.status !== 200 || !/^[0-9]+$/.test(version)) fail("无效的搜索索引版本");
      indexVersionCache = { value: version, expiresAt: now + 5 * 60 * 1000 };
    }
  }
  const readTerm = async (term) =>
    term.namespace ? (await nozomi(termState(term, state), null, context)).ids : wordIds(term.value, version, context);
  const anchor = parsed.positive.find((term) => term.namespace);
  const base = anchor ? await readTerm(anchor) : (await nozomi(state, null, context)).ids;
  let length = base.length;
  // Compact in place, preserving server order. Never retain one bitmap per
  // search term or allocate another full-size result for each intersection.
  function filter(bits, exclude = false) {
    let output = 0;
    for (let offset = 0; offset < length; offset += 4) {
      if (includesId(bits, uint32(base, offset)) === exclude) continue;
      for (let i = 0; i < 4; i++) base[output + i] = base[offset + i];
      output += 4;
    }
    length = output;
  }
  for (const term of parsed.positive) {
    if (term !== anchor) filter(membership(await readTerm(term)));
  }
  for (const term of parsed.negative) filter(membership(await readTerm(term)), true);
  for (const group of parsed.groups) {
    const lists = await Promise.all(group.map(readTerm));
    let maxId = 0;
    for (const ids of lists) {
      for (let offset = 0; offset < ids.length; offset += 4) {
        const id = uint32(ids, offset);
        if (id > maxId) maxId = id;
      }
    }
    const union = new Uint8Array((maxId >>> 3) + 1);
    for (const ids of lists) membership(ids, union);
    filter(union);
  }
  return length === base.length ? base : base.slice(0, length);
}
// A seeded permutation supports independent random pages without shuffling a
// million IDs in one synchronous engine turn. Cycle walking preserves bijection
// on the actual result count, so pages never repeat or omit IDs within a session.
function randomPosition(index, count, seed) {
  if (count <= 1) return index;
  const half = Math.ceil(Math.log2(count) / 2),
    mask = (1 << half) - 1;
  let value = index;
  do {
    let left = value >>> half,
      right = value & mask;
    for (const key of seed) {
      let mixed = Math.imul(right ^ key, 0x45d9f3b);
      mixed = Math.imul(mixed ^ (mixed >>> 16), 0x45d9f3b);
      const next = left ^ ((mixed ^ (mixed >>> 16)) & mask);
      left = right;
      right = next;
    }
    value = (left << half) | right;
  } while (value >= count);
  return value;
}
async function resultPage(query, sort, page, context) {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(page * 100))
    fail("无效的页码");
  const state = sortState(sort),
    parsed = parseQuery(query);
  const simple =
    parsed.negative.length === 0 &&
    parsed.groups.length === 0 &&
    (parsed.positive.length === 0 ||
      (parsed.positive.length === 1 && parsed.positive[0].namespace));
  let ids, count;
  if (simple && String(sort) !== "6")
    ({ ids, count } = await nozomi(termState(parsed.positive[0], state), page, context));
  else {
    const key = JSON.stringify([query, sort]);
    let cached = searchCache.get(key);
    if (!cached || page === 1 || Date.now() - cached.time > 300000) {
      const promise = searchWork.then(() => matchingIds(parsed, state, context));
      searchWork = promise.then(
        () => {},
        () => {},
      );
      cached = remember(
        searchCache,
        key,
        {
          time: Date.now(),
          promise,
          seed: Array.from({ length: 6 }, () => Math.floor(Math.random() * 4294967296)),
        },
        2,
      );
      promise.catch(() => {
        if (searchCache.get(key) === cached) searchCache.delete(key);
      });
    }
    const all = await cached.promise;
    count = all.length / 4;
    if (String(sort) === "6") {
      ids = [];
      for (let i = (page - 1) * 25; i < Math.min(page * 25, count); i++)
        ids.push(uint32(all, randomPosition(i, count, cached.seed) * 4));
    } else ids = galleryIds(all.slice((page - 1) * 100, page * 100));
  }
  return {
    items: await summaries(ids, "getList", context),
    totalPages: Math.max(1, Math.ceil(count / 25)),
  };
}
// Gallery metadata, tags and list snapshots
function thumbnail(hash, big = false) {
  hashOf(hash);
  return `https://atn.${imageDomain}/${big ? "avifbigtn" : "avifsmalltn"}/${hash.slice(-1)}/${hash.slice(-3, -1)}/${hash}.avif`;
}
function dateText(raw) {
  const date = new Date(
    String(raw)
      .replace(" ", "T")
      .replace(/([+-]\d{2})$/, "$1:00"),
  );
  if (!Number.isFinite(date.getTime())) return String(raw || "");
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function tag(namespace, name) {
  const identities = {
    type: "reclass",
    group: "group",
    artist: "artist",
    language: "language",
    series: "parody",
    character: "character",
    female: "female",
    male: "male",
    tag: "other",
  };
  return {
    text: namespace === "language" ? name.replace(/^[a-z]/, c => c.toUpperCase()) : name,
    query: namespace + ":" + name.replace(/ /g, "_"),
    translation: { namespace: identities[namespace], name },
  };
}
function addTag(fields, namespace, name) {
  if (typeof name !== "string" || !name.trim()) return;
  const id = {type: "category", group: "team", artist: "author", language: "language", series: "series", character: "characters", female: "female", male: "male", tag: "content"}[namespace];
  if (!id) return;
  if (!fields[id]) fields[id] = {state: "value", items: []};
  fields[id].items.push(tag(namespace, name.trim()));
}
function detailFields(data) {
  const result = {};
  const add = (namespace, values) => {
    for (const value of values) addTag(result, namespace, value);
  };
  add("type", [data.type]);
  add(
    "group",
    (data.groups || []).map((n) => n.group),
  );
  add(
    "artist",
    (data.artists || []).map((n) => n.artist),
  );
  add("language", [data.language]);
  add(
    "series",
    (data.parodys || []).map((n) => n.parody),
  );
  add(
    "character",
    (data.characters || []).map((n) => n.character),
  );
  for (const entry of data.tags || []) {
    if (entry.female === "1") add("female", [entry.tag]);
    if (entry.male === "1") add("male", [entry.tag]);
    if (!entry.female && !entry.male) add("tag", [entry.tag]);
  }
  return result;
}
const detailLoads = new Map();
async function freshGallery(comicId, context) {
  const id = idOf(comicId);
  const shared = detailLoads.get(id);
  if (shared) {
    if (context) await oho.log('Reusing an in-flight gallery request', context,
      {related: shared.context, cacheHit: true, comicId: id});
    return shared.promise;
  }
  if (!detailLoads.has(id)) {
    const pending = gallery(id, true, context).finally(() => {
      if (detailLoads.get(id)?.promise === pending) detailLoads.delete(id);
    });
    detailLoads.set(id, {promise: pending, context});
  }
  return detailLoads.get(id).promise;
}
async function gallery(comicId, fresh = false, context) {
  const id = idOf(comicId);
  let cached = galleryCache.get(id);
  const observed = fresh || !cached || Date.now() - cached.time > 60000;
  if (observed) {
    const promise = (async () => {
      const response = await request("galleries/" + id + ".js", {}, context);
      if (response.status === 404) fail("漫画不存在", "notFound");
      if (response.body.length * 2 > galleryCacheBytes)
        fail("漫画详情过大", "limitExceeded");
      const match = /^\s*var\s+galleryinfo\s*=\s*([\s\S]*?)\s*;?\s*$/.exec(response.body);
      if (!match) fail("无效的漫画详情");
      const data = JSON.parse(match[1]);
      if (
        String(data.id) !== id ||
        typeof data.title !== "string" ||
        !data.title ||
        !Array.isArray(data.files)
      )
        fail("漫画详情不匹配");
      const bytes = response.body.length * 2 + data.files.length * 128;
      if (data.files.length > 10000 || bytes > galleryCacheBytes)
        fail("漫画图片列表过大", "limitExceeded");
      for (const file of data.files) hashOf(file.hash);
      if (galleryCache.get(id) === cached) {
        cached.bytes = bytes;
        trimGalleryCache();
      }
      return data;
    })();
    cached = remember(galleryCache, id, { time: Date.now(), promise, bytes: 0, context }, 4);
    promise.catch(() => {
      if (galleryCache.get(id) === cached) galleryCache.delete(id);
    });
  }
  if (!observed && context) await oho.log('Reusing cached gallery metadata', context,
    {related: cached.context, cacheHit: true, comicId: id});
  return {...await cached.promise, _observed: observed};
}
function detailSummary(data, hook = "getList") {
  const values = detailFields(data);
  const japaneseTitle = hook === "getComic" && typeof data.japanese_title === "string"
    ? data.japanese_title.trim() : "";
  if (hook === "getComic") {
    values.pages = {state: "value", items: [{text: data.files.length + "P"}]};
    if (data.date) values.uploaded = {state: "value", items: [{text: dateText(data.date)}]};
  }
  return {
    observed: data._observed,
    id: idOf(data.id),
    title: japaneseTitle || data.title,
    ...(hook === "getComic" ? {detailSubtitle: japaneseTitle ? data.title : null} : {}),

    coverUrl: data.files.length ? thumbnail(data.files[0].hash, true) : null,

    fields: packDisplayFields(hook, values),
    description: null,
  };
}
async function select(html, css) {
  if (/^\s*<(?:td|th)\b/i.test(html)) html = "<table><tbody><tr>" + html + "</tr></tbody></table>";
  return oho.html.select(html, css);
}
async function summary(gid, hook = "getList", context) {
  const id = idOf(gid),
    response = await request("galleryblock/" + id + ".html", {}, context);
  if (response.status === 404) return detailSummary(await gallery(id, false, context), hook);
  const html = response.body;
  const [titles, images, artists, rows, labels] = await Promise.all([
    select(html, "h1.lillie > a"),
    select(html, "img"),
    select(html, ".artist-list li a"),
    select(html, ".dj-desc tr"),
    select(html, ".relatedtags li a"),
  ]);
  const title = titles[0];
  if (!title || !new RegExp("-" + id + "\\.html$").test(title.attributes.href || ""))
    fail("列表漫画身份不匹配");
  const fields = {};
  for (const artist of artists) addTag(fields, "artist", artist.text);
  let language = "";
  for (const row of rows) {
    const cells = await select(row.html, "td, th");
    if (cells.length < 2) continue;
    const key = cells[0].text.trim().toLowerCase().replace(/:$/, "");
    if (key === "series")
      for (const a of await select(cells[1].html, "a")) addTag(fields, "series", a.text);
    if (key === "language") {
      const a = (await select(cells[1].html, "a"))[0];
      language = /\/index-([\w]+)\.html/.exec(a?.attributes.href || "")?.[1] || "";
    }
  }
  for (const item of labels) {
    let name = item.text.trim(),
      ns = "tag";
    if (name.endsWith(" ♀")) {
      name = name.slice(0, -2);
      ns = "female";
    } else if (name.endsWith(" ♂")) {
      name = name.slice(0, -2);
      ns = "male";
    }
    if (name) addTag(fields, ns, name);
  }
  if (language) addTag(fields, "language", language);
  const hash = images
    .map(
      (img) =>
        /\/([a-f0-9]{64})\./.exec(img.attributes["data-src"] || img.attributes.src || "")?.[1],
    )
    .find(Boolean);
  return {
    id,
    title: title.text.trim(),

    coverUrl: hash ? thumbnail(hash, true) : null,

    fields: packDisplayFields(hook, fields),
    description: null,
  };
}
async function summaries(ids, hook = "getList", context) {
  return pool(ids, id => summary(id, hook, context));
}
// Image routing: parse the known grammar without executing remote scripts.
function parseRouting(script) {
  const base = /\bb\s*:\s*['"](\d+\/)['"]/.exec(script)?.[1];
  const method =
    /\bm\s*:\s*function\s*\(g\)\s*\{\s*var\s+o\s*=\s*([01])\s*;\s*switch\s*\(g\)\s*\{([\s\S]*?)\}\s*return\s+o\s*;?\s*\}/.exec(
      script,
    );
  // Validate the known routing grammar; never execute a response from the CDN.
  const suffix =
    /\bs\s*:\s*function\s*\(h\)\s*\{\s*var\s+m\s*=\s*\/\(\.\.\)\(\.\)\$\/\.exec\(h\);\s*return\s+parseInt\(m\[2\]\+m\[1\],\s*16\)\.toString\(10\);\s*\}/.test(
      script,
    );
  if (!base || !method || !suffix) fail("图片路由格式已更改");
  const body = method[2],
    cases = new Set();
  for (const match of body.matchAll(/case\s+(\d+)\s*:/g)) {
    const n = Number(match[1]);
    if (n < 0 || n > 4095) fail("无效的图片分片");
    cases.add(n);
  }
  const rest = body.replace(/case\s+\d+\s*:/g, "").trim();
  const changed = /^o\s*=\s*([01])\s*;\s*break\s*;$/.exec(rest);
  if (!cases.size || !changed) fail("图片分片格式已更改");
  return {
    base,
    cases,
    normal: Number(method[1]),
    changed: Number(changed[1]),
    time: Date.now(),
  };
}
async function imageRouting(context) {
  if (routing && Date.now() - routing.time < 60000) return routing;
  if (!routingLoad)
    routingLoad = (async () => {
      const response = await request("gg.js?_=" + Date.now(), {}, context);
      if (response.status !== 200) fail("无法读取图片路由", "requestFailed");
      routing = parseRouting(response.body);
      return routing;
    })().finally(() => {
      routingLoad = null;
    });
  return routingLoad;
}
// Source hooks

// Declarative display and source-owned formatting. Missing parsed values are not clears.
const display = {
  "fields": {
    "author": {
      "label": "artists",
      "type": "text",
      "action": "search",
      "role": "author"
    },
    "team": {
      "label": "groups",
      "type": "text",
      "action": "search"
    },
    "category": {
      "label": "type",
      "type": "text",
      "action": "search"
    },
    "language": {
      "label": "language",
      "type": "text",
      "action": "search"
    },
    "series": {
      "label": "series",
      "type": "text",
      "action": "search"
    },
    "characters": {
      "label": "characters",
      "type": "text",
      "action": "search"
    },
    "female": {
      "label": "females",
      "type": "text",
      "action": "search"
    },
    "male": {
      "label": "males",
      "type": "text",
      "action": "search"
    },
    "content": {
      "label": "others",
      "type": "text",
      "action": "search"
    },
    "pages": {
      "label": "页数",
      "type": "text",
      "action": "none"
    },
    "uploaded": {
      "label": "上传时间",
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
      "female",
      "male",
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
    "female",
    "male",
    "content",
    "pages",
    "uploaded"
  ],
  "capabilities": {
    "getRecommendations": ["author", "team", "category", "language", "series", "characters", "female", "male", "content"],
    "search": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "female",
      "male",
      "content"
    ],
    "getList": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "female",
      "male",
      "content"
    ],
    "getComic": [
      "author",
      "team",
      "category",
      "language",
      "series",
      "characters",
      "female",
      "male",
      "content",
      "pages",
      "uploaded"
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
  searchFilters: [sortFilter],
  listFilters: [sortFilter],
  explore: [{ id: "latest", title: "最新", target: { kind: "latest" }, filters: [] }],
  async formatTagQuery({ namespace, name }) {
    const fixed =
      {
        reclass: "type",
        parody: "series",
        other: "tag",
        mixed: "tag",
        temp: "tag",
        cosplayer: "tag",
      }[namespace] || namespace;
    if (!namespaces.includes(fixed) || typeof name !== "string" || !name)
      fail("不支持的标签命名空间");
    return fixed + ":" + name.replace(/ /g, "_");
  },
  async resolveInput({ input }) {
    const match = /^https:\/\/hitomi\.la\/\w+\/[^/?#]+-(\d+)\.html(?:[?#].*)?$/.exec(input.trim());
    return match ? { comicId: idOf(match[1]) } : null;
  },
  async search({ query, page, filters = {} }, context) {
    return resultPage(query, filters.sort || "0", page, context);
  },
  async getCategories() {
    return [
      {
        title: "语言",
        items: [
          ["汉语", "chinese"],
          ["英语", "english"],
        ].map(([title, value]) => ({
          title,
          target: { kind: "category", query: "language:" + value },
        })),
      },
      {
        title: "类别",
        items: [
          ["同人志", "doujinshi"],
          ["漫画", "manga"],
          ["画师CG", "artistcg"],
          ["游戏CG", "gamecg"],
          ["图集", "imageset"],
          ["动画", "anime"],
        ].map(([title, value]) => ({
          title,
          target: { kind: "category", query: "type:" + value },
        })),
      },
      {
        title: "排行榜",
        items: [{ title: "排行榜", target: { kind: "ranking" } }],
      },
    ];
  },
  async getListFilters({ target }) {
    if (target.kind === "latest") return [];
    return target.kind === "ranking" ? [rankingFilter] : [sortFilter];
  },
  async getList({ target, page, filters = {} }, context) {
    if (target.kind === "latest") return resultPage("", "0", page, context);
    if (target.kind === "category") {
      if (typeof target.query !== "string" || !/^(language|type):/.test(target.query))
        fail("无效的分类");
      return resultPage(target.query, filters.sort || "0", page, context);
    }
    if (target.kind === "ranking") {
      const period = filters.period || "today";
      if (!periods.includes(period)) fail("无效的排行周期");
      return resultPage("", String(periods.indexOf(period) + 2), page, context);
    }
    fail("未知列表", "unsupported");
  },
  async getComic({ comicId }, context) {
    return detailSummary(await freshGallery(comicId, context), "getComic");
  },
  async getRecommendations({ comicId }, context) {
    const data = await freshGallery(comicId, context);
    const related = [...new Set((data.related || []).map(idOf))]
      .filter((id) => id !== String(data.id))
      .slice(0, 25);
    return { items: await summaries(related, "getRecommendations", context) };
  },
  async getGallery({ comicId }, context) {
    const data = await gallery(comicId, false, context);
    if (data.type === "anime") fail("不支持视频浏览", "unsupported");
    if (!data.files.length) fail("漫画没有图片", "notFound");
    return {
      title: data.title,
      pages: data.files.map((file, i) => ({
        id: String(i + 1),
        hash: file.hash,
      })),
    };
  },
  async getThumbnails({ comicId, cursor = null }, context) {
    const data = await gallery(comicId, false, context),
      prefix = idOf(comicId) + ":";
    if (
      cursor !== null &&
      (typeof cursor !== "string" ||
        !cursor.startsWith(prefix) ||
        !/^\d+$/.test(cursor.slice(prefix.length)))
    )
      fail("无效的缩略图游标");
    const offset = cursor === null ? 0 : Number(cursor.slice(prefix.length));
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > data.files.length)
      fail("无效的缩略图位置");
    const end = Math.min(offset + 100, data.files.length);
    return {
      items: data.files.slice(offset, end).map((file, i) => ({
        id: String(offset + i + 1),
        pageIndex: offset + i,
        image: { url: thumbnail(file.hash), headers: { Referer: origin } },
      })),
      nextCursor: end < data.files.length ? prefix + end : null,
    };
  },
  async resolveImage({ comicId, pageIndex, page }, context) {
    idOf(comicId);
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || page.id !== String(pageIndex + 1))
      fail("图片页号不匹配");
    const hash = hashOf(page.hash),
      config = await imageRouting(context);
    const shard = parseInt(hash.slice(-1) + hash.slice(-3, -1), 16);
    const server = 1 + (config.cases.has(shard) ? config.changed : config.normal);
    return {
      url: `https://a${server}.${imageDomain}/${config.base}${shard}/${hash}.avif`,
      headers: { Referer: origin },
    };
  },
  async resolveCover({ url }) {
    if (
      typeof url !== "string" ||
      !/^https:\/\/atn\.gold-usergeneratedcontent\.net\/avif(?:big|small)tn\/[a-f0-9]\/[a-f0-9]{2}\/[a-f0-9]{64}\.avif$/.test(
        url,
      )
    )
      fail("无效的封面 URL");
    return { url, headers: { Referer: origin } };
  },
});
