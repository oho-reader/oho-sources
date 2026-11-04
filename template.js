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

/** @type {Comic} */
const comic = {
  id: "demo", title: "Demo comic", subtitle: "Original title",
  listSubtitleTagGroups: ["Authors"],
  footer: "174 likes", badge: { text: "English", tagGroup: "Language" },
  rating: { value: 4.5, max: 5 }, coverUrl: "https://example.org/cover.jpg",
  tags: [
    { kind: "author", group: "Authors", name: "Example author", searchQuery: "artist:example" },
    { kind: "genre", group: "Genres", name: "Adventure", listTarget: { kind: "tag", id: "adventure" } },
    { kind: "language", group: "Language", name: "english",
      translation: { namespace: "language", name: "english" }, searchQuery: "language:english" },
    { kind: "metadata", group: "Updated", name: "2026-01-01" }, // Detail-only, no navigation.
  ],
}; // List snapshots are independent. Details: omit to preserve, null to clear.

function requireComic(id) {
  if (id !== "demo") throw new oho.Error("notFound", "Comic not found");
}

function readingPages() {
  return [{ id: "page-1", path: "/demo/1.jpg" }, { id: "page-2", path: "/demo/2.jpg" }];
}

defineSource({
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

  async getComic({ comicId }) {
    requireComic(comicId);
    return { ...comic, description: "Replace demo data with website parsing.", status: "ongoing", related: [] };
  },

  // Chapters: ascending finite order across batches, stable unique IDs; empty batch ends pagination.
  async getChapters({ comicId, cursor }) {
    requireComic(comicId);
    return { items: [{ id: "main", title: "Chapter 1", order: 1,
      group: { id: "main", title: "Main story" } }], nextCursor: null };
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
    return { items: navigation.page === 1 && comic.title.toLowerCase().includes(query.toLowerCase()) ? [comic] : [], totalPages: 1 };
  },

  async getList({ target, filters, ...navigation }) {
    return { items: navigation.page === 1 ? [comic] : [], singlePage: true };
    // singlePage is getList-only: declare only when the target is structurally unpaginated.
  },

  async getCategories() {
    return [{ title: "Browse", items: [{ title: "Latest", target: { kind: "latest" } }] }];
  },

  async getHome({ target }) {
    return { sections: [{ id: "featured", title: "Featured", comics: [comic], more: { kind: "latest" } }] };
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

  favorites: { folders: false }, // Omit favorites and its hooks if unsupported.
  async getFavoriteFolders() {
    return [{ id: "demo", name: "Demo favorites", count: 1, capabilities: [] }];
  }, // folders:false requires exactly one stable container, even when empty.

  async getFavoriteComics({ folderId, ...navigation }) {
    if (folderId !== "demo") throw new oho.Error("notFound", "Folder not found");
    return { items: navigation.page === 1 ? [comic] : [], totalPages: 1 };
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
  // add/remove must be idempotent; batch operations may partially succeed.

  // Single-membership alternative: favorites:{folders:true,membership:'single'}.
  // Requires getFavoriteStates and setFavorite, with declared add/remove capabilities.
  // async setFavorite({comicId,folderId}) { return null; }, // string moves/adds, null removes.
  // Re-read BEFORE writing; unknown => stateUnknown. Never blindly replay toggle/move.
  // Confirm actual server state; uncertain outcome => outcomeUnknown, not success or auto-retry.
});

// Inside hooks: HTTP errors are responses, not exceptions; inspect business errors too.
// const response = await oho.http.request({url:'https://example.org/api',responseType:'json',timeoutMs:8000});
// if (response.status === 401) throw new oho.Error('loginRequired','Please log in');
// const nodes = await oho.html.select(html, '.comic a'); // [{text,html,attributes}]
// const bytes = await oho.crypto.encode('abc'); // utf8; also hex/base64 input text
// const digest = await oho.crypto.md5(bytes); // sha256(bytes) is also available
// const signature = await oho.crypto.hmacSha256({bytes,key:rawKey});
// const hex = await oho.crypto.decode(signature,'hex');
// const plain = await oho.crypto.aesEcbDecrypt({bytes:cipher,key:rawKey,padding:'pkcs7'});
// await oho.log('Diagnostic message'); // Never log passwords, keys, tokens or cookies.
