/* @oho-source
{
  "id": "jm",
  "name": "禁漫天堂",
  "version": "0.1.0",
  "apiVersion": 1,
  "description": "JM 移动接口。仅提供阅读框架接入，不提供漫画内容。"
}
*/
/// <reference path="../oho.js" />

// Site configuration
const JM_FALLBACK = ["www.cdntwice.org", "www.cdnsha.org", "www.cdnaspa.cc", "www.cdnntr.cc"];
const JM_IMAGE = "https://cdn-msp.jmapinodeudzn.net";
const JM_DOMAINS = "https://rup4a04-c02.tos-cn-hongkong.bytepluses.com/newsvr-2025.txt";
const JM_UA =
  "Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36";
const JM_SORTS = [
  { value: "mr", label: "最新" },
  { value: "mv", label: "总排行" },
  { value: "mv_m", label: "月排行" },
  { value: "mv_w", label: "周排行" },
  { value: "mv_t", label: "日排行" },
  { value: "mp", label: "最多图片" },
  { value: "tf", label: "最多喜欢" },
];
/** @type {Filter} */
const JM_SORT_FILTER = {
  key: "sort",
  type: "dropdown",
  label: "排序",
  default: "mr",
  options: JM_SORTS,
};
/** @type {Setting[]} */
const JM_SETTINGS = [
  { key: "username", type: "textfield", label: "用户名" },
  { key: "password", type: "textfield", label: "密码", secret: true },
  {
    key: "login",
    type: "button",
    label: "登录",
    role: "login",
    loggedIn: false,
    form: ["username", "password"],
  },
  { key: "logout", type: "button", label: "注销", role: "logout" },
  { key: "refreshDomains", type: "button", label: "刷新域名列表", actionLabel: "刷新" },
  { key: "refreshDomainsOnStart", type: "switch", label: "启动时刷新域名列表", default: true },
  {
    key: "apiDomain",
    type: "dropdown",
    label: "Api域名",
    default: "1",
    options: [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
  },
  {
    key: "imageStream",
    type: "dropdown",
    label: "图片分流",
    default: "1",
    options: [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
  },
  {
    key: "favoriteOrder",
    type: "dropdown",
    label: "收藏夹排序",
    default: "mr",
    options: [
      { value: "mr", label: "添加时间" },
      { value: "mp", label: "更新时间" },
    ],
  },
  { key: "dailyCheckInTask", type: "switch", label: "每日自动签到", default: false },
  { key: "dailyCheckIn", type: "button", label: "手动签到", actionLabel: "签到" },
];
// Connection lifecycle, serialized authentication and per-comic writes
let jmBoot = null;
let jmStartupPending = true;
let jmAuthEpoch = 0;
let jmAuthRevision = 0;
let jmAuthTail = Promise.resolve();
let jmRelogin = null;
const jmRequests = new Set();
const jmCheckIns = new Map();

// Validation and protocol encoding
function jmError(code, message) {
  return new oho.Error(code, message);
}
function jmId(value) {
  const text = String(value == null ? "" : value).replace(/^jm/i, "");
  if (!/^\d{1,24}$/.test(text)) throw jmError("invalidData", "无效的 JM 编号");
  return text.replace(/^0+(?=\d)/, "");
}
function jmPage(page) {
  if (!Number.isSafeInteger(page) || page < 1) throw jmError("invalidData", "页码必须是正整数");
  return page;
}
function jmObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw jmError("invalidData", "JM 返回了无效数据");
  return value;
}
function jmArray(value) {
  if (!Array.isArray(value)) throw jmError("invalidData", "JM 返回了无效列表");
  return value;
}
function jmCount(value) {
  if (value === null || value === undefined || value === "") return null;
  const count = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}
function jmDisplayCount(value) {
  const count = jmCount(value);
  if (count !== null) return String(count);
  // The site also returns already formatted counters such as "1.2万".
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function jmTotal(total, capacity) {
  const count = jmCount(total);
  if (count === null) throw jmError("invalidData", "JM 未返回有效的总数");
  return Math.max(1, Math.ceil(count / capacity));
}
function jmFlag(value) {
  if (value === true || value === 1 || value === "1" || value === "true") return true;
  if (value === false || value === 0 || value === "0" || value === "false") return false;
  return null;
}
function jmOrigin(value) {
  if (typeof value !== "string") throw jmError("invalidData", "无效的服务器地址");
  const url = (/^https?:\/\//i.test(value) ? value : "https://" + value).replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(url))
    throw jmError("invalidData", "服务器必须是 HTTPS 域名");
  return url;
}
function jmHeaders(image = false) {
  return {
    Accept: image ? "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8" : "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    "User-Agent": JM_UA,
    Referer: "https://localhost/",
    "X-Requested-With": "com.example.app",
    ...(image ? {} : { Origin: "https://localhost" }),
  };
}
function jmMd5Pure(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(++i);
      const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(i < 4 ? (bitLen >>> (i * 8)) & 0xff : (Math.floor(bitLen / 0x100000000) >>> ((i - 4) * 8)) & 0xff);
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const k = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
  ];
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const m = new Uint32Array(16);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let j = 0; j < 16; j++) {
      const idx = offset + j * 4;
      m[j] = bytes[idx] | (bytes[idx + 1] << 8) | (bytes[idx + 2] << 16) | (bytes[idx + 3] << 24);
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      const sum = (A + F + k[i] + m[g]) | 0;
      A = D; D = C; C = B;
      B = (B + ((sum << s[i]) | (sum >>> (32 - s[i])))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const hex = (n) => {
    let out = "";
    for (let i = 0; i < 4; i++) out += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
    return out;
  };
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}
async function jmMd5(text) {
  return jmMd5Pure(text);
}
async function jmDecrypt(input, secret) {
  if (typeof input !== "string") throw jmError("invalidData", "JM 返回了无效密文");
  const [key, cipherBytes] = await Promise.all([
    oho.crypto.encode(jmMd5Pure(secret)),
    oho.crypto.encode(input, "base64"),
  ]);
  const bytes = await oho.crypto.aesEcbDecrypt({
    bytes: cipherBytes,
    key,
    padding: "pkcs7",
  });
  const text = await oho.crypto.decode(bytes);
  const start = text.search(/[\[{]/);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start < 0 || end < start) throw jmError("invalidData", "JM 解密结果不是 JSON");
  try {
    return JSON.parse(text.substring(start, end + 1));
  } catch (_) {
    throw jmError("invalidData", "JM 解密结果无效");
  }
}
function jmImageDimensions(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 24) return null;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) break;
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 1 >= bytes.length) break;
      const len = (bytes[i] << 8) | bytes[i + 1];
      if (len < 2 || i + len > bytes.length) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        const height = (bytes[i + 3] << 8) | bytes[i + 4];
        const width = (bytes[i + 5] << 8) | bytes[i + 6];
        return width > 0 && height > 0 ? { width, height } : null;
      }
      i += len;
    }
  }
  return null;
}
// Domain discovery and authenticated transport
async function jmRefreshDomains(diagnostic) {
  let domains = JM_FALLBACK.slice();
  let refreshed = false;
  try {
    const response = await oho.http.request({
      url: JM_DOMAINS,
      headers: jmHeaders(),
      responseType: "text",
      timeoutMs: 4000,
    }, diagnostic);
    if (response.status === 200) {
      const data = jmObject(await jmDecrypt(response.body, "diosfjckwpqpdfjkvnqQjsik"));
      const next = jmArray(data.Server).slice(0, 4).map(jmOrigin);
      if (next.length) {
        domains = next;
        refreshed = true;
      }
    }
  } catch (_) {
    /* Domain discovery is optional; known fallback remains available. */
  }
  await oho.storage.set("domains", domains);
  return { domains, refreshed };
}
async function jmContext(refreshDomains = true, diagnostic) {
  if (!jmBoot) {
    // Rebuilding connection state after a setting change is not a new startup.
    const startup = jmStartupPending;
    jmStartupPending = false;
    jmBoot = (async () => {
      let domains = await oho.storage.get("domains");
      if (startup && refreshDomains && (await oho.settings.get("refreshDomainsOnStart")))
        domains = (await jmRefreshDomains(diagnostic)).domains;
      if (!Array.isArray(domains) || !domains.length) domains = JM_FALLBACK;
      const index = Number(await oho.settings.get("apiDomain")) - 1;
      const base = jmOrigin(domains[index] || domains[0]);
      const storedImage = await oho.storage.get("imageHost");
      const image = storedImage ? jmOrigin(storedImage) : JM_IMAGE;
      return { base, image };
    })();
    jmBoot.catch(() => {
      jmBoot = null;
    });
  }
  return jmBoot;
}
function jmCheckAuth(epoch) {
  if (epoch !== jmAuthEpoch) throw jmError("cancelled", "登录状态已改变，请重试");
}
function jmQueueAuth(operation) {
  const pending = jmAuthTail.then(async () => {
    // Old responses can update the host Cookie jar. Drain admitted transports
    // before replacing/clearing the session, without waiting on retrying hooks.
    await Promise.allSettled([...jmRequests]);
    return operation();
  });
  jmAuthTail = pending.catch(() => {});
  return pending;
}
async function jmForgetAuth() {
  await oho.cookies.clear();
  await oho.storage.remove("uid");
  await oho.secrets.remove("credentials");
}
async function jmAuthenticate(username, password, epoch, expectedUid, deadline, diagnostic) {
  jmCheckAuth(epoch);
  if (expectedUid) await oho.cookies.clear();
  const data = jmWriteResult(
    await jmRaw(
      "/login",
      "username=" + encodeURIComponent(username) + "&password=" + encodeURIComponent(password),
      deadline ? 6000 : 8000,
      epoch,
      deadline,
      diagnostic,
    ),
  );
  if (!data.uid) throw jmError("requestFailed", "JM 未确认登录成功");
  const uid = jmId(data.uid);
  if (expectedUid && uid !== expectedUid) {
    await jmForgetAuth();
    throw jmError("loginRequired", "JM 重新登录账号不一致，请手动登录");
  }
  jmCheckAuth(epoch);
  await oho.secrets.set("credentials", { username, password, uid });
  await oho.storage.set("uid", uid);
  jmCheckAuth(epoch);
  jmAuthRevision++;
}
async function jmRaw(path, body, timeoutMs = 8000, epoch = jmAuthEpoch, deadline, diagnostic, allowPlainData = false) {
  // Auth mutations are serialized, so reads/writes cannot use half-updated cookies.
  // /login itself runs inside that queue and must not await its own completion.
  if (path !== "/login") await jmAuthTail;
  jmCheckAuth(epoch);
  const context = await jmContext(true, diagnostic);
  const time = Math.floor(Date.now() / 1000);
  const headers = {
    ...jmHeaders(),
    Authorization: "Bearer",
    token: await jmMd5(time + "18comicAPPContent"),
    tokenparam: time + ",2.0.16",
  };
  if (body !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded";
  // Authentication may have queued while request headers were being prepared.
  if (path !== "/login") await jmAuthTail;
  jmCheckAuth(epoch);
  if (deadline !== undefined) {
    timeoutMs = Math.min(timeoutMs, deadline - Date.now());
    if (timeoutMs < 1) throw jmError("requestFailed", "JM 请求超时，请重试");
  }
  const request = oho.http.request({
    url: context.base + path,
    method: body === undefined ? "GET" : "POST",
    headers,
    ...(body === undefined ? {} : { body }),
    responseType: "text",
    timeoutMs,
  }, diagnostic);
  jmRequests.add(request);
  let response;
  try {
    response = await request;
  } finally {
    jmRequests.delete(request);
  }
  jmCheckAuth(epoch);
  let payload = response.body;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch (_) {
      payload = null;
    }
  }
  const message =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? [payload.errorMsg, payload.msg].find((value) => typeof value === "string" && value.trim())
      : null;
  if (response.status === 401) {
    if (path === "/login") throw jmError("requestFailed", message || "JM 登录失败：HTTP 401");
    if (message === "請先登入會員" || message === "请先登录会员") {
      const loggedIn = !!(await oho.storage.get("uid"));
      throw jmError(
        "loginRequired",
        loggedIn ? "JM 登录已失效，请重新登录" : "请先在 JM 源设置中登录",
      );
    }
    throw jmError("requestFailed", message || "JM 请求被拒绝：HTTP 401");
  }
  if (response.status !== 200)
    throw jmError("requestFailed", message || "JM 请求失败：HTTP " + response.status);
  if (payload === null) throw jmError("requestFailed", "JM 返回了非 JSON 响应");
  const envelope = jmObject(payload);
  if (envelope.code !== undefined && Number(envelope.code) !== 200) {
    const error = jmError(
      "requestFailed",
      String(envelope.errorMsg || envelope.msg || "JM 拒绝了请求"),
    );
    error.jmRejected = true;
    throw error;
  }
  if (typeof envelope.data !== "string") {
    if (allowPlainData && envelope.data !== null && typeof envelope.data === "object") {
      jmCheckAuth(epoch);
      return envelope.data;
    }
    throw jmError(
      "requestFailed",
      String(envelope.errorMsg || envelope.msg || "JM 未返回有效数据"),
    );
  }
  const data = await jmDecrypt(envelope.data, time + "185Hcomic3PAPP7R");
  jmCheckAuth(epoch);
  return data;
}
async function jmEnsureRelogin(epoch, uid, revision, deadline, diagnostic, fallbackError) {
  jmCheckAuth(epoch);
  if (revision === jmAuthRevision) {
    if (!jmRelogin) {
      jmRelogin = jmQueueAuth(async () => {
        jmCheckAuth(epoch);
        if (revision !== jmAuthRevision) return;
        const credentials = oho.secrets ? await oho.secrets.get("credentials") : null;
        if (
          !credentials ||
          credentials.uid !== String(uid) ||
          typeof credentials.username !== "string" ||
          !credentials.username ||
          typeof credentials.password !== "string" ||
          !credentials.password
        )
          throw fallbackError;
        await jmAuthenticate(
          credentials.username,
          credentials.password,
          epoch,
          String(uid),
          deadline,
          diagnostic,
        );
      });
    }
    const pending = jmRelogin;
    try {
      await pending;
    } finally {
      if (jmRelogin === pending) jmRelogin = null;
    }
  }
  jmCheckAuth(epoch);
}
async function jmRead(path, diagnostic, timeoutMs = 8000) {
  const epoch = jmAuthEpoch,
    deadline = Date.now() + (timeoutMs < 8000 ? timeoutMs : 18000);
  await jmAuthTail;
  jmCheckAuth(epoch);
  const uid = await oho.storage.get("uid"),
    revision = jmAuthRevision;
  try {
    return await jmRaw(path, undefined, timeoutMs, epoch, deadline, diagnostic);
  } catch (error) {
    // Only the explicit membership-expired response is safe to interpret as 401 auth.
    if (error.code !== "loginRequired" || !uid) throw error;
    await jmEnsureRelogin(epoch, uid, revision, deadline, diagnostic, error);
    // One retry only. Raw POST mutations never pass through this retry path.
    return jmRaw(path, undefined, timeoutMs, epoch, deadline, diagnostic);
  }
}
async function jmApi(path, body, diagnostic) {
  const value = body === undefined ? await jmRead(path, diagnostic) : await jmRaw(path, body, undefined, undefined, undefined, diagnostic);
  if (await oho.settings.get("dailyCheckInTask")) {
    // Await the guarded task: no detached work is allowed to outlive a hook.
    // Signing in cannot fail the original read or trigger replay of a write.
    try {
      await jmDaily(true, diagnostic);
    } catch (_) {
      /* Last result is visible in settings. */
    }
  }
  return value;
}
async function jmRequireLogin() {
  const epoch = jmAuthEpoch;
  await jmAuthTail;
  jmCheckAuth(epoch);
  if (!(await oho.storage.get("uid"))) throw jmError("loginRequired", "请先在 JM 源设置中登录");
}
function jmWriteResult(data) {
  jmObject(data);
  if (
    data.status === "fail" ||
    data.status === "error" ||
    (data.code !== undefined && Number(data.code) !== 200)
  ) {
    const error = jmError("requestFailed", String(data.msg || data.errorMsg || "JM 操作失败"));
    error.jmRejected = true;
    throw error;
  }
  return data;
}
function jmConfirmWrite(data) {
  jmWriteResult(data);
  if (data.status !== "ok") throw jmError("outcomeUnknown", "JM 未明确确认操作成功");
  return data;
}
// Image hosts and comic snapshots
async function jmRefreshImages(diagnostic) {
  const stream = String((await oho.settings.get("imageStream")) || "1");
  const data = jmObject(
    await jmRead("/setting?app_img_shunt=" + encodeURIComponent(stream) + "&express=", diagnostic),
  );
  const image = jmOrigin(data.img_host);
  await oho.storage.set("imageHost", image);
  (await jmContext(true, diagnostic)).image = image;
  return image;
}
async function jmImageHost(refresh = false, diagnostic) {
  const context = await jmContext(true, diagnostic);
  // Metadata uses the cached/built-in host. Only image transport needs discovery.
  if (refresh && !context.imageReady) {
    // Failure leaves the built-in/last working image host usable.
    if (!context.imageTask)
      context.imageTask = jmRefreshImages(diagnostic)
        .catch(() => context.image)
        .finally(() => {
          context.imageReady = true;
        });
    await context.imageTask;
  }
  return context.image;
}
function jmCover(host, id) {
  return host + "/media/albums/" + jmId(id) + "_3x4.jpg";
}
function jmContent(value) {
  const values = Array.isArray(value) ? value : [value];
  return displayItems(values.filter(item => typeof item === "string" && item.trim())
    .map(item => ({text: item.trim(), query: item})));
}
function jmComic(data, host, hook = "getList") {
  jmObject(data);
  const id = jmId(data.id);
  const values = {author: jmContent(data.author)};
  if (hook === "getComic") {
    const timestamp = Number(data.addtime);
    values.updated = displayText(Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp * 1000).toISOString().slice(0, 10) : null);
    values.views = displayText(jmDisplayCount(data.total_views));
    values.content = jmContent(data.tags);
    values.works = jmContent(data.works);
    values.characters = jmContent(data.actors);
  } else {
    values.categories = displayItems([data.category?.title, data.category_sub?.title]
      .filter(item => typeof item === "string" && item.trim())
      .map(item => ({text: item.trim(), query: item})));
  }
  return {
    id, title: String(data.name || data.title || "JM" + id), coverUrl: jmCover(host, id),
    description: String(data.description || ""), fields: packDisplayFields(hook, values),
  };
}
function jmHomeTarget(data) {
  const title = String(data.title || "推荐");
  if (data.type === "promote") return { kind: "promote", id: String(data.id), title };
  if (data.type === "category_id") return { kind: "category", id: String(data.slug), title };
  if (data.type === "not_in_category_id")
    return { kind: "search", query: String(data.slug), title };
  return null;
}
function jmSort(filters, fallback = "mr") {
  const sort = (filters && filters.sort) || fallback;
  if (!JM_SORTS.some((item) => item.value === sort)) throw jmError("invalidData", "无效的 JM 排序");
  return sort;
}
// Share overlapping detail/recommendation reads, never retain completed albums.
const jmAlbums = new Map();
async function jmAlbum(comicId, diagnostic) {
  const id = jmId(comicId);
  const shared = jmAlbums.get(id);
  if (shared) {
    if (diagnostic) await oho.log('Reusing an in-flight album request', diagnostic,
      {related: shared.context, cacheHit: true, comicId: id});
    return shared.promise;
  }
  if (!jmAlbums.has(id)) {
    const pending = jmApi("/album?id=" + id, undefined, diagnostic).then(jmObject)
      .finally(() => { if (jmAlbums.get(id)?.promise === pending) jmAlbums.delete(id); });
    jmAlbums.set(id, {promise: pending, context: diagnostic});
  }
  return jmAlbums.get(id).promise;
}
function jmChapters(data, id) {
  const series = jmArray(data.series || []).slice()
    .sort((a, b) => Number(a.sort) - Number(b.sort));
  return series.length ? series.map((e, index) => ({
    id: jmId(e.id),
    title: typeof e.name === "string" && e.name.trim() ? e.name.trim() : "第" + (index + 1) + "话",
    order: index + 1,
  })) : [{ id, title: "第1话", order: 1 }];
}
async function jmState(comicId, diagnostic) {
  await jmRequireLogin();
  const data = jmObject(await jmRead("/album?id=" + jmId(comicId), diagnostic));
  const isFavorited = jmFlag(data.is_favorite);
  return { comicId: jmId(comicId), isFavorited, folderIds: isFavorited === false ? [] : null };
}
// Account mutations: check-in and explicit favorite writes
function jmDailySigned(record) {
  if (!record || !Array.isArray(record.record)) return null;
  let latest = null;
  const visit = (list) => {
    for (const entry of list) {
      if (Array.isArray(entry)) visit(entry);
      else if (entry && typeof entry === "object" && typeof entry.signed === "boolean")
        latest = entry.signed;
    }
  };
  visit(record.record);
  return latest;
}
async function jmDaily(automatic, diagnostic) {
  const uid = await oho.storage.get("uid");
  if (!uid) {
    if (automatic) return "未登录，未签到";
    throw jmError("loginRequired", "请先登录再签到");
  }
  if (jmCheckIns.has(uid)) return jmCheckIns.get(uid);
  const key = (name) => name + ":" + jmId(uid);
  const task = (async () => {
    const now = new Date();
    const today = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    if ((await oho.storage.get(key("lastCheckInDate"))) === today) return "今天已经签到";
    if (automatic && (await oho.storage.get(key("lastCheckInAttemptDate"))) === today)
      return "今天已尝试自动签到，可手动重试";
    await oho.storage.set(key("lastCheckInAttemptDate"), today);
    const dailyPath = "/daily?user_id=" + encodeURIComponent(String(uid));
    const timeoutMs = automatic ? 2000 : 8000;
    let relogged = false;
    const ensureSession = async (fallbackError) => {
      if (relogged || !oho.secrets) return false;
      const epoch = jmAuthEpoch;
      const revision = jmAuthRevision;
      const deadline = Date.now() + (automatic ? 4000 : 18000);
      relogged = true;
      try {
        await jmEnsureRelogin(epoch, uid, revision, deadline, diagnostic, fallbackError);
        return true;
      } catch (err) {
        if (err === fallbackError) return false;
        throw err;
      }
    };
    try {
      // /daily and /daily_chk return HTTP 200 even without a session cookie for
      // the active API domain (for example right after switching or refreshing
      // domains). Re-authenticate on the active domain when it has no cookies.
      if (oho.cookies && oho.secrets) {
        const context = await jmContext(true, diagnostic);
        const cookies = await oho.cookies.get(context.base);
        if (!Array.isArray(cookies) || !cookies.length) {
          await ensureSession(null);
        }
      }
      const record = jmObject(
        await jmRead(dailyPath, diagnostic, timeoutMs),
      );
      if (record.daily_id === undefined || record.daily_id === null)
        throw jmError("invalidData", "JM 未返回签到活动编号");
      if (jmDailySigned(record) === true) {
        await oho.storage.set(key("lastCheckInDate"), today);
        await oho.storage.set(key("checkInMessage"), "今天已经签到");
        return "今天已经签到";
      }
      const submitCheckIn = () =>
        jmRaw(
          "/daily_chk",
          "user_id=" +
            encodeURIComponent(String(uid)) +
            "&daily_id=" +
            encodeURIComponent(String(record.daily_id)),
          timeoutMs,
          undefined,
          undefined,
          diagnostic,
          true,
        );
      let chk = await submitCheckIn();
      if (chk && !Array.isArray(chk) && typeof chk.msg === "string" && chk.msg.trim()) {
        const msg = chk.msg.trim();
        await oho.storage.set(key("lastCheckInDate"), today);
        await oho.storage.set(key("checkInMessage"), msg);
        return msg;
      }
      // JM's /daily_chk returns {"code":200,"data":[]} with no message,
      // including for unauthenticated/expired sessions; confirm via /daily.
      let after = jmObject(
        await jmRead(dailyPath, diagnostic, timeoutMs),
      );
      if (jmDailySigned(after) === false && !relogged) {
        // The active domain's cookie may have expired without triggering 401.
        if (await ensureSession(null)) {
          chk = await submitCheckIn();
          if (chk && !Array.isArray(chk) && typeof chk.msg === "string" && chk.msg.trim()) {
            const msg = chk.msg.trim();
            await oho.storage.set(key("lastCheckInDate"), today);
            await oho.storage.set(key("checkInMessage"), msg);
            return msg;
          }
          after = jmObject(
            await jmRead(dailyPath, diagnostic, timeoutMs),
          );
        }
      }
      if (jmDailySigned(after) === false)
        throw jmError("outcomeUnknown", "JM 未确认签到成功，请检查登录状态后重试");
      await oho.storage.set(key("lastCheckInDate"), today);
      await oho.storage.set(key("checkInMessage"), "签到成功");
      return "签到成功";
    } catch (error) {
      await oho.storage.set(key("checkInMessage"), "签到失败，请手动重试");
      throw error;
    }
  })();
  jmCheckIns.set(uid, task);
  try {
    return await task;
  } finally {
    jmCheckIns.delete(uid);
  }
}
async function jmSetFavorite(comicId, folderId, diagnostic) {
  await jmRequireLogin();
  const id = jmId(comicId);
  if (folderId !== null && (typeof folderId !== "string" || !/^\d+$/.test(folderId)))
    throw jmError("invalidData", "请选择可写的收藏夹");
  // Presence-mode callers already read is_favorite when opening the editor.
  // Submit the chosen action once, without another read, replay or rollback.
  const result = jmConfirmWrite(await jmRaw("/favorite", "aid=" + id, undefined, undefined, undefined, diagnostic));
  if (result.type !== (folderId === null ? "remove" : "add"))
    throw jmError("outcomeUnknown", "收藏操作结果与预期不一致，请刷新后重试");
  // A new favorite starts in the default placement. Only custom targets need
  // the second write; existing favorites are never offered an add/move action.
  if (folderId !== null && folderId !== "0") {
    jmConfirmWrite(await jmRaw(
      "/favorite_folder",
      "type=move&folder_id=" + encodeURIComponent(folderId) + "&aid=" + id,
      undefined, undefined, undefined, diagnostic,
    ));
  }
  return null;
}

