// Oho API v1 reference. Editor types only: do not import, bundle or execute this file.
// The host injects oho and defineSource. Reference this file with a triple-slash directive.
// Sources are UTF-8 scripts (<=2 MiB), not ES modules. Bundle external dependencies.
// Start with an @oho-source JSON block: id, name, version, apiVersion:1; optional author/description.
// ID: <=128 chars, /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/, not 'local'; keep it stable across domain changes.
// Call defineSource once; no host I/O at module scope. Standard JS is available, not Node/DOM.
// Hooks accept arguments plus an opaque per-call SourceContext, and return a value or Promise.
// Forward context through async helpers to oho.http.request(options, context) and oho.log(message, context).
// Do not persist context or use a global current-context variable. New requests use their calling hook's context.
// A shared promise/cache may retain its owner's context solely for related evidence:
// await oho.log('Reusing gallery data', context, {related: cached.context, cacheHit: true});
// Host methods always return Promises.
// JSON crosses the bridge; binary data uses Uint8Array. No Date, BigInt, functions or cycles.
// Runtime: 64 MiB JS heap, 2s synchronous work, 30s per hook (paused during WebView).
// Timeouts destroy the runtime. Persist state explicitly; globals may disappear at any time.
// Import trusted sources only. Replacing the same ID preserves data; uninstall clears settings/state/credentials/cookies, not library/history/downloads.

/** @typedef {Readonly<object>} SourceContext Opaque identity supplied as the second hook argument. */
/** @typedef {{[key: string]: Json}} JsonObject */
/** @typedef {Array<Json>} JsonArray */
/** @typedef {null | boolean | number | string | JsonArray | JsonObject} Json */
/** @typedef {{[key: string]: Json}} Target Source-defined, passed unchanged to getList. */
/** @template T @typedef {T | Promise<T>} Awaitable */
/** @typedef {{[key: string]: string}} HttpHeaders */
/** @typedef {{[key: string]: string | string[] | boolean}} FilterValues */
/** @typedef {'chapters' | 'gallery'} ReadingMode */

/**
 * A source-owned class of values, identified by a stable ID such as authors/pages, never by label.
 * label is display text only. type selects a host renderer, not website-specific semantics.
 * action applies to ALL items in this field; split fields if values need different actions.
 * role:author enables author export/sorting only; it does not choose placement or navigation.
 * @typedef {{label: string, type: 'text' | 'rating', action: 'none' | 'search' | 'list', role?: 'author'}} DisplayField
 */
/**
 * Slots contain ordered field IDs. Omitted slots are empty; unknown/duplicate IDs are errors.
 * subtitle joins text above tags; tags renders pills; stats joins text below content;
 * badge renders a corner label; rating renders stars. App owns styles, separators and truncation.
 * Library scenes replace stats/badge with app data, e.g. saved date/source name;
 * they keep the same declared subtitle/tags/rating. Do not declare App scenes in a source.
 * @typedef {{subtitle?: string[], tags?: string[], stats?: string[], badge?: string[], rating?: string[]}} DisplayListPlan
 */
/**
 * JSON declaration, retained after source removal. IDs are stable source-owned keys, not labels.
 * Each field occurs at most once across list slots. Badge and rating slots each have at most one field.
 * Rating slot references rating fields only; other slots reference text fields.
 * detail orders labeled information fields; it is independent from list slots.
 * Capabilities MUST list exactly the implemented comic-returning hooks and the field IDs each
 * hook MAY observe. Unsupported fields MUST report unavailable, even if a fallback/cache has them.
 * Each endpoint variant may provide fewer values. Verify actual responses; fixtures are not evidence
 * of endpoint availability. Recommendations declare their own getRecommendations capabilities.
 * A field can be available in an API response without being placed in that response's list slots.
 * Declarations are persisted separately from content; source removal retains the last valid plan.
 * Updating a plan reprojects saved values without executing source code or accessing its database.
 * @typedef {{fields: {[id: string]: DisplayField}, list: DisplayListPlan, detail: string[], capabilities: {getComic: string[], getHome?: string[], search?: string[], getList?: string[], getFavoriteComics?: string[], getRecommendations?: string[]}}} Display
 */
