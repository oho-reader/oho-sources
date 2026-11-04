/* @oho-source
{
  "id": "example.demo",
  "name": "Demo source",
  "version": "0.1.0",
  "apiVersion": 1,
  "author": "Your name",
  "description": "Runnable API v1 example; example.org is not a comic website."
}
*/

// Bundle dependencies into this file. No require(), filesystem, DOM or Node.js.
// Module scope: declarations only; await oho.* inside hooks, not here.
const settings = [
  {
    key: "cdn", type: "dropdown", label: "Image CDN",
    default: "https://example.org",
    options: [
      { value: "https://example.org", label: "Default" },
      { value: "https://cdn.example.org", label: "Alternative" },
    ],
  },
  { key: "highQuality", type: "switch", label: "High quality", default: true },
  { key: "token", type: "textfield", label: "Access token", secret: true },
  // A server-address textfield can declare address:{allowPath:false} (or true
  // for deployment paths). The host accepts bare hosts or HTTP(S) URLs, adds
  // HTTPS when omitted, normalizes before saving and settings.get, and rejects
  // credentials/query/fragment/invalid paths in the editor without network I/O.
  // Empty default means unconfigured; explicitly saving an empty address fails.
  // Keep site-specific constraints in the source, not generic URL parsing.
  { key: "test", type: "button", label: "Test plugin", icon: "check" },
  // Account login alternative: declare credential fields as usual, then add
  // {key:'login',type:'button',label:'Login',role:'login',loggedIn:false,
  //  form:['username','password']} and a role:'logout' button.
  // Optional login registerUrl:'https://example.org/register' adds only a
  // '创建账号' entry reusing the source's temporary WebView, never submitting
  // login inputs or importing registration cookies. Closing returns to login.
  // HTTP(S) only, no embedded credentials; this is not a regular setting.
  // getSettings() must return the source's current loggedIn state. The host
  // hides form items from the source list and renders them on the login page.
  // form can also reference alternate login buttons (for example WebView login).
  // All form fields start empty and are NOT saved as settings. onAction receives
  // {key,values}, for example values.password; never read form inputs via settings.
  // Only login OR logout is shown. Persist verified sessions, clear them on logout.
  // A regular button can use actionLabel:'Refresh' for a short pill button;
  // otherwise it is a tappable row with an icon, never an extra 'Execute' label.
];

const comic = {
  id: "demo", // Stable source-local ID, never a list index.
  title: "Demo comic",
  subtitle: "Original demo title", // Optional; may contain author text; no automatic author fallback.
  // Optional listSubtitleTagGroups:['作者','团队']: lists use these groups in order,
  // joining translated labels with '、' within groups and ' / ' between nonempty groups.
  // Matching groups are hidden from list tags; no matches hides the list subtitle.
  // Groups must be nonempty, unique strings; [] hides the subtitle, null restores default.
  // Details retain all tags and show subtitle in full with text selection.
  footer: "174 likes", // Optional plain text for source lists; library pages replace it.
  // Optional corner label: badge:{text:'English',tagGroup:'language'}.
  // tagGroup hides matching tags ONLY while this badge is shown in a list.
  // Omit/null hides the source-list badge; library pages show the source name.
  // List responses own their snapshots. Details may inherit list fields, never update lists.
  // Within details, null clears optional fields and omission preserves previous detail/list input.
  rating: { value: 4.5, max: 5 }, // Enables five stars in source lists: value/max*5, including partial stars.
  // Omit/null rating to hide stars. List rows don't show numbers or rating counts.
  coverUrl: "https://example.org/cover.jpg", // null clears the saved URL.
  tags: [
    // group is a source-defined display label, independent of semantic kind.
    // Omit group for ungrouped tags. Group/tag order is preserved by the host.
    // searchQuery opens editable search results; requires search().
    // Alternatively listTarget:{kind:'category',id:'...'} opens getList in this source.
    // searchQuery/listTarget are mutually exclusive. Metadata permits neither.
    { kind: "author", group: "作者", name: "Example author", searchQuery: "Example author" },
    { kind: "genre", group: "题材", name: "Adventure", searchQuery: "Adventure" },
    { kind: "metadata", group: "文件类型", name: "zip" }, // Detail-only, no navigation; long-press copies.
  ],
};