// Source hooks

// Declarative display and source-owned formatting. Missing parsed values are not clears.
const display = {
  fields: {
    author: {label: "作者", type: "text", action: "search", role: "author"},
    categories: {label: "分类", type: "text", action: "search"},
    content: {label: "标签", type: "text", action: "search"},
    works: {label: "作品", type: "text", action: "search"},
    characters: {label: "角色", type: "text", action: "search"},
    updated: {label: "更新", type: "text", action: "none"},
    views: {label: "浏览", type: "text", action: "none"},
  },
  list: {
    subtitle: ["author"],
    tags: ["categories", "content", "works", "characters"],
    stats: ["views"],
    badge: [],
    rating: [],
  },
  detail: ["author", "categories", "content", "works", "characters", "updated", "views"],
  capabilities: {
    getHome: ["author", "categories"],
    search: ["author", "categories"],
    getList: ["author", "categories"],
    getRecommendations: ["author", "categories"],
    getComic: ["author", "categories", "content", "works", "characters", "updated", "views"],
    getFavoriteComics: ["author", "categories"],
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
  settings: JM_SETTINGS,
  searchFilters: [JM_SORT_FILTER],
  listFilters: [JM_SORT_FILTER],
  explore: [{ id: "home", title: "首页", target: { kind: "home" } }],
  favorites: { folders: true, create: true, membership: "single", state: "presence" },
  async getSettings() {
    await jmAuthTail;
    const uid = await oho.storage.get("uid");
    return JM_SETTINGS.map((item) => (item.role === "login" ? { ...item, loggedIn: !!uid } : item));
  },
  async onAction({ key, values = {} }, diagnostic) {
    if (key === "login") {
      const { username, password } = values;
      if (typeof username !== "string" || !username || typeof password !== "string" || !password)
        throw jmError("invalidData", "请先填写用户名和密码");
      const epoch = ++jmAuthEpoch;
      jmRelogin = null;
      await jmQueueAuth(async () => {
        jmCheckAuth(epoch);
        await jmForgetAuth();
        await jmAuthenticate(username, password, epoch, undefined, undefined, diagnostic);
      });
      return { message: "登录成功" };
    }
    if (key === "logout") {
      jmAuthEpoch++;
      jmRelogin = null;
      await jmQueueAuth(jmForgetAuth);
      return { message: "已退出登录" };
    }
    if (key === "refreshDomains") {
      const result = await jmRefreshDomains(diagnostic);
      jmBoot = null;
      await jmContext(false, diagnostic);
      return { message: result.refreshed ? "域名列表已更新" : "刷新失败，已使用内置备用域名" };
    }
    if (key === "dailyCheckIn") return { message: await jmDaily(false, diagnostic) };
    throw jmError("unsupported", "未知操作");
  },
  async onSettingChanged({ key }) {
    if (key === "imageStream" || key === "apiDomain") {
      // Settings only invalidate local state; resolve the new host on content use.
      await oho.storage.remove("imageHost");
      jmBoot = null;
    }
    if (key === "username" || key === "password") {
      jmAuthEpoch++;
      jmRelogin = null;
      await jmQueueAuth(jmForgetAuth);
    }
    return null;
  },
  async resolveInput({ input }) {
    const value = typeof input === "string" ? input.trim() : "";
    return /^(?:jm)?\d+$/i.test(value) ? { comicId: jmId(value) } : null;
  },
  async getHome(_, diagnostic) {
    const host = await jmImageHost(false, diagnostic);
    const data = jmArray(await jmApi("/promote?page=0", undefined, diagnostic));
    return {
      sections: data
        .filter((e) => e.type !== "library" && e.type !== "novels")
        .map((e, index) => ({
          id: String(e.id == null ? index : e.id) + ":" + index,
          title: String(e.title || "推荐"),
          comics: jmArray(e.content).map((item) => jmComic(item, host, "getHome")),
          more: jmHomeTarget(e),
        })),
    };
  },
  async getCategories() {
    const categories = [
      ["最新 A 漫", "0"],
      ["同人", "doujin"],
      ["单本", "single"],
      ["短篇", "short"],
      ["其他类", "another"],
      ["韩漫", "hanman"],
      ["美漫", "meiman"],
      ["Cosplay", "another_cosplay"],
      ["3D", "3D"],
      ["禁漫汉化组", "禁漫漢化組"],
    ];
    const keywords = (title, words) => ({
      title,
      items: words.map((word) => ({ title: word, target: { kind: "search", query: word } })),
    });
    return [
      { title: "推荐", items: [{ title: "每周必看", target: { kind: "weekly" } }] },
      {
        title: "排行",
        items: JM_SORTS.filter((e) => ["mv", "mv_m", "mv_w", "mv_t"].includes(e.value)).map(
          (e) => ({ title: e.label, target: { kind: "ranking", sort: e.value } }),
        ),
      },
      {
        title: "成人 A 漫",
        items: categories.map(([title, id]) => ({ title, target: { kind: "category", id } })),
      },
      keywords("主题 A 漫", [
        "無修正",
        "劇情向",
        "青年漫",
        "校服",
        "純愛",
        "人妻",
        "教師",
        "百合",
        "Yaoi",
        "性轉",
        "NTR",
        "女裝",
        "癡女",
        "全彩",
        "女性向",
        "完結",
        "禁漫漢化組",
      ]),
      keywords("角色扮演", [
        "御姐",
        "熟女",
        "巨乳",
        "貧乳",
        "女性支配",
        "教師",
        "女僕",
        "護士",
        "泳裝",
        "眼鏡",
        "連褲襪",
        "其他制服",
        "兔女郎",
      ]),
      keywords("特殊题材", [
        "群交",
        "足交",
        "束縛",
        "肛交",
        "阿黑顏",
        "藥物",
        "扶他",
        "調教",
        "野外露出",
        "催眠",
        "自慰",
        "觸手",
        "獸交",
        "亞人",
        "怪物女孩",
        "皮物",
        "ryona",
        "騎大車",
        "CG",
        "重口",
        "獵奇",
        "非H",
        "血腥暴力",
        "站長推薦",
      ]),
    ];
  },
  async getListFilters({ target }, diagnostic) {
    if (target && target.kind === "promote") return [];
    if (target && target.kind === "weekly") {
      const data = jmObject(await jmApi("/week", undefined, diagnostic));
      const options = jmArray(data.categories).map((e) => ({
        value: String(e.id),
        label: String(e.time),
      }));
      if (!options.length) throw jmError("notFound", "暂无每周必看期数");
      return [
        { key: "period", type: "dropdown", label: "期数", default: options[0].value, options },
        {
          key: "type",
          type: "dropdown",
          label: "类型",
          default: "manga",
          options: [
            { value: "manga", label: "日漫" },
            { value: "hanman", label: "韩漫" },
            { value: "another", label: "其他" },
          ],
        },
      ];
    }
    return [
      {
        ...JM_SORT_FILTER,
        default: target && target.kind === "ranking" ? jmSort({ sort: target.sort }) : "mr",
      },
    ];
  },
  async search({ query, page, filters = {} }, diagnostic) {
    jmPage(page);
    if (typeof query !== "string") throw jmError("invalidData", "无效关键词");
    const host = await jmImageHost(false, diagnostic);
    const data = jmObject(
      await jmApi(
        "/search?search_query=" +
          encodeURIComponent(query.trim()).replace(/%20/g, "+") +
          "&o=" +
          jmSort(filters) +
          (page > 1 ? "&page=" + page : ""),
        undefined, diagnostic,
      ),
    );
    return {
      items: jmArray(data.content).map((e) => jmComic(e, host, "search")),
      totalPages: jmTotal(data.total, 80),
    };
  },
  async getList({ target, page, filters = {} }, diagnostic) {
    jmPage(page);
    jmObject(target);
    if (target.kind === "search") return this.search({ query: target.query, page, filters }, diagnostic);
    const host = await jmImageHost(false, diagnostic);
    if (target.kind === "promote") {
      const data = jmObject(
        await jmApi("/promote_list?id=" + jmId(target.id) + "&page=" + (page - 1), undefined, diagnostic),
      );
      return {
        items: jmArray(data.list).map((e) => jmComic(e, host)),
        totalPages: jmTotal(data.total, 27),
      };
    }
    if (target.kind === "weekly") {
      if (!filters.period || !["manga", "hanman", "another"].includes(filters.type))
        throw jmError("invalidData", "请选择每周必看的期数和类型");
      if (page > 1) return { items: [], singlePage: true };
      const data = jmObject(
        await jmApi(
          "/week/filter?id=" +
            encodeURIComponent(filters.period) +
            "&type=" +
            encodeURIComponent(filters.type) +
            "&page=0",
          undefined, diagnostic,
        ),
      );
      return { items: jmArray(data.list).map((e) => jmComic(e, host)), singlePage: true };
    }
    if (!["home", "category", "ranking"].includes(target.kind))
      throw jmError("unsupported", "未知的 JM 栏目");
    const category = target.kind === "category" ? String(target.id) : "0";
    const data = jmObject(
      await jmApi(
        "/categories/filter?o=" +
          jmSort(filters, target.sort || "mr") +
          "&c=" +
          encodeURIComponent(category) +
          "&page=" +
          page,
        undefined, diagnostic,
      ),
    );
    return {
      items: jmArray(data.content).map((e) => jmComic(e, host)),
      totalPages: jmTotal(data.total, 80),
    };
  },
  async getComic({ comicId }, diagnostic) {
    const id = jmId(comicId);
    const [host, data] = await Promise.all([jmImageHost(false, diagnostic), jmAlbum(id, diagnostic)]);
    return {
      ...jmComic({...data, id}, host, "getComic"),
      likesCount: jmCount(data.likes),
      isLiked: jmFlag(data.liked) ?? false,
      canUnlike: false,
      chapters: jmChapters(data, id),
    };
  },
  async setLike({ comicId, isLiked }, diagnostic) {
    await jmRequireLogin();
    const id = jmId(comicId);
    if (typeof isLiked !== "boolean") throw jmError("invalidData", "无效的点赞状态");
    if (!isLiked) throw jmError("unsupported", "JM 不支持取消点赞");
    // /like is one-way; submit once, never replay even after an auth error.
    const result = jmObject(await jmRaw("/like", "id=" + id, undefined, undefined, undefined, diagnostic));
    if (Number(result.code) !== 200 || result.status === "error")
      throw jmError("requestFailed", String(result.msg || "JM 点赞操作失败"));
    const data = jmObject(await jmRead("/album?id=" + id, diagnostic));
    return {isLiked: jmFlag(data.liked) ?? isLiked, likesCount: jmCount(data.likes)};
  },
  async getRecommendations({ comicId }, diagnostic) {
    const id = jmId(comicId);
    const [host, data] = await Promise.all([jmImageHost(false, diagnostic), jmAlbum(id, diagnostic)]);
    return { items: jmArray(data.related_list || []).map(item => jmComic(item, host, "getRecommendations")) };
  },
  async getChapter({ comicId, chapterId }, diagnostic) {
    jmId(comicId);
    const id = jmId(chapterId);
    const data = jmObject(await jmApi("/chapter?id=" + id, undefined, diagnostic));
    const images = jmArray(data.images);
    if (!images.length) throw jmError("notFound", "章节没有图片");
    return {
      title: String(data.name || "章节 " + id),
      pages: images.map((name, index) => {
        if (typeof name !== "string" || !/^[a-zA-Z0-9_.-]+$/.test(name))
          throw jmError("invalidData", "无效的图片文件名");
        return { id: String(index) + ":" + name, filename: name };
      }),
    };
  },
  async resolveImage({ comicId, chapterId, page }, diagnostic) {
    jmId(comicId);
    const id = jmId(chapterId);
    if (!page || typeof page.filename !== "string" || !/^[a-zA-Z0-9_.-]+$/.test(page.filename))
      throw jmError("invalidData", "无效页面");
    const host = await jmImageHost(true, diagnostic);
    const result = {
      url: host + "/media/photos/" + id + "/" + encodeURIComponent(page.filename),
      headers: jmHeaders(true),
    };
    const episode = Number(id);
    if (episode < 220980 || /\.gif$/i.test(page.filename)) return result;
    const name = page.filename.replace(/\.[^.]+$/, "");
    let strips = 10;
    if (episode >= 268850) {
      const hash = await jmMd5(id + name);
      strips = (hash.charCodeAt(hash.length - 1) % (episode > 421926 ? 8 : 10)) * 2 + 2;
    }
    result.transform = { strips };
    return result;
  },
  async resolveCover({ url }, diagnostic) {
    const match = /^https:\/\/[^/]+(\/media\/(?:albums|users)\/[a-zA-Z0-9_.-]+)$/.exec(url);
    const resolved = match ? (await jmImageHost(true, diagnostic)) + match[1] : url;
    return { url: resolved, headers: jmHeaders(true) };
  },
  async transformImage({ bytes, context }) {
    const strips = context && context.strips;
    if (!Number.isInteger(strips) || strips < 2 || strips > 20)
      throw jmError("invalidData", "无效的图片重排参数");
    const { width, height } = jmImageDimensions(bytes) || (await oho.image.info(bytes));
    if (height < strips) throw jmError("invalidData", "图片高度不足以重排");
    const block = Math.floor(height / strips);
    const remainder = height % strips;
    const pieces = [];
    let dy = 0;
    for (let i = strips - 1; i >= 0; i--) {
      const h = block + (i === strips - 1 ? remainder : 0);
      pieces.push({ sx: 0, sy: i * block, width, height: h, dx: 0, dy });
      dy += h;
    }
    // JPEG avoids PNG expansion for photographic pages. The JS bridge still
    // copies typed arrays; host size limits are not a device memory guarantee.
    return oho.image.compose({ bytes, width, height, pieces, format: "jpeg", quality: 95 });
  },
  async getComments({ comicId, page }, diagnostic) {
    jmPage(page);
    const host = await jmImageHost(false, diagnostic);
    const data = jmObject(await jmApi("/forum?mode=manhua&aid=" + jmId(comicId) + "&page=" + page, undefined, diagnostic));
    const items = [];
    const rows = jmArray(data.list);
    for (let i = 0; i < rows.length; i++) {
      const row = jmObject(rows[i]);
      const nodes = await oho.html.select(String(row.content || ""), "body");
      const content = nodes.length
        ? nodes[0].text
        : String(row.content || "").replace(/<[^>]*>/g, "");
      const comment = {
        id: String(row.CID || row.id || page + ":" + i),
        author: String(row.username || "匿名"),
        content: content || "（空评论）",
      };
      if (typeof row.photo === "string" && /^[a-zA-Z0-9_.-]+$/.test(row.photo))
        comment.avatarUrl = host + "/media/users/" + encodeURIComponent(row.photo);
      const timestamp = Number(row.addtime);
      if (Number.isFinite(timestamp) && timestamp > 0)
        comment.createdAt = new Date(timestamp * 1000).toISOString();
      else if (typeof row.addtime === "string" && row.addtime.trim())
        comment.timeText = row.addtime;
      items.push(comment);
    }
    return { items, totalPages: jmTotal(data.total, 6) };
  },
  async getFavoriteFolders(_, diagnostic) {
    await jmRequireLogin();
    const data = jmObject(await jmApi("/favorite", undefined, diagnostic));
    // Zero lists all favorites; choosing it for a new favorite keeps default placement.
    return [
      { id: "0", name: "全部", capabilities: ["add", "remove"] },
      ...jmArray(data.folder_list)
        .filter((e) => String(e.FID) !== "0")
        .map((e) => ({
          id: String(e.FID),
          name: String(e.name),
          capabilities: ["delete", "add", "remove"],
        })),
    ];
  },
  async getFavoriteComics({ folderId, page }, diagnostic) {
    await jmRequireLogin();
    jmPage(page);
    if (typeof folderId !== "string" || !/^\d+$/.test(folderId))
      throw jmError("invalidData", "无效收藏夹");
    const host = await jmImageHost(false, diagnostic);
    const order = (await oho.settings.get("favoriteOrder")) || "mr";
    if (order !== "mr" && order !== "mp") throw jmError("invalidData", "无效收藏夹排序");
    const data = jmObject(
      await jmApi(
        "/favorite?folder_id=" + encodeURIComponent(folderId) + "&page=" + page + "&o=" + order,
        undefined, diagnostic,
      ),
    );
    return {
      items: jmArray(data.list).map((e) => jmComic(e, host, "getFavoriteComics")),
      totalPages: jmTotal(data.total, 20),
    };
  },
  async createFavoriteFolder({ name }, diagnostic) {
    await jmRequireLogin();
    if (typeof name !== "string" || !name.trim()) throw jmError("invalidData", "请输入收藏夹名称");
    const before = jmObject(await jmRaw("/favorite", undefined, undefined, undefined, undefined, diagnostic));
    const known = new Set(jmArray(before.folder_list).map((e) => String(e.FID)));
    const result = jmWriteResult(
      await jmRaw("/favorite_folder", "type=add&folder_name=" + encodeURIComponent(name.trim()), undefined, undefined, undefined, diagnostic),
    );
    if (result.FID || result.folder_id) return { id: String(result.FID || result.folder_id) };
    const after = jmObject(await jmRaw("/favorite", undefined, undefined, undefined, undefined, diagnostic));
    const added = jmArray(after.folder_list).filter(
      (e) => !known.has(String(e.FID)) && e.name === name.trim(),
    );
    if (added.length !== 1)
      throw jmError("outcomeUnknown", "收藏夹可能已创建，请刷新后核对，不要重复创建");
    return { id: String(added[0].FID) };
  },
  async deleteFavoriteFolder({ folderId }, diagnostic) {
    await jmRequireLogin();
    if (typeof folderId !== "string" || !/^\d+$/.test(folderId) || folderId === "0")
      throw jmError("invalidData", "不可删除此收藏视图");
    jmConfirmWrite(
      await jmRaw("/favorite_folder", "type=del&folder_id=" + encodeURIComponent(folderId), undefined, undefined, undefined, diagnostic),
    );
    return null;
  },
  async getFavoriteStates({ comicIds }, diagnostic) {
    if (
      !Array.isArray(comicIds) ||
      comicIds.length > 200 ||
      new Set(comicIds).size !== comicIds.length
    )
      throw jmError("invalidData", "无效收藏状态请求");
    const ids = comicIds.map(jmId);
    const result = new Array(ids.length);
    let next = 0;
    let failure = null;
    // Bound concurrency without enumerating any favorite pages; drain in-flight
    // reads before returning a failure so work cannot outlive the hook.
    async function worker() {
      while (!failure && next < ids.length) {
        const index = next++;
        try {
          result[index] = await jmState(ids[index], diagnostic);
        } catch (error) {
          failure = error;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
    if (failure) throw failure;
    return result;
  },
  async setFavorite({ comicId, folderId }, diagnostic) {
    return jmSetFavorite(comicId, folderId, diagnostic);
  },
});