/** @typedef {{text: string, translation?: {namespace: string, name: string}, query?: string, target?: Target}} DisplayTextItem */
/** @typedef {{value: number, max: number, count?: number}} DisplayRatingItem */
/**
 * Exactly one state. Value items are nonempty. Text is nonblank; rating has exactly one item,
 * finite 0 <= value <= max, max > 0 and optional nonnegative integer count.
 * Search requires query only; list requires opaque target only; none permits neither.
 * Rating action is always none. Items never contain action/kind/group.
 * unavailable: this request did not obtain the value; preserve saved content, show nothing in this
 * response. reason distinguishes an unsupported endpoint, work not requested, and an absent property.
 * empty: this response AUTHORITATIVELY confirms absence; clear saved content. It is not a placeholder
 * for missing/null/malformed website properties. Only use it after verifying the endpoint's semantics.
 * value: replace the WHOLE field, including collections, never append items. Zero is a valid value.
 * Malformed typed input must fail or remain unknown, never become an implicit clear.
 * Every registered ID must choose a state explicitly; omitted IDs, extra IDs and bare null are errors.
 * @typedef {{state: 'unavailable', reason: 'notProvidedByEndpoint' | 'notRequested' | 'absentInResponse'} | {state: 'empty'} | {state: 'value', items: (DisplayTextItem | DisplayRatingItem)[]}} DisplayValue
 */
/**
 * Every response owns a complete display snapshot, independent from saved content.
 * Source JS formats each text item before returning, including dates, units and website vocabulary.
 * The App removes unavailable/empty fields, joins available items, and hides empty slots and spacing.
 * Text is already formatted when persisted: changing a formatter needs a new request to update it.
 *
 * Successful NEW observations update shared saved content per field. unavailable never advances
 * its request clock; an older request cannot overwrite a newer observation of the same field.
 * Rendering, source import, cache reads and request failures do not observe or clear content.
 * Online search/list/home/network favorites/related render ONLY their own response or its list cache,
 * never enrich it from saved details. Local favorites/history/read-later read shared saved content.
 * Example: detail obtains 42 pages -> search lacks pages -> saved pages stay 42, search shows none;
 * a later detail obtains 45 -> saved pages become 45. No extra detail requests to fill list rows.
 *
 * Source declarations determine placement, not database access: sources never read the App database.
 * The App resolves declarations against snapshots and composes its own dates/progress/source names.
 * List row taps open the comic; detail items execute their declared action. For search, query is
 * passed unchanged to source.search; for list, target JSON is passed unchanged to source.getList.
 * The App does not interpret target keys or infer actions from authors, labels or translation.
 * Removed/disabled sources keep their saved text but cannot navigate. Details require a fresh request;
 * failures are errors, never cached-success fallback. Downloaded reading is available through Local.
 * No legacy subtitle/tags/footer/badge/rating/listSubtitleTagGroups/listHiddenTagGroups output.
 * @typedef {Object} Comic
 * @property {string} id Stable source-local ID, never a list index.
 * @property {string} title Nonempty.
 * @property {{[id: string]: DisplayValue}} fields EXACTLY every declared field ID, no omissions/extra keys/null.
 * @property {boolean} [observed] Defaults true after fresh network work. Source-private list cache reads MUST return false; they cannot update canonical content. getComic must make a fresh request and cannot return false.
 * @property {number | null} [commentCount] Nonnegative integer including zero; null/omission when unknown.
 * @property {number | null} [likesCount] getComic only: nonnegative integer including zero; null/omission when unknown. Not display metadata.
 * @property {boolean} [isLiked] getComic only: current account's like state, default false. Never infer from the count or persist across accounts.
 * @property {boolean} [canUnlike] getComic only: default true; false disables the button once liked for one-way APIs.
 * @property {ReadingMode | null} [readingMode] Override requires matching hooks.
 * @property {string | null} [coverUrl] HTTP(S) URL.
 * @property {string | null} [detailSubtitle] getComic only: alternate title below the detail title, independent of list subtitles. Null clears it.
 * @property {string | null} [description]
 * @property {string | null} [status] Website status text.
 * @property {Chapter[]} [chapters] getComic only: complete ascending directory, required in chapters mode; omit in gallery mode. Fetch all website directory pages internally; never truncate. Directories are transient, not saved list metadata.
 * @property {string | null} [addedAt] Favorites only: real server date with timezone.
 * @property {string} [favoriteId] Favorites only: stable source-owned record ID, unique within a folder. Defaults to id. Repeated comics require distinct record IDs; navigation and local favorites still use id.
 */