function requireComic(id) {
  if (id !== "demo") throw new oho.Error("notFound", "Comic not found");
}

defineSource({
  settings,
  // Optional filterScope:'source': search/category/explore share filter choices
  // by source. Matching keys must use the same value semantics. Default 'page'
  // retains page/target isolation. Host validates each page's current groups,
  // persists shared choices and resets affected lists; favorites are unchanged.
  // Default readingMode:'chapters'. This runnable example uses chapter/page mode.
  // Gallery alternative (replace chapter hooks, do not fabricate a chapter):
  // readingMode:'gallery',
  // async getGallery({comicId}) { return {title:'Gallery',pages:[{id:'1'}]}; },
  // resolveImage({comicId,pageIndex,page}) has NO chapterId in gallery mode.
  // IDs alone must reconstruct all pages after restart, without fetching every
  // image page just to build the directory. Comic may override readingMode only
  // when matching hooks exist; getChapters/getChapter must always be paired.
  // Optional cursor lists, independently declared per implemented method:
  // pagination:{search:'cursor',getList:'cursor',getFavoriteComics:'cursor'},
  // Hooks receive cursor:null|string, NOT page, return {items,nextCursor}.
  // Optional prevCursor:null|string enables server-side previous navigation.
  // No fake totalPages or absolute page jump; never walk cursors to simulate it.
  // Optional result {position,seek:{directions:[{id,label}],types:[...]}} declares
  // generic positioning per result. Example types (all declare directions IDs):
  // {kind:'timeOffset',units:['day','week','month','year'],directions:['older']},
  // {kind:'date',directions:['older']},
  // {kind:'identifier',label:'GID',format:'digits',directions:['older']}.
  // A positioning call replaces cursor with seek:{anchor:position,kind,value,
  // direction,unit?}; timeOffset uses a positive integer and unit, date uses
  // YYYY-MM-DD, identifier uses a nonempty string. No page/cursor alongside seek.
  // Return the same list shape, with an updated opaque position and capabilities.
  // Source owns all website syntax/anchor/direction mapping, never the host UI.
  // Positioning retains session caches; refresh fetches cursor:null (latest),
  // updating the head without deleting other cached positions. No jump history UI.
  // Bind position/cursor to query/filters/target/folder/domain/account; validate URL/path/params.
  // Never allow arbitrary URL/cross-domain credentials/write-endpoint cursors.
  // Optional network favorites. Omit favorites and both read hooks if unsupported.
  // Read one requested page in server order; never sort/filter pages locally.
  // A website-specific ordering preference can be a settings dropdown, read by
  // getFavoriteComics and sent to the server. The host passes no sort argument.
  // Never declare write capabilities the website cannot persist.
  // folders is required. false opens comics directly; return exactly one stable
  // container below, even when empty. It cannot declare rename/delete.
  // Use true for websites with folders, even if they currently have only one.
  favorites: { folders: false },
  async getFavoriteFolders() {
    return [{ id: "demo", name: "Demo favorites", count: 1, capabilities: [] }];
  },
  async getFavoriteComics({ folderId, page }) {
    if (folderId !== "demo") throw new oho.Error("notFound", "Folder not found");
    // totalPages is REQUIRED for favorites; addedAt is an optional real server date.
    return { items: page === 1 ? [comic] : [], totalPages: 1 };
  },
  // Optional writes: createFavoriteFolder({name}) => {id};
  // renameFavoriteFolder({folderId,name}), deleteFavoriteFolder({folderId}),
  // addFavorite/removeFavorite({folderId,comicIds}) => null.
  // Optional selection groups shown on the search entry page.
  // Multiselect alternative (also valid for listFilters/explore filters):
  // {key:'types',type:'multiselect',label:'Types',default:['a'],
  //  options:[{value:'a',label:'A'},{value:'b',label:'B'}]}
  // filters.types is string[], NEVER a JSON string. [] means none selected;
  // dropdown remains string, including valid '0', not an absent value.
  // Values are remembered per source and passed to search({filters}).
  searchFilters: [
    { key: "field", type: "dropdown", label: "Search options", default: "all",
      options: [{ value: "all", label: "All" }, { value: "title", label: "Title" }] },
  ],
  // Shared by category result lists and explore columns without own filters.
  // Choices are remembered separately from search and per explore column.
  listFilters: [
    { key: "sort", type: "dropdown", label: "Sort", default: "latest",
      options: [{ value: "latest", label: "Latest" }, { value: "popular", label: "Popular" }] },
  ],
  // Optional declarations; targets are passed unchanged to getList().
  explore: [
    {
      id: "latest", title: "Latest", target: { kind: "latest" },
      filters: [
        { key: "sort", type: "dropdown", label: "Sort", default: "latest",
          options: [{ value: "latest", label: "Latest" }, { value: "popular", label: "Popular" }] },
      ],
    },
  ],

  // Required. Summary fields + optional detail fields; omitted fields stay unchanged.
  async getComic({ comicId }) {
    requireComic(comicId);
    return { ...comic, description: "Replace the demo data with website parsing.", status: "ongoing",
      tags: [...comic.tags,
        {kind: "metadata", group: "更新", name: "2026-10-31"},
        {kind: "metadata", group: "浏览", name: "0"},
        {kind: "metadata", group: "点赞", name: "0"},
      ], // Metadata uses normal detail pills, but is always hidden from list tags.
      related: [],
    };
  },

  // Required in chapters mode. Called afresh; no persistent directory cache.
  // Return ascending finite `order`, across ALL pages; stable ties and unique IDs.
  // First item is the starting chapter. Empty pages must have nextCursor: null.
  async getChapters({ comicId, cursor = null }) {
    requireComic(comicId);
    return {
      items: [
        { id: "main", title: "Chapter 1", order: 1, group: { id: "main", title: "Main story" } },
      ],
      nextCursor: null, // Opaque string, or null when exhausted. Never an empty string.
      totalPages: 1, // Optional; pagination pages, NOT image pages.
    };
  },

  // Required in chapters mode. IDs alone must work after restart; array order.
  async getChapter({ comicId, chapterId }) {
    requireComic(comicId);
    if (chapterId !== "main") throw new oho.Error("notFound", "Chapter not found");
    return {
      title: "Chapter 1",
      pages: [
        { id: "page-1", path: "/demo/1.jpg" },
        { id: "page-2", path: "/demo/2.jpg" },
      ],
    };
  },

  // Required. Called near the reader preload window, again on retry if necessary.
  // `page` is the original page descriptor; return current URL, not downloaded bytes.
  async resolveImage({ comicId, chapterId, pageIndex, page }) {
    const cdn = await oho.settings.get("cdn");
    return { url: cdn + page.path, headers: { Referer: "https://example.org/" } };
  },

  // Optional. Omit search/getList/explore when the website has no such capability.
  // `page` is a positive one-based integer; requests may arrive in any order.
  async search({ query, page, filters = {} }) {
    const text = filters.field === "title" ? comic.title
      : `${comic.title} ${comic.id} ${comic.tags.map(tag => tag.name).join(" ")}`;
    return { items: page === 1 && text.toLowerCase().includes(query.toLowerCase()) ? [comic] : [], totalPages: 1 };
  },

  // Optional category directory. Can fetch website data here; requires getList.
  // Order is preserved. Targets must work without prior getCategories calls.
  async getCategories() {
    return [
      { title: "Browse", items: [
        { title: "Latest", target: { kind: "latest" } },
        { title: "Popular", target: { kind: "popular" } },
      ] },
      { title: "Genres", items: [
        { title: "Adventure", target: { kind: "tag", id: "adventure" } },
      ] },
    ];
  },

  // Optional dynamic home. The host passes the explore entry target unchanged.
  async getHome({ target }) {
    return { sections: [{ id: "featured", title: "Featured", comics: [comic],
      more: { kind: "latest" } }] };
  },

  // Optional; replaces static listFilters/explore filters for this target.
  // UI must validate saved choices against CURRENT options/defaults.
  async getListFilters({ target }) {
    return [{ key: "sort", type: "dropdown", label: "Sort", default: "latest",
      options: [{ value: "latest", label: "Latest" }, { value: "popular", label: "Popular" }] }];
  },

  // Input suggestions ask all enabled sources with this hook.
  // Match source-specific IDs/prefixes here; the host does not restrict syntax.
  // Return a source-local ID without fetching details; null means no shortcut.
  // Normal search submission never invokes this hook.
  async resolveInput({ input }) {
    return input.trim() === "demo" ? { comicId: "demo" } : null;
  },

  // Read-only, plain text, one-based direct pages. No post-comment hook.
  // Item: {id, author, content, createdAt?, timeText?, avatarUrl?, replyCount?}.
  // createdAt needs a real timezone; preserve unknown local dates as timeText.
  async getComments({ comicId, page }) {
    requireComic(comicId);
    return { items: [], totalPages: 1 };
  },

  // Optional read-only replies, using the same infinite-scroll page contract.
  // replyCount is a nonnegative integer; entry shown only with this hook.
  // async getCommentReplies({comicId, commentId, page}) {
  //   return {items: [], totalPages: 1};
  // },

  // Only getList may declare singlePage:true for a structurally unpaginated
  // target/filter combination. The host hides navigation and never flips pages.
  // totalPages may be omitted (or 1); nextCursor must be absent/null.
  // Omitted/false keeps navigation, even when totalPages happens to be 1.
  // Never infer this flag from result count or use it for search results.
  async getList({ target, page, filters = {} }) {
    return { items: page === 1 ? [comic] : [], singlePage: true };
  },

  async resolveCover({ url }) {
    return { url, headers: { Referer: "https://example.org/" } };
  },

  // Optional dynamic settings. Evaluated when opening the settings page.
  async getSettings() {
    const token = await oho.settings.get("token");
    return [...settings, { key: "status", type: "text", label: "Account", value: token ? "Configured" : "Guest" }];
  },

  async onAction({ key, values }) {
    if (key !== "test") throw new oho.Error("unsupported", "Unknown action");
    // Uses the active session and saved settings; local writes persist immediately.
    // Connection tests are optional. Keep remote connection checks read-only.
    return { message: "Plugin is working" };
  },

  async onSettingChanged({ key, value }) {
    // This individual value is already saved. Throwing does not roll back.
    // Decide here whether changing a server/CDN requires clearing credentials.
    // The host invalidates browsing caches after saves and button actions.
  },

  // Optional thumbnail hook (not a reader panel); detail lazily loads batches:
  // async getThumbnails({comicId,cursor=null}) {
  //   return {items:[{id:'t1',chapterId:'main',pageIndex:0,
  //     image:{url:'https://example.org/sprite.jpg',
  //       crop:{x:100,y:0,width:100,height:150}}}],nextCursor:null};
  // }
  // chapterId required in chapter mode, omitted in gallery mode. pageIndex is
  // the ORIGINAL zero-based page, not batch-local. Stable unique thumbnail IDs.
  // Standalone images omit crop; sprite crop uses integer pixels, CSS negative
  // positions become positive offsets. Never return body images as thumbnails.
  // Host bounds sprite cache/crops and follows target on tap. No offline thumbs
  // required: offline reading uses downloaded body, not online thumbnail access.
  // Optional body recovery; resolveImage can return JSON retryContext:{nl:'...'}:
  // async onImageError({comicId,chapterId,pageIndex,page,request,error,attempt}) {
  //   return null; // Or a fresh ImageRequest using request.retryContext.
  // }
  // Only network/timeout/5xx transport errors reach it, at most 3 alternates.
  // No 4xx/business-error retry. Never replay account writes; check HTTP/API
  // errors and quota placeholders yourself. Do not cache expiring final URLs.
  // tagSystem:'ehtag' + search enables local dictionary tag suggestions.
  // Optional formatTagQuery({namespace,name}) returns one site-specific query
  // token; default namespace:name quotes names containing spaces. The host owns
  // matching, cursor replacement and exclusion prefixes, without extra settings.
  // Example for Hitomi: return namespace+':'+name.replace(/ /g,'_').
  // Optional tagSystem:'ehtag', with each COMPATIBLE tag carrying
  // translation:{namespace:'female',name:'original english tag'}.
  // Do not translate that identity or guess namespace for uploader/page count.
  // Host changes display only, not raw tags/searchQuery/snapshots. The host owns
  // dictionary download: first initialization, then foreground weekly Wi-Fi
  // checks; failure keeps old text. Users can disable or manually update.
  // EhTagTranslation/Database attribution/license/changes must be retained;
  // chiefly CC BY-NC-SA 3.0 CN, some entries have additional source licenses.
  // Source scripts do not fetch dictionaries. See docs/source-api.md.

  // Optional byte processing, invoked only when resolveImage returns `transform`.
  // async transformImage({ bytes, context }) {
  //   return bytes; // Uint8Array containing FINAL encoded image bytes.
  // },
});

