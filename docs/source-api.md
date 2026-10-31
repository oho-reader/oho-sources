# Source API v1

入口：[template.js](../template.js)。复制、修改文件头和 hooks，在「书源 → +」导入 `.js`。

## 文件与身份

```js
/* @oho-source
{"id":"org.example","name":"Example","version":"0.1.0","apiVersion":1}
*/
// 可选元信息：author、description。
// id：小写字母开头；后续为小写字母、数字、分隔符 . _ -；最长 128 字符。
// 分隔符之间必须有字母/数字；local 保留。id 不随域名变化。
// 同一 id 再导入：用户确认替换，保留配置、状态与用户数据。

defineSource({ /* hooks */ }); // 恰好一次；普通脚本，不是 ES module。
```

- UTF-8，最大 2 MiB；依赖自行 bundle；不接受字节码。
- 每个 source 一份会话；模块顶层只声明，不调用宿主。
- 不依赖 JS 全局变量持久化；重载、替换、禁用、超时会销毁 runtime。
- 无 Node.js、DOM、文件、数据库、任意原生调用；不用包特有的全局对象。
- 边界数据：JSON；二进制统一 `Uint8Array`。禁止函数、Date、BigInt、循环对象、非有限数值。

## Hooks

所有 hook 接收**一个对象**；可返回值或 Promise。

| hook | 参数 | 返回 | 必需 |
|---|---|---|---|
| `getComic` | `{comicId}` | Comic | 是 |
| `getChapters` | `{comicId,cursor:null\|string}` | ChapterPage | 是 |
| `getChapter` | `{comicId,chapterId}` | ReadingChapter | 是 |
| `resolveImage` | `{comicId,chapterId,pageIndex,page}` | ImageRequest | 是 |
| `search` | `{query,page,filters}` | ComicPage | 否 |
| `getList` | `{target,page,filters}` | ComicPage | 否 |
| `getCategories` | `{}` | CategoryGroup[] | 否；实现时必须有 getList |
| `resolveCover` | `{url}` | ImageRequest | 否 |
| `transformImage` | `{bytes,context}` | Uint8Array，最终编码图片 | 否 |
| `getSettings` | `{}` | Setting[]；替代静态 settings | 否 |
| `onAction` | `{key}` | `null` 或 `{message?}` | 有按钮时必需 |
| `onSettingChanged` | `{key,value}` | null | 否 |
| `getFavoriteFolders` | `{}` | FavoriteFolder[] | 声明 favorites 时必需 |
| `getFavoriteComics` | `{folderId,page}` | FavoriteComicPage | 声明 favorites 时必需 |
| `createFavoriteFolder` | `{name}` | `{id}` | favorites.create 为 true 时必需 |
| `renameFavoriteFolder` | `{folderId,name}` | null | 文件夹支持 rename 时必需 |
| `deleteFavoriteFolder` | `{folderId}` | null | 文件夹支持 delete 时必需 |
| `addFavorite` / `removeFavorite` | `{folderId,comicIds}` | null | 文件夹支持 add / remove 时必需 |

```js
// Comic：列表为摘要；详情也使用同一结构。
{
  id: "42", title: "Title", // 必需；漫画身份为 (sourceId, id)
  coverUrl: "https://example.org/cover.jpg", // 可选；只存 URL，失败用默认封面
  tags: [ // 可选；作者也是 tag；不同 source 不合并
    {kind: "author", group: "作者", name: "Author", searchQuery: "artist:Author"},
    {kind: "genre", group: "题材", name: "Adventure", searchQuery: "genre:Adventure"},
    {kind: "format", group: "文件类型", name: "zip"}, // 仅展示
  ],
  description: "...", status: "ongoing", // 可选；status 为站点状态文本
}
// 字段省略：保留已有值。明确 null：清空可选字段。
// kind/name：必需的非空字符串；kind 表示语义，不决定详情页分组。
// group：可选非空字符串，由 source 自行定义显示名称，例如作者、题材、artist、parody。
// 详情页按 group 首次出现顺序分组，组内保持返回顺序；省略 group 的项目归入「标签」。
// 不同 source 的 group 不合并；宿主按组顺序分配适配主题的颜色，source 不指定颜色。
// searchQuery：可选非空字符串，由 source 提供符合站点语法的完整搜索关键词。
// 提供 searchQuery 且源支持 search 时，点击标签选择该源并立即搜索；
// 结果页搜索框显示此关键词，允许修改，并记录搜索历史。
// 宿主不从 group/name 拼接查询。不提供 searchQuery（或为 null）的标签仅展示，
// 不自动按 name 搜索。页数、文件类型等展示信息不应提供 searchQuery。
// 标签不使用 target；target 仅用于分类目录和探索栏目，交给 getList。
```

