/* @oho-source
{
  "id": "example.demo",
  "name": "Demo source",
  "version": "0.1.0",
  "apiVersion": 1,
  "author": "Your name",
  "description": "API example; example.org is not a comic website."
}
*/
/// <reference path="./oho.js" />

// Copy into sources/ and change the reference above to ../oho.js.
// Edit the manifest and replace demo data with website requests.
// oho.js supplies editor types only. Do not load it at runtime; bundle real dependencies here.
// Optional hooks/settings may be removed. No host I/O outside hooks.

/** @type {Setting[]} */
const settings = [
  { key: "cdn", type: "dropdown", label: "Image CDN", default: "https://example.org",
    options: [{ value: "https://example.org", label: "Default" }] },
  { key: "highQuality", type: "switch", label: "High quality", default: true },
  { key: "server", type: "textfield", label: "Server", default: "https://example.org",
    address: { allowPath: true } }, // Host normalizes HTTP(S) addresses; no network validation.
  { key: "token", type: "textfield", label: "Access token", secret: true },
  { key: "test", type: "button", label: "Test connection", icon: "check", actionLabel: "Test" },
  { key: "username", type: "textfield", label: "Username" },
  { key: "password", type: "textfield", label: "Password", secret: true },
  { key: "webLogin", type: "button", label: "Browser login", icon: "login" },
  { key: "login", type: "button", label: "Login", role: "login", loggedIn: false,
    form: ["username", "password", "webLogin"], registerUrl: "https://example.org/register" },
  { key: "logout", type: "button", label: "Logout", role: "logout" },
];

/** @type {Filter[]} */
const filters = [
  { key: "sort", type: "dropdown", label: "Sort", default: "latest",
    options: [{ value: "latest", label: "Latest" }, { value: "popular", label: "Popular" }] },
  { key: "language", type: "multiselect", label: "Languages", default: [],
    options: [{ value: "en", label: "English" }, { value: "ja", label: "Japanese" }] },
]; // filters.sort is a string; filters.language is string[], never encoded JSON.

/** @type {Display} */
const display = {
  fields: {
    author: {label: "Authors", type: "text", action: "list", role: "author"},
    genre: {label: "Genres", type: "text", action: "search"},
    language: {label: "Language", type: "text", action: "search"},
    team: {label: "Translation team", type: "text", action: "search"},
    pages: {label: "Pages", type: "text", action: "none"},
    likes: {label: "Likes", type: "text", action: "none"},
    updated: {label: "Updated", type: "text", action: "none"},
    rating: {label: "Rating", type: "rating", action: "none"},
  },
  // Placement is independent from availability and action. Author is a subtitle,
  // not a list pill; team is detail-only; absent stats disappear without gaps.
  list: {subtitle: ["author"], tags: ["genre"], stats: ["pages", "likes", "updated"], badge: ["language"], rating: ["rating"]},
  detail: ["author", "team", "genre", "language", "pages", "likes", "updated", "rating"],
  capabilities: {
    getComic: ["author", "team", "genre", "language", "pages", "likes", "updated", "rating"],
    getRecommendations: ["author", "genre", "language", "likes"],
    // These endpoints do not provide pages. Never clear saved pages or fetch
    // details to fill the list; every list response still declares pages unavailable.
    search: ["author", "genre", "language", "likes"],
    getList: ["author", "genre", "language", "likes"],
    getHome: ["author", "genre", "language", "likes"],
    getFavoriteComics: ["author", "genre", "language", "likes"],
  },
};

// Demo fixtures only, NOT evidence of any real website's endpoint capabilities.
// Replace these with fresh endpoint data. Normalize each endpoint into this shape
// without inventing values for properties it did not return.
const demoListData = {
  authors: ["Example author"], genres: ["Adventure"], language: "english", likes: 0,
};
const demoDetailData = {
  ...demoListData, team: [], pages: 42, updatedAt: "2026-01-01T12:34:00Z",
  rating: {value: 4.5, max: 5, count: 0},
};