/**
 * @typedef {Object} SeekCapabilities
 * @property {{id: string, label: string}[]} directions Unique opaque IDs.
 * @property {SeekType[]} types Nonempty; unique kinds, each referencing available direction IDs.
 */
/**
 * @typedef {Object} SeekType
 * @property {'timeOffset' | 'date' | 'identifier'} kind
 * @property {string[]} directions Nonempty subset of available directions.
 * @property {string} [label]
 * @property {('day' | 'week' | 'month' | 'year')[]} [units] Required only for timeOffset; nonempty, unique.
 * @property {'digits'} [format] Identifier only; omit to accept any nonempty string.
 */
/**
 * @typedef {Object} SeekRequest
 * @property {string} anchor Previous result's opaque position, bound to the same list context.
 * @property {'timeOffset' | 'date' | 'identifier'} kind
 * @property {number | string} value Positive integer offset, YYYY-MM-DD date, or nonempty identifier.
 * @property {string} direction Declared direction ID.
 * @property {'day' | 'week' | 'month' | 'year'} [unit] Required only for timeOffset.
 */
/**
 * Exactly one navigation mode. Page numbers are one-based and independently addressable.
 * Cursor/position must be bound to query, filters, target, folder, account and domain.
 * Validate embedded URLs/parameters; never accept arbitrary URLs or write endpoints.
 * @typedef {{page: number, cursor?: never, seek?: never} | {cursor: string | null, page?: never, seek?: never} | {seek: SeekRequest, page?: never, cursor?: never}} ListNavigation
 */
/**
 * @typedef {Object} ComicPage
 * @property {Comic[]} items Server order; no client-side page sorting/filtering.
 * @property {number} [totalPages] Positive integer. Required for page-mode favorites/comments, optional for search/getList.
 * @property {string | null} [nextCursor] Required in cursor mode; null ends pagination, otherwise nonempty and noncycling.
 * @property {string | null} [prevCursor] Cursor mode only: server-side previous batch.
 * @property {string} [position] Cursor mode only; required with seek, unique within this list context.
 * @property {SeekCapabilities} [seek] Cursor mode only; no fake page totals or walking cursors to simulate jumps.
 * @property {boolean} [singlePage] getList only: structurally unpaginated, not inferred from item count. No seek; totalPages absent/1, nextCursor absent/null.
 */

/**
 * @typedef {Object} Chapter
 * @property {string} id Stable and unique within the comic.
 * @property {string} title
 * @property {number} order Finite, ascending across all batches; stable ties. First item starts reading.
 * @property {{id: string, title: string}} [group] One level; consistent title per ID, first-seen group order.
 */
/** @typedef {{id: string, [key: string]: Json}} ReadingPage Stable unique ID plus source-defined data. */
/**
 * IDs alone must reconstruct pages after restart; do not depend on earlier directory calls.
 * Gallery returns all descriptors without fetching every image page to build them.
 * @typedef {{title: string, pages: ReadingPage[]}} ReadingUnit Nonempty pages, in reading order.
 */
/**
 * @typedef {Object} ImageRequest
 * @property {string} url Current HTTP(S) URL; do not persist expiring final URLs.
 * @property {HttpHeaders} [headers]
 * @property {Json} [transform] Passed to transformImage as context; omit for unmodified images.
 * @property {Json} [retryContext] Passed unchanged to onImageError.
 */