```js
// ComicPage：search/getList 使用页码直接寻址，不使用 cursor/nextCursor。
{items: [], totalPages: 10}
// 请求 page 必需，是从 1 开始的正整数。必须支持独立请求任意页，
// 不依赖先请求前序页，不得通过逐页请求来实现跳页。
// totalPages 可省略；提供时必须为正整数，表示列表总页数，不是图片数。
// 总数未知时宿主只校验正整数并尝试请求，不以空页推断总页数。
// 目标页无内容返回 items: []；站点报错则抛出相应错误，宿主如实展示。
// 仅支持服务端游标且不能直接寻址的网站无法满足此列表契约。

// ChapterPage：仅 getChapters 继续使用游标分页。
{items: [], nextCursor: "opaque-token", totalPages: 10}
// 初次 cursor 为 null；最后一页 nextCursor 必须为 null。
// totalPages 可省略；提供时必须为正整数。

// Chapter：目录项，不持久化完整目录。
{id: "chapter-1", title: "Chapter 1", order: 1,
 group: {id: "main", title: "Main story"}} // group 可省略，仅一层
// getChapters 必须按 order 升序返回，包括跨分页；order 为有限数值。
// 相同 order 的章节维持稳定顺序；同一漫画内 chapter.id 唯一且稳定。
// 第一页首项就是「开始阅读」的首章；分组不改变全局阅读顺序。
// nextCursor 不得重复，空页必须结束分页。应用可按需加载后续目录。
// 应用倒序展示前会补齐目录，不改变 getChapters 的升序契约。
// 有 group 时应用补齐目录，按 group.id 分组并以 title 展示 Tab；组顺序为首次出现顺序。
// 同一 group.id 应使用相同 title；未分组章节归入「默认」，全部未分组时隐藏 Tab。
// 默认选中首组；各组独立排序、折叠与展开，分组不改变阅读器的全局阅读顺序。

// ReadingChapter：先返回完整页面顺序；数组长度即页数，必须大于 0。
{title: "Chapter 1", pages: [
  {id: "page-1", path: "/images/1.jpg"},
  {id: "page-2", token: "..."},
]}
// page.id 在章节内唯一，尽量稳定；其余字段由 source 自定义。
// 页顺序为数组顺序，pageIndex 从 0 开始。
// resolveImage 的 page 就是这里的原始对象。
// comicId + chapterId 必须足以重新打开章节，不依赖上次目录请求的内存状态。
```

```js
// ImageRequest：解析请求信息，不下载图片。
{url: "https://example.org/1.jpg",
 headers: {Referer: "https://example.org/"}, // 可选；值必须是字符串
 transform: {kind: "unscramble", seed: 12}} // 可选；传给 transformImage 的 context
// 普通图片省略 transform。在线与下载共用相同解析/处理契约。
// URL 可临时有效；应允许再次调用 resolveImage 获取最新地址。
// 封面不持久缓存，source 卸载或请求失败时允许显示默认封面。
```

## 网络收藏

```js
favorites: {folders: true, create: true}, // 可选；省略则不显示网络收藏入口
async getFavoriteFolders() {
  return [{id: "favorites", name: "收藏", count: 12,
    capabilities: ["rename", "delete", "add", "remove"]}];
}
async getFavoriteComics({folderId, page}) {
  return {items: [{id: "42", title: "Title", addedAt: "2026-10-30T00:00:00Z"}], totalPages: 1};
}
```