const unavailable = (reason = "absentInResponse") => ({state: "unavailable", reason});
const value = items => ({state: "value", items});
function textItems(raw, format) {
  if (raw == null) return unavailable(); // Missing/null is unknown, not a clear.
  if (!Array.isArray(raw) || raw.some(text => typeof text !== "string" || !text.trim()))
    throw new oho.Error("invalidData", "Expected nonblank text items");
  // This demo endpoint's complete [] explicitly means no values. Do not copy
  // this clear rule to an endpoint whose empty array means omitted/partial data.
  return raw.length ? value(raw.map(text => format(text.trim()))) : {state: "empty"};
}
function countItem(raw, suffix) {
  if (raw == null) return unavailable();
  if (!Number.isSafeInteger(raw) || raw < 0)
    throw new oho.Error("invalidData", "Expected a nonnegative integer");
  return value([{text: String(raw) + suffix}]); // 0 is valid; never use `if (raw)`.
}
function dateItem(raw) {
  if (raw == null) return unavailable();
  if (typeof raw !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/.test(raw))
    throw new oho.Error("invalidData", "Expected a date with a known timezone");
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) throw new oho.Error("invalidData", "Invalid date");
  return value([{text: date.toISOString().slice(0, 10)}]); // Source chooses UTC/date-only format.
}

// All hooks share formatters and the display declaration, not separate layout rules.
function demoComic(hook, data = hook === "getComic" ? demoDetailData : demoListData) {
  const formatters = {
    author: () => textItems(data.authors, text => ({text, target: {kind: "author", name: text}})),
    genre: () => textItems(data.genres, text => ({text, query: "genre:" + text.toLowerCase()})),
    team: () => textItems(data.team, text => ({text, query: "team:" + text})),
    language: () => textItems(data.language == null ? null : [data.language], name => ({
      text: name === "english" ? "English" : name, query: "language:" + name,
      translation: {namespace: "language", name}, // Original identity, not translated text.
    })),
    pages: () => countItem(data.pages, " P"),
    likes: () => countItem(data.likes, " likes"),
    updated: () => dateItem(data.updatedAt),
    rating: () => data.rating == null ? unavailable() : value([data.rating]),
  };
  const fields = {};
  for (const id of Object.keys(display.fields)) {
    fields[id] = display.capabilities[hook].includes(id)
      ? formatters[id]() : unavailable("notProvidedByEndpoint");
  }
  // Lists produce "0 likes", not "42 P · 0 likes" just because detail was viewed.
  // Detail team is empty (known []); list team/pages are unavailable (unsupported).
  return {id: "demo", title: "Demo comic", coverUrl: "https://example.org/cover.jpg", fields};
}
// Source-private LIST cache: return {...snapshot, observed:false}; this must not
// update shared content. getComic must always make a fresh request and propagate
// failures. App handles saved content; never access its database from this script.

function requireComic(id) {
  if (id !== "demo") throw new oho.Error("notFound", "Comic not found");
}

function readingPages() {
  return [{ id: "page-1", path: "/demo/1.jpg" }, { id: "page-2", path: "/demo/2.jpg" }];
}