/**
 * @typedef {Object} ImageArgs
 * @property {string} comicId
 * @property {string} [chapterId] Required in chapters mode, absent in gallery mode.
 * @property {number} pageIndex Original zero-based index.
 * @property {ReadingPage} page Original descriptor.
 */
/**
 * @typedef {Object} ImageFailure
 * @property {string} code
 * @property {string} message
 */
/**
 * @typedef {Object} Thumbnail
 * @property {string} id Stable and unique across batches.
 * @property {string} [chapterId] Required in chapters mode; omit in gallery mode.
 * @property {number} pageIndex Original zero-based page, not batch-local.
 * @property {{url: string, headers?: HttpHeaders, crop?: {x: number, y: number, width: number, height: number}}} image Integer pixel crop within the sprite; omit for standalone thumbnails.
 */
/** @typedef {{items: Thumbnail[], nextCursor: string | null}} ThumbnailPage Real thumbnails only, never substituted body images. */
/**
 * @typedef {Object} SourceComment
 * @property {string} id Stable, unique within the page.
 * @property {string} author Nonempty plain text.
 * @property {string} content Nonempty plain text; strip website HTML yourself.
 * @property {string | null} [createdAt] Date-time with timezone; do not guess unknown timezones.
 * @property {string | null} [timeText] Original display date when no reliable timestamp exists.
 * @property {string | null} [avatarUrl] HTTP(S).
 * @property {number} [replyCount] Nonnegative integer; reply entry requires getCommentReplies.
 */
/** @typedef {{items: SourceComment[], totalPages: number}} CommentPage One-based direct pages, totalPages >= 1 even when empty. */
/** @typedef {{title: string, items: {title: string, target: Target}[]}} CategoryGroup */
/** @typedef {{id: string, title: string, comics: Comic[], more?: Target | null}} HomeSection Unique stable section ID; more opens getList. */

/** @typedef {{value: string, label: string}} Option Nonempty strings; option values must be unique. */
/**
 * @typedef {Object} SettingBase
 * @property {string} key Stable and unique; do not change its type/secret status between versions.
 * @property {string} label Nonempty.
 * @property {boolean} [enabled] Defaults to true.
 */
/** @typedef {SettingBase & {type: 'dropdown', options: Option[], default?: string}} Dropdown */
/** @typedef {SettingBase & {type: 'multiselect', options: Option[], default?: string[]}} Multiselect Defaults must match options; [] means none selected. */
/** @typedef {Dropdown | Multiselect} Filter Filters contain strings/arrays, not JSON-encoded arrays; '0' is valid. */
/**
 * Address fields normalize bare hosts/HTTP(S), ports and optional deployment paths before saving.
 * Reject credentials, query, fragment, traversal and empty edits. Empty default means unconfigured.
 * @typedef {SettingBase & {type: 'textfield', default?: string, secret?: boolean, address?: {allowPath?: boolean}}} Textfield address is non-secret only; site-specific validation remains source-owned.
 */
/** @typedef {SettingBase & {type: 'switch', default?: boolean}} SwitchSetting */
/** @typedef {SettingBase & {type: 'text', value: string}} TextSetting */
/**
 * Login form fields start empty, are never saved as settings, and arrive through onAction.values.
 * form may reference textfields, text and alternate buttons, never another role button.
 * getSettings must report verified session state through loggedIn; logout requires a login entry.
 * @typedef {SettingBase & {type: 'button', icon?: 'refresh' | 'check' | 'login' | 'logout' | 'play', actionLabel?: string, role?: 'login' | 'logout', loggedIn?: boolean, form?: string[], registerUrl?: string}} Button
 * registerUrl: login-only HTTP(S), no credentials; opens a temporary registration page without importing credentials.
 */
/** @typedef {Dropdown | Multiselect | Textfield | SwitchSetting | TextSetting | Button} Setting */
/** @typedef {{id: string, title: string, target: Target, filters?: Filter[]}} ExploreEntry Requires getList; getHome optionally provides sections. */