// Website request example (inside a hook):
// const response = await oho.http.request({
//   url: "https://example.org/api/comics", method: "GET", responseType: "json",
//   headers: { Referer: "https://example.org/" },
// });
// if (response.status === 401) throw new oho.Error("loginRequired", "Please log in");
// return response.body;
//
// Optional WebView login: add a settings button and handle its key in onAction.
// Each open starts clean, then discards all browser data. No Cookie auto-sync.
// const auth = await oho.webview.open({
//   url: "https://example.org/login", title: "Login",
//   completionScript: `
//     const token = localStorage.getItem("access_token");
//     return token ? {token} : null;
//   `,
// });
// Validate credentials before persisting; no extra user confirmation is needed.
// await oho.secrets.set("accessToken", auth.result.token);
// Without completionScript the user taps Done; auth.result is null.
// Native cookies include HttpOnly values; metadata may be absent on older WebViews.
// Choose only the website credentials needed by your HTTP requests:
// const target = "https://example.org/login";
// const cookies = auth.cookies.filter(cookie => cookie.url === target);
// await oho.cookies.set(target, cookies);
// auth.userAgent can be reused in request headers if the website requires it.
// Close => cancelled; background open => verificationRequired; do not retry writes blindly.
//
// HTML parsing example:
// const nodes = await oho.html.select(response.body, ".comic a");
// nodes[0] => { text: "Title", html: "Title", attributes: { href: "/comic/1" } }