defineSource({
  display,
  readingMode: "chapters", // Use gallery to read without chapters; keep getGallery instead.
  tagSystem: "ehtag", // Host-managed translation/suggestions; supply only compatible original identities.
  filterScope: "page", // 'source' shares matching filter keys across search/category/explore.
  settings,
  searchFilters: filters,
  listFilters: filters,
  explore: [{ id: "latest", title: "Latest", target: { kind: "latest" }, filters }],

  // Default lists use direct one-based pages. Cursor alternative, per method:
  // pagination: {search:'cursor', getList:'cursor', getFavoriteComics:'cursor'},
  // Receive {cursor:null|string}, return {items, nextCursor:null|string, prevCursor?}.
  // No page argument, fake totals or walking cursors to simulate jumps.
  // Optional positioning result (cursor mode only):
  // {items:[], nextCursor:null, position:'anchor', seek:{
  //   directions:[{id:'older',label:'Older'}], types:[
  //     {kind:'timeOffset',units:['day','week','month','year'],directions:['older']},
  //     {kind:'date',directions:['older']},
  //     {kind:'identifier',label:'ID',format:'digits',directions:['older']}]}}
  // A seek call replaces page/cursor with {seek:{anchor,kind,value,direction,unit?}}.
  // Validate anchors/cursors against the full list/account/domain context.

  async getComic({ comicId }, context) {
    requireComic(comicId);
    // Pass context through your helpers: await requestComic(comicId, context).
    // Their HTTP calls use oho.http.request(options, context), including retries.
    // Fetch detail and ALL directory pages here, concurrently when independent.
    // Chapters are complete, ascending, with finite order and stable unique IDs.
    // Gallery-mode details omit chapters; never load body images for this hook.
    return { ...demoComic("getComic"), description: "Replace demo data with website parsing.", status: "ongoing",
      chapters: [{ id: "main", title: "Chapter 1", order: 1,
        group: { id: "main", title: "Main story" } }] };
  },

  // Optional: the App loads this independently alongside details. Throw on failure;
  // the section shows its own error/retry without blocking reading. [] means no recommendations.
  async getRecommendations({ comicId }, context) {
    requireComic(comicId);
    return { items: [] };
  },

  async getChapter({ comicId, chapterId }) {
    requireComic(comicId);
    if (chapterId !== "main") throw new oho.Error("notFound", "Chapter not found");
    return { title: "Chapter 1", pages: readingPages() };
  },

  // Gallery alternative. IDs alone must rebuild every descriptor after restart.
  async getGallery({ comicId }) {
    requireComic(comicId);
    return { title: "Gallery", pages: readingPages() };
  },

  // Resolve near preload time, not while building the directory. Gallery has no chapterId.
  async resolveImage({ comicId, chapterId, pageIndex, page }) {
    const cdn = await oho.settings.get("cdn");
    return { url: `${cdn}${page.path}`, headers: { Referer: "https://example.org/" } };
    // Add transform:{...} for byte processing; retryContext:{...} for recovery.
  },

  async onImageError({ comicId, chapterId, pageIndex, page, request, error, attempt }) {
    return null; // Or a fresh ImageRequest. Transport failures only, at most 3 alternates.
  },

  async transformImage({ bytes, context }) {
    return bytes; // FINAL encoded bytes; invoked only when ImageRequest.transform is present.
    // Static JPEG/PNG/WebP example (skip GIF/animation in resolveImage):
    // const {width,height} = await oho.image.info(bytes);
    // return oho.image.compose({bytes,width,height,format:'png',
    //   pieces:[{sx:0,sy:0,width,height,dx:0,dy:0}]});
  },

  async resolveCover({ url }) {
    return { url, headers: { Referer: "https://example.org/" } };
  },

  async getThumbnails({ comicId, cursor }) {
    requireComic(comicId);
    return { items: [{ id: "thumb-1", chapterId: "main", pageIndex: 0,
      image: { url: "https://example.org/sprite.jpg", crop: { x: 0, y: 0, width: 100, height: 150 } } }], nextCursor: null };
    // Omit chapterId in gallery mode; omit crop for standalone thumbnails. Never use body images.
  },

  async search({ query, filters, ...navigation }) {
    const input = query.toLowerCase();
    const matches = "Demo comic".toLowerCase().includes(input) ||
      ["genre:adventure", "language:english"].includes(input);
    return { items: navigation.page === 1 && matches ? [demoComic("search")] : [], totalPages: 1 };
  },

  async getList({ target, filters, ...navigation }) {
    // The App passes author.target unchanged; only this source interprets it.
    if (!["latest", "author"].includes(target.kind)) throw new oho.Error("unsupported", "Unknown list");
    const matches = target.kind === "latest" || target.name === "Example author";
    return { items: navigation.page === 1 && matches ? [demoComic("getList")] : [], singlePage: true };
    // singlePage is getList-only: declare only when the target is structurally unpaginated.
  },

  async getCategories() {
    return [{ title: "Browse", items: [{ title: "Latest", target: { kind: "latest" } }] }];
  },

  async getHome({ target }) {
    return { sections: [{ id: "featured", title: "Featured", comics: [demoComic("getHome")], more: { kind: "latest" } }] };
  },

  async getListFilters({ target }) {
    return filters; // Replaces static filters for this target; [] means none.
  },

  async resolveInput({ input }) {
    return input.trim() === "demo" ? { comicId: "demo" } : null; // Suggestion only, no detail request.
  },

  async formatTagQuery({ namespace, name }) {
    return `${namespace}:${name.includes(" ") ? `"${name}"` : name}`; // Adapt to website syntax.
  },

  // Optional source-account likes: omit setLike when the website has no API.
  // getComic returns {likesCount: 0, isLiked: false, canUnlike: true} from fresh
  // detail data, separately from display fields. Missing state defaults false.
  // async setLike({comicId, isLiked}) {
  //   // Check login, submit once, validate business success. Never retry a toggle.
  //   // Return the resulting state and fresh count when available.
  //   return {isLiked, likesCount: 1};
  // },

  async getComments({ comicId, page }) {
    requireComic(comicId);
    return { items: page === 1 ? [{ id: "c1", author: "Reader", content: "Plain text",
      timeText: "Yesterday", replyCount: 1 }] : [], totalPages: 1 };
  },

  async getCommentReplies({ comicId, commentId, page }) {
    return { items: page === 1 ? [{ id: "r1", author: "Another reader", content: "Reply" }] : [], totalPages: 1 };
  }, // Comments/replies are read-only; use createdAt only with a known timezone.

  async getSettings() {
    const loggedIn = (await oho.storage.get("loggedIn")) === true;
    return [...settings.map(item => item.type === "button" && item.role === "login" ? { ...item, loggedIn } : item),
      { key: "status", type: "text", label: "Account", value: loggedIn ? "Signed in" : "Guest" }];
  },

  async onAction({ key, values }) {
    if (key === "test") return { message: "Demo source loaded" };
    if (key === "logout") {
      await oho.cookies.clear();
      await oho.secrets.remove("accessToken");
      await oho.storage.remove("loggedIn");
      return { message: "Signed out" };
    }
    // Login form inputs are values.username/password, NOT oho.settings values.
    // Implement and verify website authentication before persisting a session.
    // Browser alternative:
    // const auth = await oho.webview.open({url:'https://example.org/login',
    //   completionScript:`const token = localStorage.getItem('token'); return token ? {token} : null;`});
    // Validate auth.result, then save only necessary credentials/cookies from trusted URLs.
    // await oho.secrets.set('accessToken', auth.result.token);
    // await oho.cookies.set(url, auth.cookies.filter(c => c.url === url));
    // await oho.storage.set('loggedIn', true);
    throw new oho.Error("unsupported", "Replace the demo login action with website authentication");
  },

  async onSettingChanged({ key, value }) {
    // Already saved; throwing does not roll back. Clear credentials here if a domain change requires it.
    return null;
  },

  favorites: { folders: false, state: "none" }, // Omit favorites and its hooks if unsupported.
  async getFavoriteFolders() {
    return [{ id: "demo", name: "Demo favorites", count: 1, capabilities: [] }];
  }, // folders:false requires exactly one stable container, even when empty.

  async getFavoriteComics({ folderId, ...navigation }) {
    if (folderId !== "demo") throw new oho.Error("notFound", "Folder not found");
    return { items: navigation.page === 1 ? [demoComic("getFavoriteComics")] : [], totalPages: 1 };
  }, // Preserve server order; page-mode favorites require totalPages >= 1.

  async getFavoriteStates({ comicIds }) {
    return comicIds.map(comicId => ({ comicId, isFavorited: null, folderIds: null }));
  }, // Unknown is not false; unknown folderIds is not [].

  // Multiple-folder writes: declare only actual capabilities and implement corresponding hooks.
  // favorites: {folders:true, create:true},
  // async createFavoriteFolder({name}) { return {id:'server-id'}; },
  // async renameFavoriteFolder({folderId,name}) { return null; },
  // async deleteFavoriteFolder({folderId}) { return null; },
  // async addFavorite({folderId,comicIds}) { return null; },
  // async removeFavorite({folderId,comicIds}) { return null; },
  // Additions may create duplicate records: never automatically retry a write.
  // For record-based favorites, return favoriteId on each getFavoriteComics item.
  // Distinct records may share a comic id; the App preserves each record in server order.
  // async removeFavoriteRecords({folderId,favoriteIds}) { return null; },
  // Delete exactly those record IDs, never scan pages to guess a record from a comic ID.

  // Single-membership alternative: favorites:{folders:true,membership:'single'}.
  // Requires getFavoriteStates and setFavorite, with declared add/remove capabilities.
  // async setFavorite({comicId,folderId}) { return null; }, // string moves/adds, null removes.
  // state:'membership' edits known assignments. Use state:'presence' when only isFavorited
  // can be read: unfavorited comics choose an add target, favorited comics can only cancel.
  // state:'none' exposes explicit add targets without pretending membership is known.
  // Use the state read when opening the editor; an extra pre-write read is not required.
  // Failures show a page error. User refresh reloads state, never replays a write.
  // Batch selection supports local favorites only.
});

// Inside hooks: HTTP errors are responses, not exceptions; inspect business errors too.
// Hooks receive (args, context); pass it locally across awaits, never through a global current-context variable.
// For shared work, retain its owner's context beside the cached promise and tell the host when reusing it:
// await oho.log('Reusing gallery data', context, {related: cached.context, cacheHit: true});
// const response = await oho.http.request({url:'https://example.org/api',responseType:'json',timeoutMs:8000}, context);
// if (response.status === 401) throw new oho.Error('loginRequired','Please log in');
// const nodes = await oho.html.select(html, '.comic a'); // [{text,html,attributes}]
// const bytes = await oho.crypto.encode('abc'); // utf8; also hex/base64 input text
// const digest = await oho.crypto.md5(bytes); // sha256(bytes) is also available
// const signature = await oho.crypto.hmacSha256({bytes,key:rawKey});
// const hex = await oho.crypto.decode(signature,'hex');
// const plain = await oho.crypto.aesEcbDecrypt({bytes:cipher,key:rawKey,padding:'pkcs7'});
// await oho.log('Useful source diagnostic message', context);