/**
 * @typedef {Object} Favorites
 * @property {boolean} folders false requires exactly one stable container, even when empty; no create/rename/delete.
 * @property {boolean} [create] Requires createFavoriteFolder.
 * @property {'multiple' | 'single'} [membership] Default multiple. Single requires getFavoriteStates/setFavorite.
 * @property {'membership' | 'presence' | 'none'} [state] Read capability, independent of membership. Default membership when getFavoriteStates exists, otherwise none. membership edits known folder assignments; presence exposes add when not favorited and global cancellation when favorited, never moves; none exposes explicit additions only. Network editing is single-comic only; batch favorites are local-only. Presence requires single membership and getFavoriteStates/setFavorite.
 */
/**
 * @typedef {Object} FavoriteFolder
 * @property {string} id Stable, unique; '0' has no special meaning.
 * @property {string} name Nonempty.
 * @property {number} [count] Nonnegative integer.
 * @property {('rename' | 'delete' | 'add' | 'remove')[]} [capabilities] Declare only supported, persisted operations and corresponding hooks.
 */
/**
 * @typedef {Object} FavoriteState
 * @property {string} comicId Requested ID, unique in response.
 * @property {boolean | null} isFavorited null means unknown, never false.
 * @property {string[] | null} [folderIds] null/omitted means unknown, [] means known empty; single permits at most one. Presence mode needs only isFavorited, never invents folder assignment. Unknown multi-folder membership permits explicit additions only, not checked membership or inferred removals.
 */