// Generic crypto (Promise methods, not WebCrypto):
// const digest = await oho.crypto.md5(await oho.crypto.encode("abc", "utf8"));
// const hex = await oho.crypto.decode(digest, "hex");
// const mac = await oho.crypto.hmacSha256({bytes: message, key: rawKey}); // 32 raw bytes
// const plain = await oho.crypto.aesEcbDecrypt({bytes: cipher, key: rawKey, padding: "pkcs7"});
// Raw key: 16/24/32 bytes, no derivation or IV. "none" keeps all decrypted bytes.
// encode(text, "base64"/"hex") parses text to bytes; decode reverses it.
// Never log keys, plaintext credentials, cookies or tokens.
//
// Generic static JPEG/PNG/WebP transform (GIF must skip transform at resolveImage):
// const {width, height} = await oho.image.info(bytes);
// return await oho.image.compose({bytes, width, height, format: "png",
//   pieces: [{sx:0,sy:0,width,height,dx:0,dy:0}]});
// PNG preserves alpha. Regions must be in bounds; account for remainder rows.
//
// Single-folder favorites alternative (keep existing multi-folder hooks otherwise):
// favorites: {folders:true, membership:"single"},
// getFavoriteStates({comicIds}) => [{comicId:"42",isFavorited:true,folderIds:null}]
// null membership = unknown, NOT false; null folderIds = unknown, NOT [].
// setFavorite({comicId,folderId}) => null; string = desired folder, null = remove.
// Source MUST re-read membership before write. Unknown => stateUnknown, no writes.
// A website with toggle+move: add only if not favorited, then move;
// already favorited => move only. With explicit assignment (EH), send the exact
// target folder even for existing favorites; independent favdel for removal.
// HTTP200/HTML alone never proves a write; confirm the fresh gallery state.
// Remove only if favorited. Toggle uncertainty => re-read, never blind replay.
// Move uncertainty => outcomeUnknown, no auto-retry or folder traversal.
// Host serializes same-comic calls, but cannot prevent external races.
// Declare only actual folder capabilities; id "0" is not intrinsically writable.

// Picture names: use URL path basename, strip suffix at its LAST dot, never fixed-length slicing.