- 网络收藏与设备本地收藏独立，不自动双向同步；复用 source 的设置、认证、错误与生命周期。
- `favorites.folders` 是必填 boolean，显式声明网站是否有文件夹概念，不根据返回数量推断。`true` 时先展示文件夹列表，即使只有一个文件夹；支持创建时在列表末尾显示创建入口，支持删除的文件夹可长按确认删除。
- `folders: false` 时直接展示漫画列表；`getFavoriteFolders` 仍返回且必须只返回一个稳定的收藏容器，用于传递 `folderId` 和成员操作能力，空收藏也返回该容器。该容器不可声明 rename/delete，且 favorites 不可声明 create 为 true。
- 文件夹 id 唯一且稳定；name 非空；count 可选非负整数。文件夹按服务器返回顺序展示。
- capabilities 可选，仅允许 rename/delete/add/remove；每项必须实现对应 hook。动态分类可只读成员，仅开放重命名和删除。
- 网络收藏仅按网站默认顺序展示，不提供排序、自定义排序、筛选或搜索。不声明 sorts、reorder、reorderFolders 或相应排序 hooks，宿主也不传入 sort/filter/query 参数。
- FavoriteComicPage 使用 ComicPage 漫画结构和从 1 开始的直接页码；**totalPages 必需且至少为 1**，空收藏返回 items:[]、totalPages:1。浏览时仅读取用户请求的当前页，不预取或拼接全部分页；支持上一页、下一页及按页码跳转。
- 漫画可额外提供 addedAt（ISO 日期时间）；使用真实服务端日期，不捏造缺失值。LANraragi 使用漫画的 date_added 标签日期，而非不存在的分类成员加入日期。
- 变更操作成功后返回，失败抛错，不吞掉网站错误；添加和移除成员应幂等。批量变更可能部分成功，宿主会提示并允许重试，不声称跨网站事务回滚。
- 宿主的“转换为本地”读取整个网络收藏夹后，单次事务复制到新建或已有本地文件夹。按 (sourceId,id) 去重，使用复制时间，不改变远端，不保留持续同步关系；读取失败或取消不落地半成品。
- 详情页收藏入口允许选择本地或网络目标；能力不支持的操作不显示。测试注入 fake SourceRuntime，不启动真实 JS 引擎。

## 分类目录

```js
async getCategories() {
  return [
    {title: "推荐", items: [
      {title: "排行", target: {kind: "ranking"}},
    ]},
    {title: "主题", items: [
      {title: "全部", target: {kind: "all"}},
      {title: "冒险", target: {kind: "tag", id: "adventure"}},
    ]},
  ];
}
```

- 可返回静态目录，也可在 hook 内请求网站动态生成；返回 `[]` 表示暂无分类。
- 分组 `title`、入口 `title` 必须为非空字符串，`items` 必须为数组，`target` 必须为 JSON 对象。
- 应用按 source 切换，按返回顺序展示分组与文字入口，不自动混入 `explore` 栏目。
- 点击入口进入独立漫画列表；`target` 原样交给 `getList`，初始 `page:1`、`filters:{}`。
- 分类目录不提供手动刷新；设置确认后自动失效，返回分类页时重新加载。缺少 hook 的 source 显示空状态。
- 分类结果列表的筛选控件由 `listFilters` 声明；选择按 source 单独保存，与搜索、探索独立。
- 不依赖 `getCategories` 留下的内存状态；单独调用 `getList` 也必须有效。

## 搜索选项

在 `defineSource` 中声明可选的 `searchFilters`，需要实现 `search`：

```js
searchFilters: [
  {key: "field", type: "dropdown", label: "搜索选项", default: "all",
   options: [
     {value: "all", label: "全部"},
     {value: "title", label: "名称"},
     {value: "author", label: "作者"},
   ]},
  {key: "order", type: "dropdown", label: "排序",
   options: [{value: "asc", label: "升序"}, {value: "desc", label: "降序"}]},
],
```