/**
 * All hooks are optional unless marked required. Omit unsupported features, not just their UI.
 * Both reading modes may coexist. getComic returns the complete directory for chapters mode.
 * The App folds long directories for display; it does not request directory continuation pages.
 * Recommendations load independently in parallel with getComic. Throw on failure so the App
 * shows a section error and retry; return items:[] only for a successful empty result.
 * @typedef {Object} Source
 * @property {Display} display Required declarative field definitions, list/detail plans and hook capabilities.
 * @property {ReadingMode} [readingMode] Default chapters.
 * @property {'ehtag'} [tagSystem] Enables host-managed translation and, with search, tag suggestions.
 * @property {'page' | 'source'} [filterScope] Default page; source shares matching filter keys across search/category/explore, not favorites.
 * @property {{search?: 'page' | 'cursor', getList?: 'page' | 'cursor', getFavoriteComics?: 'page' | 'cursor'}} [pagination] Per-method mode, default page. Refresh always requests cursor:null.
 * @property {Setting[]} [settings]
 * @property {Filter[]} [searchFilters] Requires search.
 * @property {Filter[]} [listFilters] Requires getList.
 * @property {ExploreEntry[]} [explore] Requires getList.
 * @property {Favorites} [favorites] Requires both favorites read hooks.
 * @property {(args: {comicId: string}, context: SourceContext) => Awaitable<Comic>} getComic Required.
 * @property {(args: {comicId: string}, context: SourceContext) => Awaitable<{items: Comic[]}>} [getRecommendations] Optional same-source recommendations; declare display capabilities for this hook. No pagination.
 * @property {(args: {comicId: string, chapterId: string}, context: SourceContext) => Awaitable<ReadingUnit>} [getChapter] Required in chapters mode.
 * @property {(args: {comicId: string}, context: SourceContext) => Awaitable<ReadingUnit>} [getGallery] Required in gallery mode.
 * @property {(args: ImageArgs, context: SourceContext) => Awaitable<ImageRequest>} resolveImage Required; called on demand for online reading and downloads.
 * @property {(args: ImageArgs & {request: ImageRequest, error: ImageFailure, attempt: number}, context: SourceContext) => Awaitable<ImageRequest | null>} [onImageError] Body transport failures only (network/timeout/5xx), at most 3 alternates; no automatic 4xx/business/write retries.
 * @property {(args: {bytes: Uint8Array, context: Json}, context: SourceContext) => Awaitable<Uint8Array>} [transformImage] Return final encoded image bytes; skip GIF/animation transforms.
 * @property {(args: {url: string}, context: SourceContext) => Awaitable<ImageRequest>} [resolveCover]
 * @property {(args: {comicId: string, cursor: string | null}, context: SourceContext) => Awaitable<ThumbnailPage>} [getThumbnails]
 * @property {(args: {query: string, filters: FilterValues} & ListNavigation, context: SourceContext) => Awaitable<ComicPage>} [search]
 * @property {(args: {target: Target, filters: FilterValues} & ListNavigation, context: SourceContext) => Awaitable<ComicPage>} [getList] Must work without prior category/home calls.
 * @property {(args: {}, context: SourceContext) => Awaitable<CategoryGroup[]>} [getCategories] Requires getList.
 * @property {(args: {target: Target}, context: SourceContext) => Awaitable<{sections: HomeSection[]}>} [getHome]
 * @property {(args: {target: Target}, context: SourceContext) => Awaitable<Filter[]>} [getListFilters] Replaces static filters for this target; [] clears them. Requires getList.
 * @property {(args: {comicId: string, isLiked: boolean}, context: SourceContext) => Awaitable<{isLiked: boolean, likesCount?: number | null}>} [setLike] Enables the detail like button. Desired state comes from current details (default false). Check login and business errors; submit toggle APIs exactly once, never replay writes. Return confirmed account state and optional fresh count; otherwise the host adjusts a known count by the state delta. Throw on failure/uncertain outcome; do not substitute favorites.
 * @property {(args: {comicId: string, page: number}, context: SourceContext) => Awaitable<CommentPage>} [getComments] Read-only.
 * @property {(args: {comicId: string, commentId: string, page: number}, context: SourceContext) => Awaitable<CommentPage>} [getCommentReplies] Requires getComments; read-only.
 * @property {(args: {input: string}, context: SourceContext) => Awaitable<{comicId: string} | null>} [resolveInput] Suggestions only, never intercepts normal search submission.
 * @property {(args: {namespace: string, name: string}, context: SourceContext) => Awaitable<string>} [formatTagQuery] One website query token; requires ehtag and search. Default namespace:name, quoting spaced names.
 * @property {(args: {}, context: SourceContext) => Awaitable<Setting[]>} [getSettings] Replaces static settings; refreshed after actions/saves.
 * @property {(args: {key: string, values: {[key: string]: string}}, context: SourceContext) => Awaitable<null | {message?: string}>} [onAction] Required for buttons. values contains temporary login inputs, otherwise {}.
 * @property {(args: {key: string, value: Json}, context: SourceContext) => Awaitable<null>} [onSettingChanged] Value already saved; throwing does not roll back. Source decides whether to clear credentials.
 * @property {(args: {}, context: SourceContext) => Awaitable<FavoriteFolder[]>} [getFavoriteFolders]
 * @property {(args: {folderId: string} & ListNavigation, context: SourceContext) => Awaitable<ComicPage>} [getFavoriteComics] Page mode requires totalPages. Preserve server order, no filters/sort argument.
 * @property {(args: {comicIds: string[]}, context: SourceContext) => Awaitable<FavoriteState[]>} [getFavoriteStates] At most 200 unique IDs; missing states remain unknown. State lookups use at most one request per comic (batch when available); never traverse folders/pages to guess membership. Lookup failure is an error, not an unsupported-state fallback.
 * @property {(args: {comicId: string, folderId: string | null}, context: SourceContext) => Awaitable<null>} [setFavorite] Single membership: explicit target folder, null removes. Presence-mode callers use the state loaded when opening the editor: only add an unfavorited comic or cancel a favorited one. Do not require an extra pre-write read. Use the write response; failures show a page error and user refresh reloads without replay or rollback.
 * @property {(args: {name: string}, context: SourceContext) => Awaitable<{id: string}>} [createFavoriteFolder]
 * @property {(args: {folderId: string, name: string}, context: SourceContext) => Awaitable<null>} [renameFavoriteFolder]
 * @property {(args: {folderId: string}, context: SourceContext) => Awaitable<null>} [deleteFavoriteFolder]
 * @property {(args: {folderId: string, comicIds: string[]}, context: SourceContext) => Awaitable<null>} [addFavorite] Explicit additions, including legitimate duplicate records where supported. Never assume additions are idempotent or automatically replay them.
 * @property {(args: {folderId: string, comicIds: string[]}, context: SourceContext) => Awaitable<null>} [removeFavorite] Remove known comic memberships for sources without separate record IDs.
 * @property {(args: {folderId: string, favoriteIds: string[]}, context: SourceContext) => Awaitable<null>} [removeFavoriteRecords] Remove exactly the selected records by favoriteId, without scanning for comic IDs. Preferred over removeFavorite for network list deletion; does not enable cancellation from comic details.
 */

/**
 * @typedef {Object} HttpRequest
 * @property {string} url HTTP(S), no embedded credentials; cookies managed automatically.
 * @property {'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'} [method] Default GET.
 * @property {HttpHeaders} [headers]
 * @property {Json | Uint8Array} [body] JSON, text or bytes; <=8 MiB.
 * @property {'text' | 'json' | 'bytes'} [responseType] Default text; text/JSON <=8 MiB, bytes <=64 MiB.
 * @property {number} [timeoutMs] Integer 1..25000, default 25000; whole-request deadline, not a hook budget extension.
 */
/**
 * @typedef {Object} HttpResponse
 * @property {number} status 4xx/5xx do not throw; check HTTP and website business errors yourself.
 * @property {string} url Final URL; <=5 redirects. Cross-origin redirects strip Authorization, Cookie and Proxy-Authorization only.
 * @property {{[key: string]: string[]}} headers
 * @property {Json | Uint8Array} body Depends on responseType.
 */
/** @typedef {{text: string, html: string, attributes: HttpHeaders}} HtmlNode Read-only CSS selection result, not a DOM handle. */
/**
 * @typedef {Object} Cookie
 * @property {string} name
 * @property {string} value
 * @property {string} [domain] Must match the target URL; omit for host-only scope.
 * @property {string} [path]
 * @property {boolean} [secure]
 * @property {boolean} [httpOnly]
 * @property {string} [expires] ISO date-time.
 */
/** @typedef {Cookie & {url: string}} WebCookie Missing browser metadata means unknown, not false. */
/**
 * A fresh temporary browser session; source cookies are not imported and browser data is discarded.
 * Foreground only (otherwise verificationRequired), one window (otherwise busy); closing throws cancelled.
 * @typedef {Object} WebViewOptions
 * @property {string} url HTTP(S), no embedded credentials.
 * @property {string} [title]
 * @property {string} [completionScript] Synchronous function BODY, checked after loads and every second; return null to wait or a JSON object to finish. No Promise.
 */
/**
 * Validate credentials before persisting. Cookies are NOT automatically copied to the HTTP session.
 * Pick trusted URLs and supply known cookie scope/flags; browser verification is not guaranteed reusable.
 * @typedef {{url: string, result: Target | null, cookies: WebCookie[], userAgent: string}} WebViewResult No script: user taps Done, result is null. Total bridge result <=256 KiB.
 */
/**
 * @typedef {Object} SourceStorage
 * @property {(key: string) => Promise<Json>} get Missing key returns null; source-isolated.
 * @property {(key: string, value: Json) => Promise<null>} set null removes. Key <=128 chars; value <=256 KiB. Writes persist immediately.
 * @property {(key: string) => Promise<null>} remove
 */
/** @typedef {'utf8' | 'hex' | 'base64'} Encoding */
/**
 * Uint8Array only; no automatic key derivation. Binary input/output <=8 MiB, text <=16 Mi characters.
 * Strict UTF-8, even-length hex, standard padded Base64 (no whitespace/URL-safe alphabet).
 * @typedef {Object} CryptoTools
 * @property {(text: string, encoding?: Encoding) => Promise<Uint8Array>} encode Parse text into bytes; default utf8.
 * @property {(bytes: Uint8Array, encoding?: Encoding) => Promise<string>} decode Render bytes as text; default utf8, hex output lowercase.
 * @property {(bytes: Uint8Array) => Promise<Uint8Array>} md5 16 raw bytes.
 * @property {(bytes: Uint8Array) => Promise<Uint8Array>} sha256 32 raw bytes.
 * @property {(args: {bytes: Uint8Array, key: Uint8Array}) => Promise<Uint8Array>} hmacSha256 32 raw bytes, not hex text.
 * @property {(args: {bytes: Uint8Array, key: Uint8Array, padding?: 'pkcs7' | 'none'}) => Promise<Uint8Array>} aesEcbDecrypt Raw 16/24/32-byte key, no IV. Aligned ciphertext; default pkcs7 validates/removes padding, none preserves bytes.
 */