- 每项为一个有标题的单选组，按声明顺序显示；当前只支持 `dropdown`，入口页呈现为按钮而非下拉框。
- `key` 唯一且稳定，`label` 非空，`options` 非空且 `value` 为唯一非空字符串。`default` 如声明必须匹配选项；`enabled:false` 禁用该组交互。
- 用户选择按 source 在本地保存；首次使用采用默认值，无默认值则不选中，`filters` 省略该 key。
- 更新 source 后，已移除的 key 或 value 不会传入请求，无效选择回落到新默认值。
- 搜索收到 `{query,page,filters}`，其中 `filters` 为 `{[key]: value}`；同一次搜索的分页、刷新和重试使用同一份选项快照。
- 切换 source 保留关键词和各自选项，不自动搜索；历史仅保存关键词，点击时使用当前 source 和选项。
- source 在应用设置中拖动排序，搜索入口沿用顺序，只展示已启用且支持搜索的 source。

## 列表筛选

在 `defineSource` 中声明可选的 `listFilters`，需要实现 `getList`。格式与 `searchFilters` 相同，只支持 `dropdown` 单选组。

```js
listFilters: [
  {key: "sort", type: "dropdown", label: "排序", default: "new",
   options: [{value: "new", label: "最新"}, {value: "popular", label: "热门"}]},
],
```

- 探索与分类结果列表通过「筛选与排序」面板编辑，点击「应用」才生效，并从第一页重新请求。
- 探索按栏目保存选择，分类结果按 source 保存；两者与搜索选项互不影响。
- `explore[].filters` 如声明则覆盖该栏目的 `listFilters`。已有的 switch/textfield 默认值仍会传入，面板当前只展示 dropdown。
- 分页、刷新、重试使用同一份筛选快照；移除的 key/value 不会传给 source，回落到新默认值。
- 布尔条件可声明为字符串值 `"true"` / `"false"` 的单选组，由 source 转换成站点参数。

## 声明式栏目与设置

```js
defineSource({
  explore: [ // 可选；需要实现 getList；与分类目录独立。
    {id: "latest", title: "Latest", target: {kind: "latest"}, filters: [
      {key: "sort", type: "dropdown", label: "Sort", default: "new",
       options: [{value: "new", label: "Newest"}]},
    ]},
  ],
  settings: [
    {key: "cdn", type: "dropdown", label: "CDN", default: "a",
     options: [{value: "a", label: "Default"}]},
    {key: "hq", type: "switch", label: "Quality", default: true},
    {key: "token", type: "textfield", label: "Token", secret: true},
    {key: "login", type: "button", label: "Login"},
    {key: "status", type: "text", label: "Account", value: "Guest"},
  ],
  // 每项 key 唯一且稳定；不要在版本间复用 key 来改变类型/secret 属性。
  // label 必需；enabled:false 可禁用交互。
  // dropdown value 为非空字符串；secret 仅用于 textfield。
  // 设置描述不入库；仅保存用户修改的值，未设置时使用 default。
  // getSettings 可动态返回项目，操作后宿主重新读取。
  async onAction({key}) {
    // key 为按钮 key。使用正式会话，Cookie、state、secrets 写入立即持久化。
    // 可实现登录、退出登录或可选的测试连接；测试连接应保持远端只读。
  },
  async onSettingChanged({key,value}) {
    // 当前设置项已经保存；抛错不会回滚。
    // 探索和分类由宿主统一失效，无需 hook 主动刷新。
  },
  // ...必需的四个内容 hooks
});
```

- 设置逐项生效，没有草稿或全局确认。textfield 平时显示当前值，点击编辑后弹窗输入、确认保存；switch/dropdown 选择后立即保存。
- secret 文本仅显示「已设置 / 未设置」，编辑时不回显旧值，确认空字符串可清除。
- 设置按钮在正式 runtime 中运行，读取已经保存的设置，写入 Cookie、state、secrets 无需额外确认。操作返回的 `message` 用于展示结果。测试连接完全可选，不是设置保存的前置条件。
- 每次设置保存或按钮操作结束后，宿主使该 source 浏览缓存失效，并重新读取动态设置。返回内容页时重新加载；后续 hook/操作失败不回滚已保存的值或凭据。
- 修改服务器地址、CDN 等设置是否清理既有凭据，由 source 的 `onSettingChanged` 判断，宿主不自动清理。

## 宿主能力

下列方法全部返回 Promise；配置、私有状态、凭据和 Cookie 均按 source 隔离。

```js
const response = await oho.http.request({
  url: "https://example.org/api",
  method: "POST", // 默认 GET；支持 GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS
  headers: {Referer: "https://example.org/"},
  body: {query: "demo"}, // 可选；JSON 对象、字符串或 Uint8Array
  responseType: "json", // text（默认）/json/bytes
});
// => {status, url, headers: {"content-type":["..."]}, body}
// body：string / JSON / Uint8Array。4xx/5xx 不自动抛错，由 source 判断。
// 仅 HTTP(S)，禁止 URL 内嵌账号密码；Cookie 自动管理。
// 最多 5 次重定向；跨 origin 移除 Authorization/Cookie 等敏感头。
// 单次请求体及 text/json 响应最多 8 MiB；bytes 响应最多 64 MiB。
// 并发最多 8；总请求时限 25 秒。

const nodes = await oho.html.select("<a href='/42'>Title</a>", "a");
// => [{text:"Title", html:"Title", attributes:{href:"/42"}}]
// CSS selector；最多 10000 项；不是可变 DOM。

await oho.settings.get("cdn");       // 用户设置或默认值，只读
await oho.storage.get("cursor");     // 私有 JSON 状态；不存在返回 null
await oho.storage.set("cursor", {id: "42"});
await oho.storage.remove("cursor");
await oho.secrets.set("token", "secret"); // 安全存储；同样支持 get/remove
// key 最长 128 字符；单值最多 256 KiB；set(key,null) 等价于 remove。

await oho.cookies.get("https://example.org/");
// => [{name,value,domain?,path,secure,httpOnly,expires?}]
await oho.cookies.set("https://example.org/", [
  {name:"session", value:"...", path:"/", secure:true, httpOnly:true},
]); // domain 必须匹配 URL；expires 为 ISO 日期字符串
await oho.cookies.clear();
await oho.log("Diagnostic message"); // 不输出密码、token、Cookie
```

### 临时 WebView 登录与验证（Android / iOS）

```js
const auth = await oho.webview.open({
  url: "https://example.org/login",
  title: "Login", // 可选
  // 可选的同步 JavaScript 函数体，在当前主页面执行。
  // 页面加载后及每秒检查：null 表示继续等待，JSON 对象表示完成。
  completionScript: `
    const token = localStorage.getItem("access_token");
    return token ? {token} : null;
  `,
});
// => {url, result: {token: "..."}, cookies: [{url,name,value,domain?,path?,
//      secure?,httpOnly?,expires?}], userAgent: "..."}
// auth.result 是脚本返回值；未提供 completionScript 时为 null。
await oho.secrets.set("accessToken", auth.result.token);
// Cookie 不会自动导入请求层，按网站需要选择后保存：
const target = "https://example.org/login";
await oho.cookies.set(target, auth.cookies.filter(cookie => cookie.url === target));
```