/** @typedef {{sx: number, sy: number, width: number, height: number, dx: number, dy: number}} ImagePiece Integer pixels, fully inside source/output bounds; no scaling. */
/**
 * Static JPEG/PNG/WebP input only; no animation or EXIF auto-rotation.
 * Input/output <=32 MiB and <=24 Mi pixels each; side <=32768. Bridge copies still count toward JS heap.
 * @typedef {Object} ImageTools
 * @property {(bytes: Uint8Array) => Promise<{width: number, height: number}>} info Encoded pixel dimensions.
 * @property {(args: {bytes: Uint8Array, width: number, height: number, pieces: ImagePiece[], format?: 'jpeg' | 'png', quality?: number}) => Promise<Uint8Array>} compose Final encoded bytes. 1..4096 pieces, <=48 Mi total copied pixels; later pieces overwrite. Default jpeg/90, quality 1..100. PNG preserves alpha, unwritten pixels transparent (JPEG: black).
 */
/**
 * Host errors include networkError, timeout, invalidData, limitExceeded, unsupported,
 * cancelled, busy, verificationRequired, notReady, scriptError and runtimeClosed.
 * Sources may throw any code (e.g. loginRequired/notFound/stateUnknown/outcomeUnknown).
 * The host records local request/response evidence. Source messages should add business context, not duplicate transport logs.
 * @typedef {Object} Oho
 * @property {number} apiVersion
 * @property {new (code: string, message: string) => Error & {code: string}} Error
 * @property {{request: (options: HttpRequest, context?: SourceContext) => Promise<HttpResponse>}} http At most 8 concurrent requests per source.
 * @property {{select: (html: string, selector: string, options?: {includeHtml?: boolean, limit?: number}) => Promise<HtmlNode[]>, query?: (html: string, queries: Array<string | {selector: string, includeHtml?: boolean, limit?: number}>, options?: {includeHtml?: boolean, limit?: number}) => Promise<HtmlNode[][]>}} html HTML <=8 MiB, <=10000 matches.
 * @property {{get: (key: string) => Promise<Json>}} settings Read-only saved values/defaults; never login form inputs.
 * @property {SourceStorage} storage Private JSON state.
 * @property {SourceStorage} secrets Secure source-isolated credentials.
 * @property {{get: (url: string) => Promise<Cookie[]>, set: (url: string, cookies: Cookie[]) => Promise<null>, clear: () => Promise<null>}} cookies Source-isolated HTTP cookie jar.
 * @property {{open: (options: WebViewOptions) => Promise<WebViewResult>}} webview Android/iOS login or verification; no automatic request replay.
 * @property {CryptoTools} crypto Background work; global queue limit 4, otherwise busy.
 * @property {ImageTools} image Background work; global queue limit 4, otherwise busy.
 * @property {(message: string, context?: SourceContext, fields?: Object) => Promise<null>} log Structured JSON fields; optional related:SourceContext links reused work without merging independent operations.
 */

// Documentation declarations, not implementations. The host supplies both globals.
/** @type {Oho} */
var oho;
/** @type {(source: Source) => void} */
var defineSource;

// EhTag is host-managed: https://github.com/EhTagTranslation/Database
// Primarily CC BY-NC-SA 3.0 CN; retain database/contributor attribution, license and changes.
// https://github.com/EhTagTranslation/Database/blob/master/LICENSE.md
// Sources supply original identities/query syntax, never download dictionaries themselves.