- 每次都是空白临时会话，不导入 source Cookie，不共享外部浏览器登录态；完成、取消或源关闭后销毁窗口并清理网页 Cookie、缓存与存储。不会保存网页会话，后续 API 请求使用 source 自行持久化的凭据。
- `completionScript` 是函数体，不是函数声明；不支持 Promise。只接受 null/undefined 或 JSON 对象。脚本结果、Cookie 等完整返回数据最多 256 KiB；脚本与参数合计最多 256 KiB。
- 未提供脚本时，用户点击「完成」返回 Cookie 等结果；提供脚本时，「完成」会再检查脚本，返回 null 则继续等待。source 必须自行验证凭据是否有效，再写入 Cookie 存储或 secrets；宿主不宣称网站已登录成功。
- Cookie 通过原生存储读取，包含 HttpOnly Cookie 的值。`url` 是读取该 Cookie 所用的网址，默认采集初始网址、访问过的主页面及这些站点根路径；同一 Cookie 可能出现在多个 URL 下。当前稳定插件实现下，Android 返回 url/name/value，iOS 另含 domain/path；secure/httpOnly/expires 等属性不提供，缺失不表示 false。source 应按网站约定补充属性（例如 HTTPS 登录 Cookie 的 secure:true 和已知 path），避免扩大凭据使用范围。
- 窗口显示当前域名，提供网页后退、刷新、关闭和完成；允许 HTTP(S) 跳转，不接受 URL 内嵌账号密码、其他协议、文件访问或网页原生权限。没有域名白名单配置，脚本在当前主页面执行；只导入可信 source，不记录凭据日志。
- 用户关闭（包括系统返回）抛 `cancelled`，不返回认证结果；禁用、卸载 source 或应用依赖关闭也会取消交互。同一时刻只允许一个窗口，其他调用返回 `busy`。
- 仅前台可打开，后台调用返回 `verificationRequired`，提示回前台重试，不自动排队弹窗；已打开窗口切后台会停止完成检查，回前台继续。等待 WebView 期间暂停该 source runtime 的 hook 等待计时，完成后继续原剩余时间。
- source 可在 `onAction` 主动登录，也可在请求 hook 判断登录失效或网站验证后调用，成功后自行继续/重试；宿主不自动识别 Cloudflare、不自动重放请求。后台下载不弹窗。
- Cloudflare 等可能绑定 User-Agent、IP 或浏览器特征，返回 `userAgent` 供 source 按需要用于后续请求，但不保证所有验证都能通过或凭据可复用。不会自动破解挑战。

### 预留能力：尚未连接，当前返回 unsupported

```js
await oho.image.compose({
  bytes, width: 800, height: 1200,
  pieces: [{sx:0,sy:0,width:400,height:600,dx:400,dy:600}],
}); // 未来由宿主解码、裁切/拼接、重新编码，返回 Uint8Array。
```

## 错误与生命周期

```js
throw new oho.Error("loginRequired", "Please log in");
throw new oho.Error("verificationRequired", "Website verification required");
throw new oho.Error("notFound", "Chapter removed");
throw new oho.Error("requestFailed", "Website-specific failure"); // 普通失败
```

- 宿主错误还包括：`unsupported`、`cancelled`、`timeout`、`networkError`、`invalidData`、`limitExceeded`。
- 每个 source 独立 worker/runtime；JS heap 64 MiB，单次同步执行 2 秒，hook 总等待 30 秒（不含显式 WebView 交互等待）。
- 总等待超时关闭 runtime；后续由 `SourceCatalog.load(id)` 重建。未保存的全局状态会丢失。
- 内存限制不覆盖 Dart/网络；此机制不是绝对安全沙箱，只导入可信源。
- 禁用停止调用但保留配置；卸载删除脚本、配置、凭据、Cookie，保留收藏/历史/下载。
- 应用通过这些 hooks 接入 Explore、漫画详情和在线阅读；下载尚未接入。

## Oho 应用侧接入与测试

以下命令在 **Oho 应用仓库**运行；本仓库仅维护漫画源、模板和开发文档。

```dart
final plugin = await sourceCatalog.load(sourceId); // 业务层不创建/销毁 JS 引擎
final comic = await plugin.call('getComic', {'comicId': '42'});
if (plugin.supports('search')) {
  await plugin.call('search', {'query': 'demo', 'page': 1, 'filters': {}});
}
```

```powershell
flutter test
# 漫画源相关应用测试必须注入可跨平台运行的 fake SourceRuntime，
# 不启动真实 JS 引擎，不依赖 JSF 原生动态库。
# 本漫画源仓库的 Node.js 测试：node --test tests/*.test.cjs。
```
