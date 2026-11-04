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
| `getChapters` | `{comicId,cursor:null\|string}` | ChapterPage | chapters 模式必需，与 getChapter 成对 |
| `getChapter` | `{comicId,chapterId}` | ReadingChapter | chapters 模式必需 |
| `getGallery` | `{comicId}` | ReadingGallery，结构同 ReadingChapter | gallery 模式必需 |
| `getThumbnails` | `{comicId,cursor:null\|string}` | ThumbnailPage | 否；详情底部懒加载 |
| `resolveImage` | `{comicId,chapterId?,pageIndex,page}` | ImageRequest | 是；gallery 不传 chapterId |
| `onImageError` | `{comicId,chapterId?,pageIndex,page,request,error,attempt}` | ImageRequest 或 null | 否 |
| `search` | `{query,filters,page}`、`{query,filters,cursor}` 或 `{query,filters,seek}` | ComicPage | 否 |
| `getList` | `{target,filters,page}`、`{target,filters,cursor}` 或 `{target,filters,seek}` | ComicPage | 否 |
| `getHome` | `{target}` | `{sections: HomeSection[]}` | 否；动态分区首页 |
| `getListFilters` | `{target}` | dropdown/multiselect Setting[] | 否；有此 hook 时必须有 getList |
| `getComments` | `{comicId,page}` | CommentPage | 否；只读 |
| `getCommentReplies` | `{comicId,commentId,page}` | CommentPage | 否；只读回复，必须同时提供 getComments |
| `resolveInput` | `{input}` | `{comicId}` 或 null | 否；输入建议询问已启用且声明此 hook 的源 |
| `formatTagQuery` | `{namespace,name}` | 非空搜索字符串 | 否；仅限声明 ehtag 且实现 search 的源 |
| `getCategories` | `{}` | CategoryGroup[] | 否；实现时必须有 getList |
| `resolveCover` | `{url}` | ImageRequest | 否 |
| `transformImage` | `{bytes,context}` | Uint8Array，最终编码图片 | 否 |
| `getSettings` | `{}` | Setting[]；替代静态 settings | 否 |
| `onAction` | `{key,values}` | `null` 或 `{message?}` | 有按钮时必需 |
| `onSettingChanged` | `{key,value}` | null | 否 |
| `getFavoriteFolders` | `{}` | FavoriteFolder[] | 声明 favorites 时必需 |
| `getFavoriteComics` | `{folderId,page}`、`{folderId,cursor}` 或 `{folderId,seek}` | FavoriteComicPage | 声明 favorites 时必需 |
| `getFavoriteStates` | `{comicIds}` | FavoriteState[] | single membership 必需，其他源可选 |
| `setFavorite` | `{comicId,folderId:string\|null}` | null | single membership 必需；目标状态，不是 toggle |
| `createFavoriteFolder` | `{name}` | `{id}` | favorites.create 为 true 时必需 |
| `renameFavoriteFolder` | `{folderId,name}` | null | 文件夹支持 rename 时必需 |
| `deleteFavoriteFolder` | `{folderId}` | null | 文件夹支持 delete 时必需 |
| `addFavorite` / `removeFavorite` | `{folderId,comicIds}` | null | 文件夹支持 add / remove 时必需 |

```js
// Comic：列表为摘要；详情也使用同一结构。
{
  id: "42", title: "Title", // 必需且非空；漫画身份为 (sourceId, id)
  subtitle: "Original title", // 可选；副标题，不替代 title；可由 source 填作者等信息
  listSubtitleTagGroups: ["artist", "group"], // 可选；列表按组顺序显示译名，组内「、」、组间「 / 」连接；无匹配则隐藏
  footer: "174 likes", // 可选；列表底部纯文本，文案由 source 决定；不解释 HTML
  badge: {text: "English", tagGroup: "language"}, // 可选；右下角标识；text 必须非空，tagGroup 可省略
  rating: {value: 4.25, max: 5, count: 123}, // 可选；count 可省略，非负整数
  readingMode: "chapters", // 可选；默认使用 defineSource.readingMode
  coverUrl: "https://example.org/cover.jpg", // 可选；只存 URL，失败用默认封面
  tags: [ // 可选；作者也是 tag；不同 source 不合并
    {kind: "author", group: "作者", name: "Author", searchQuery: "artist:Author"},
    {kind: "genre", group: "题材", name: "Adventure", searchQuery: "genre:Adventure"},
    {kind: "metadata", group: "文件类型", name: "zip"}, // 详情展示，列表隐藏，不可点击导航
    {kind: "metadata", group: "更新", name: "2026-10-31"},
    {kind: "metadata", group: "浏览", name: "1.2万"},
    {kind: "metadata", group: "点赞", name: "123"},
    {kind: "category", group: "分类", name: "Adventure",
      listTarget: {kind: "category", id: "adventure"}}, // 点击进入该源 getList
  ],
  description: "...", status: "ongoing", // 可选；status 为站点状态文本
  related: [{id: "43", title: "Related", coverUrl: "https://example.org/43.jpg"}], // 详情可选
}
// 列表响应形成独立快照；详情可继承传入的列表摘要，但不能反向更新列表或其他列表上下文。
// 详情合并中字段省略：保留已有详情值或传入列表值。明确 null：清空可选字段。
// kind/name：必需的非空字符串；kind 表示语义，不决定详情页分组。
// group：可选非空字符串，由 source 自行定义显示名称，例如作者、题材、artist、parody。
// 详情页按 group 首次出现顺序分组，组内保持返回顺序；省略 group 的项目归入「标签」。
// 不同 source 的 group 不合并；宿主按组顺序分配适配主题的颜色，source 不指定颜色。
// searchQuery：可选非空字符串，由 source 提供符合站点语法的完整搜索关键词。
// 提供 searchQuery 且源支持 search 时，点击标签选择该源并立即搜索；
// 结果页搜索框显示此关键词，允许修改，并记录搜索历史。
// 宿主不从 group/name 拼接查询。不提供 searchQuery（或为 null）的标签仅展示，
// 不自动按 name 搜索。页数、文件类型等展示信息不应提供 searchQuery。
// listTarget：可选 JSON 对象，原样交给同一源 getList，使用现有分类结果页；不记录搜索历史。
// searchQuery 与 listTarget 互斥；源须实现对应 search/getList 能力。
// kind:'metadata' 专用于事实型元信息：沿用详情分组标签样式，所有列表标签区隐藏，
// 不参与作者副标题或内容标签过滤。禁止提供 searchQuery/listTarget，不能点击导航，保留长按复制。
// 作者、题材、分类等可检索内容标签不属于 metadata；缺少导航动作本身也不等于 metadata。
```

```js
// ComicPage：未声明 pagination 的 search/getList 默认页码直接寻址。
{items: [], totalPages: 10}
// 请求 page 必需，是从 1 开始的正整数。必须支持独立请求任意页，
// 不依赖先请求前序页，不得通过逐页请求来实现跳页。
// totalPages 可省略；提供时必须为正整数，表示列表总页数，不是图片数。
// 总数未知时宿主只校验正整数并尝试请求，不以空页推断总页数。
// 目标页无内容返回 items: []；站点报错则抛出相应错误，宿主如实展示。
// 仅支持游标的网站应显式声明 cursor 模式，不能伪造总页数或直接跳页。

// 仅 getList：对确定不分页的 target/filters 组合显式声明固定单页。
{items: [], singlePage: true}
// 宿主隐藏分页栏，不请求后续页；刷新仍重新请求第一页/初始游标。
// singlePage 可省略或为 false，此时保留分页栏，即使 totalPages 为 1。
// 只能基于入口本身不支持分页的事实声明，不得根据当前结果条数、
// totalPages:1 或 nextCursor:null 推断。搜索始终保留分页栏，不使用此标记。
// true 时 totalPages 可省略或为 1，nextCursor 只能省略/null；矛盾信息报契约错误。
// cursor 模式仍须返回 nextCursor:null；声明不改变方法的 page/cursor 参数模式。

// defineSource({pagination:{search:'cursor',getList:'cursor',getFavoriteComics:'cursor'}, ...})
// 各方法独立声明；不声明或声明 'page' 保持页码模式。
// cursor 模式只传 cursor（首次 null），不传 page：
{items: [], nextCursor: null} // 每批必填；末批 null，非末批非空 opaque string
// 不返回伪造 totalPages，不提供绝对页码跳转，也不得逐页补齐模拟跳页。
// 可选 prevCursor:null|string：官网上一批；未提供时只能返回本地已加载批次。
// nextCursor 不得重复/循环；上一批返回旧位置不属于下一批游标循环。
// 所有列表刷新都强制请求首页 cursor:null，不在当前位置刷新。
// cursor 需绑定 query/filters/target/folder/domain/account，验证其中的 URL 与参数，
// 只允许预期只读路径，不得接受任意 URL、跨域 Cookie 泄露或写 endpoint。

// 可选通用定位能力：仍是 cursor 模式，不增加源专用 hook 或分页栏分支。
// search/getList/getFavoriteComics 均可按本次列表结果声明；不是源级全局开关。
{
  items: [], nextCursor: "next-token", prevCursor: "previous-token",
  position: "opaque-current-position",
  seek: {
    directions: [
      {id: "newer", label: "跳向更新"},
      {id: "older", label: "跳向更早"}
    ],
    types: [
      {kind: "timeOffset", units: ["day", "week", "month", "year"], directions: ["newer", "older"]},
      {kind: "date", directions: ["newer", "older"]},
      {kind: "identifier", label: "GID", format: "digits", directions: ["newer", "older"]}
    ]
  }
}
// position：同一列表上下文内稳定且唯一的不透明位置标识；无需是页码或 URL。
// 提供 seek 时必需 position。宿主不解析 position/cursor/direction ID。
// directions/types 均非空且 ID/kind 唯一；各类型必须声明非空 directions 子集。
// label 可覆盖类型名称；identifier 的 format 可省略（任意非空字符串）或为 digits。
// units 仅 timeOffset 使用，必须是 day/week/month/year 的非空、不重复子集。
// 未提供 seek 则没有定位入口；边界可只提供可用方向。singlePage:true 不得提供定位。
// 页码模式不得返回 position/prevCursor/seek；不为其他源模拟网站没有的能力。

// 定位请求：复用原列表 hook，保留 query/filters/target/folderId 上下文。
// seek 与 page/cursor 字段互斥，即使 cursor:null 也不能同时传入。
{query: "example", filters: {}, seek: {
  anchor: "opaque-current-position", kind: "timeOffset", value: 1,
  unit: "day", direction: "older"
}}
// timeOffset.value 为正整数；date.value 为有效 YYYY-MM-DD；
// identifier.value 为非空字符串，digits 时仅允许 ASCII 数字；后两者不得传 unit。
// direction 必须属于当前类型声明的 directions。源仍须校验锚点上下文及全部输入。
// 网站 jump/seek/ID 参数、日期边界、方向和锚点换算完全由源实现。
// 返回相同 ComicPage/FavoriteComicPage，不返回绝对页码或伪造总数。
// 宿主显示“跳转”并按声明生成类型、单位及方向控件，不硬编码源名或 GID。
// 定位成功仅替换当前导航序列，不删除旧位置的缓存；失败保留原结果，可重试。
// 缓存隔离源版本/设置及完整列表上下文，按请求和 position 保存至 app 会话结束。
// 不为定位缓存设置 TTL 或页数淘汰；刷新更新首页缓存，其他位置缓存继续保留。
// 反向相同偏移不代表同一位置，宿主不得推算或伪造这种缓存命中。

// ChapterPage：getChapters 始终使用游标分页，与列表 pagination 声明无关。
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
// retryContext: 任意有限 JSON，可选；随本次请求原样传给 onImageError。
// 不要长期缓存最终 URL；短缓存 key/batch 应有边界、过期和账号/域名作用域。
// 封面不持久缓存，source 卸载或请求失败时允许显示默认封面。
```

## Gallery、缩略图与图片恢复

`defineSource.readingMode` 默认 `'chapters'`；声明 `'gallery'` 时只要求 getComic/getGallery/resolveImage，不需要伪造章节。章节 hooks 若仍提供必须成对。Comic 可覆盖模式，但必须提供对应 hooks。gallery 的 getGallery({comicId}) 返回 `{title,pages:[{id,...任意JSON}]}`，一次返回全集顺序，不分页。comicId 必须足以在 runtime 重启后独立重建；不能依赖之前的目录或内存 key，也不能为了生成 page descriptors 逐页访问所有图片页。阅读器按数组顺序读取，pageIndex 为0起始，resolveImage 不带 chapterId。

```js
// 可选 getThumbnails，首次 cursor:null，按真实缩略图分页：
{items:[{id:'thumb-1',pageIndex:0, // 稳定唯一 ID、真实原页索引
  // chapters 模式必需 chapterId；gallery 必须省略。
  image:{url:'https://example.org/sprite.jpg',headers:{Referer:'https://example.org/'},
    crop:{x:100,y:0,width:100,height:150}}}],nextCursor:null}
```

- 独立缩略图不提供 crop；sprite 坐标从左上起，x/y 为非负整数、width/height 为正整数，必须在原图范围内。CSS 负 background-position 要取反，不能把裁切参数伪装成 URL 后缀。
- 详情页底部按需加载，可重试失败批次；点击 target 进入对应 chapterId/pageIndex。索引不能在每批重新从0开始，也不能以正文图冒充缩略图。未实现 hook 时不生成替代缩略图；当前不提供 reader 缩略图面板。
- 宿主校验目标和重复 ID/cursor；详情路由拥有有界 sprite transport/解码缓存。缩略图图片请求共用 source Cookie/headers，不触发正文 onImageError；crop 由宿主裁切。不要求离线下载缩略图，也不使在线缩略图成为离线阅读前置条件。
- 在线阅读与下载统一走 resolveImage，离线阅读使用已下载正文。下载全部 gallery 时使用同一完整页面顺序，不创建网站伪章节。源不应依赖临时 URL 在离线时仍有效。
- 已有已发布下载时，源禁用、卸载或详情请求失败可使用应用侧元数据快照；详情明确提示快照及原源错误，不表示实时源详情。离线章节目录整体使用已下载可读单元，不与部分网络目录拼接；恢复仍在本地的历史章节及页码，历史章节未下载时从本地首章开始。正常在线详情仍使用源完整章节目录，不因部分下载隐藏未下载章节。离线缩略图由本地正文读取，不调用 resolveImage/getThumbnails；本地导入流程不变。offline/sourceError 是应用侧状态，不属于 source JSON 契约。
- onImageError 接收原 page、失败 request（含 retryContext）、error 与1起始 attempt；只在正文网络/超时或5xx等可恢复传输错误时自动调用，最多3次替代。普通4xx、权限/额度错误不自动重试；源的解析或恢复 hook 错误直接展示。返回 null 停止，返回新的 ImageRequest 再取图；不得盲重放账号写操作。源需要自行检查普通 HTTP 请求的4xx/5xx和API业务错误，不把额度占位图当正文。

## 元数据快照与 EHTag 翻译

- title、coverUrl、subtitle、listSubtitleTagGroups、footer、badge、rating、readingMode 与 tags 属于当前上下文的 Comic 快照。每个列表保存自己的完整摘要，不按漫画身份从其他列表或详情缓存覆盖。列表摘要单向传入详情；加载详情不改写已有列表。收藏、历史、稍后阅读及下载保存各自业务操作时的快照；收藏状态、下载状态和阅读进度仍独立同步。显式刷新信息可替换持久业务快照，但不改写源浏览列表。rating.value/max 为有限数值，max>0、0<=value<=max，count 若有为非负整数；不从星图猜测评价人数。省略字段保留已有值，null 清空可选元数据；详情更新同样遵守此规则。
- 纵向漫画行统一为封面及收藏/阅读进度角标、标题、副标题、标签、星级、底部文本与右下角标识。副标题默认使用 subtitle，不自动从作者标签补齐；声明 listSubtitleTagGroups 时，所有列表按声明的组顺序显示标签译名（未命中或关闭翻译则用原文），组内以「、」、非空组之间以「 / 」连接，无匹配则隐藏且不回退 subtitle；列表标签区隐藏这些组，详情仍保留完整标签。详情副标题仍用 subtitle，完整换行且支持文本选择。listSubtitleTagGroups 为可选字符串数组，每项非空且不重复，空数组隐藏列表副标题，null 恢复默认。标签保留 source 顺序，按剩余空间显示一至两行。标题固定 14px、1.2 行高，列表标签固定 11px，仍遵循系统文字缩放；一行标签仍放不下时条目增高。缺失分区隐藏，不额外请求详情补齐。
- 搜索、分类和探索列表中，提供 rating 即启用五颗星，按 value/max×5 连续填充（可显示部分星），无 rating 时隐藏；不显示数值或评价人数。星级位于标签下方、footer 上方。详情和横向推荐不改变评分样式，收藏/历史/本地/稍后阅读/下载任务不显示星级。
- Source 浏览列表使用 footer 及 badge；badge 为 `{text,tagGroup?}`，text 和非 null 的 tagGroup 都须为非空字符串。不提供 badge 时右下角隐藏，不自动显示源名。显示 badge 时仅从该列表标签区隐藏 group 等于 tagGroup 的标签，完整 tags、详情及搜索能力不变。应用不从语言等标签自动推导 badge。例如 EH 用语言作 badge，详情仍保留语言标签。
- 收藏底部改为收藏日期与来源标识，历史/本地/稍后阅读只显示来源标识，下载任务为任务状态与来源标识；这些页面覆盖 source badge，不使用其标签去重规则。footer、badge 可省略/null，省略保留快照、null 清空；仅为展示信息，不提供点赞等动作。
- 声明 `tagSystem:'ehtag'` 且实现 `search` 的源自动获得本地 EhTag 搜索建议，复用应用词典，支持英文前缀与中文译名匹配。选中只替换光标所在词，不提交搜索；保留前文、后文及排除前缀。默认插入 `namespace:name`，含空格的 name 使用双引号。站点语法不同可实现 `formatTagQuery({namespace,name})`，返回单个完整搜索词；例如 Hitomi 将 parody 映射为 series、空格改为下划线。词典与建议由应用管理，源不下载词典、不增加设置项。无词典时不显示标签建议，作品直达建议独立保留。
- 兼容源声明 `tagSystem:'ehtag'`，每条兼容标签另附 `translation:{namespace:'female',name:'big breasts'}`。这是**原始英文数据身份**，与展示用 kind/group/name 独立；缺失身份或未命中时显示原文。不要将分类、上传者、页数随便归为 female，不要中文化 namespace/name。站点不区分性别的普通内容标签可声明 `translation:{namespace:'tag',name:'glasses'}`；宿主在 female/male/mixed/other 中按原文名称精确匹配，仅当命中的译名一致时翻译，冲突或未命中保留原文，不匹配作者、角色等命名空间。分类只有与词典 reclass 词条身份完全匹配时才能声明 translation。
- 翻译只改变宿主展示，不改 tag 原文、searchQuery、分组身份或持久快照；searchQuery 仍由源提供站点 namespace+quoted tag 完整语法。namespace 一致且每项都有身份时，宿主才可翻译 group 行名。源不下载词典。
- 宿主管理 EhTagTranslation/Database 离线纯文本译名。主要许可为 CC BY-NC-SA 3.0 中国大陆，部分词条另有来源许可；须保留数据库/贡献者署名、原许可链接与修改说明，不能声称数据库为 Oho 所有，不得将其用于未获许可的商业用途。来源：https://github.com/EhTagTranslation/Database ，许可：https://github.com/EhTagTranslation/Database/blob/master/LICENSE.md 。不包含释义图片或链接，不执行词典 HTML。
- 标签翻译默认启用；首次无缓存的初始化可使用任意网络，后续自动检查仅前台 Wi-Fi、每周至多一次 HTTP 尝试（失败也节流），Wi-Fi 探测有独立节流。用户可关闭或手动更新；下载/校验失败继续使用已有缓存或原文，不阻塞阅读。更新校验并原子替换缓存，关闭/退出前台遵守取消策略，不让源脚本发起后台词典更新。

## 动态推荐、只读评论与输入直达

```js
// 在 explore 声明首页入口，target 原样传入 getHome。
explore: [{id: "home", title: "推荐", target: {kind: "home"}}],
async getHome({target}) {
  return {sections: [
    {id: "recommend", title: "为你推荐", comics: [{id: "42", title: "Title"}],
     more: {kind: "category", id: "recommend"}},
    {id: "latest", title: "最近更新", comics: []},
  ]};
}
// HomeSection.id 在本次首页内唯一且稳定，title 非空，comics 是摘要数组。
// more 可省略/null；提供时为 getList 使用的 JSON target，不是 URL。
// 没有 getHome 的 source 保留简单 getList 列表；ExploreService.getHome
// 提供首屏列表的单分区适配，既有 getPage 行为不变。

async getListFilters({target}) {
  // 例如按 category 的类型、周期返回选项；不得依赖先请求 getCategories。
  return [{key: "period", type: "dropdown", label: "周期", default: "week",
    options: [{value: "week", label: "本周"}, {value: "month", label: "本月"}]}];
}
// 实现时替代该 target 的静态 listFilters / explore[].filters；[] 表示无筛选。
// 不实现则继续使用静态声明。声明不持久缓存：入口/刷新重新加载。
// 应用必须用当前返回的 key/options 验证保存的选择，不可沿用旧选项；
// 无效值回落到当前 default，无默认值则省略该 key。有效用户选择保留。
// UI 默认按 source + 栏目/target 隔离选择；filterScope:'source' 时同源共享。
// 分页使用同一份选项快照。
// 应用侧 ExploreService.getFilters(entry,target:...) / CategoryService.getFilters(entry)
// 加载声明；getPage/getTargetPage 的可选 filterGroups 参数接收该快照，
// 并用 sourceFilterValues(groups,choices) 校验。省略 filterGroups 则每次重新加载。
// 刷新/重新进入时必须重载声明，不能复用上一次列表的 filterGroups。
// 设置、按钮动作和替换源沿用 revision 失效；动态首页无独立持久缓存。
// 可选 defineSource({filterScope:'source', ...})：搜索、分类及所有探索栏目
// 按 source 共用筛选选择；相同 key 必须具有一致的值语义。省略或 'page'
// 保持默认的页面/target 隔离。各页面仍按当前筛选声明验证值，保留其他页面的 key。
// 修改共享选择后，已打开的相关列表重置分页并使用新值；结果缓存仍按 target、
// 筛选值及 cursor 隔离。共享值由宿主持久化，不要求 source 自行读写 storage。
// 网络收藏没有 filters 参数，不应用此声明；与源设置、页面显示设置也无关。

async getComments({comicId, page}) {
  return {items: [{id: "comment-1", author: "Reader", content: "Plain text",
    createdAt: "2026-10-31T00:00:00Z", timeText: "站点原始时间", avatarUrl: "https://example.org/avatar.jpg",
    replyCount: 2}],
    totalPages: 1};
}
// page 从 1 开始，支持任意页直接寻址；totalPages 必填正整数，空页至少1。
// id 在当前页唯一，尽量采用稳定服务端 ID；author/content 为非空纯文本。
// createdAt、timeText、avatarUrl 可省略/null；createdAt 必须带时区，avatarUrl 为 HTTP(S)。
// timeText 为非空纯展示文本，保留无法确定时区的站点日期，不猜测转换。
// UI 优先格式化 createdAt，否则显示 timeText。
// source 负责把 HTML 转为文本；宿主不解释 HTML、不加载内嵌资源、不发送评论。
// replyCount 可选非负整数，省略为0；同时声明 getCommentReplies 时才显示回复入口。
// getCommentReplies({comicId,commentId,page}) 返回相同 CommentPage，commentId 为父评论 ID。
// 评论和回复均沿用无限滚动分页；回复页顶部保留原评论。不提供发送、点赞等写入能力。

async resolveInput({input}) {
  // 仅该站点支持时才解释数字；无需联网或提前获取作品详情。
  const match = /^(?:jm)?([0-9]+)$/i.exec(input.trim());
  return match ? {comicId: match[1]} : null;
}
// 以上数字/jm 只是解析示例，不是所有 source 的默认行为。
// 搜索首页和结果页将去除首尾空白后的非空输入交由 hook 匹配。
// 例如 JM 源接受纯数字和不区分大小写的 jm 前缀；宿主不写死源特定规则。
// 输入变化时保留已显示的建议层，匹配结果更新后替换建议，不匹配时关闭。
// 删除不匹配字符恢复匹配后再次显示；待匹配期间不允许点击旧 ID。
// 宿主询问所有已启用且声明 resolveInput 的源，不受当前搜索源限制；
// 每个非 null 结果显示一条带源名称和 ID 的跳转建议，不提前请求 getComic。
// 返回 source-local comicId，sourceId 由被询问的源决定，不允许 hook 指向其他源。
// 点击建议进入该源的作品详情，由详情页请求 getComic；失败明确提示，不回退搜索。
// 点击建议不写搜索历史；按回车始终执行当前源的普通 search 并正常记录历史，
// 不再由 resolveInput 拦截搜索提交。
```

更新、浏览、点赞等展示信息由 source 放入 kind:'metadata' 的 tags，使用对应 group；宿主不识别专用统计字段或硬编码文案。
详情 related 仅按需加载，不新增持久化缓存。
字段省略保留旧详情值，明确 null 清空；related:null 清空为 []。相关漫画身份属于同一 source。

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
- capabilities 可选，仅允许 rename/delete/add/remove；每项必须实现对应 hook（single 模式 add/remove 使用 setFavorite）。动态分类可只读成员，仅开放重命名和删除。
- 网络收藏按 source 返回的服务端顺序展示，宿主不在本地重排、筛选或搜索。不声明 sorts、reorder、reorderFolders 或相应排序 hooks，宿主也不传入 sort/filter/query 参数。网站支持的收藏排序可声明为普通 source dropdown 设置，由 `getFavoriteComics` 读取并传入网站接口；设置变更后宿主递增 source revision，使收藏分页缓存失效并从第一页重新读取。例如 JM 的 `favoriteOrder` 为 `mr`（添加时间，默认）或 `mp`（更新时间），传入 `/favorite` 的 `o` 参数，不能复用搜索排序的标签含义。
- FavoriteComicPage 使用 ComicPage 漫画结构。默认 page 模式从1直接寻址，**totalPages 必需且至少为1**，空收藏返回 items:[]、totalPages:1；仅读取请求页。声明 `pagination.getFavoriteComics:'cursor'` 则首次 cursor:null，返回 `{items,nextCursor}`，不传 page、不要求或伪造 totalPages；UI 只按已取得的 cursor 前进并回看已加载批次，不能按页码跳转。
- 漫画可额外提供 addedAt（ISO 日期时间）；使用真实服务端日期，不捏造缺失值。LANraragi 使用漫画的 date_added 标签日期，而非不存在的分类成员加入日期。
- 多夹模式变更操作成功后返回，失败抛错，不吞掉网站错误；addFavorite/removeFavorite 应幂等。批量变更可能部分成功，不声称跨网站事务回滚。单夹模式使用下面的安全目标状态契约，不把远程 toggle 当幂等操作。
- 宿主的“转换为本地”读取整个网络收藏夹后，单次事务复制到新建或已有本地文件夹。按 (sourceId,id) 去重，使用复制时间，不改变远端，不保留持续同步关系；读取失败或取消不落地半成品。
- 详情页收藏入口允许选择本地或网络目标；能力不支持的操作不显示。测试注入 fake SourceRuntime，不启动真实 JS 引擎。


### 单册单夹与精确状态

```js
favorites: {folders: true, membership: "single", create: false},
// membership 省略或 "multiple" 保留现有多夹行为。
async getFavoriteStates({comicIds}) {
  return [
    {comicId: "42", isFavorited: true, folderIds: null},
    {comicId: "43", isFavorited: false, folderIds: []},
    {comicId: "44", isFavorited: null, folderIds: null},
  ];
}
async setFavorite({comicId, folderId}) {
  // folderId:string = 收藏/移至该夹；null = 独立取消网络收藏。
  // 实现下面安全语义；成功返回 null，失败抛错。
}
```

- `isFavorited` 必填 `true/false/null`，null 是 unknown，绝不能当 false。
- `folderIds` 省略/null 表示归属未知，不能当 []，也不能据此预选任何文件夹；[] 表示已知没有归属。成员状态与夹归属是两个独立维度，已收藏但归属未知完全有效。false 不能同时有非空 folderIds；unknown 不能声称非空归属。
- 返回状态 ID 唯一且只能来自请求；请求最多 200 个唯一非空 ID。应用的 NetworkFavorites.states 将其分为每次最多4册的串行 hook 调用，避免每册读取站点详情时整个200册批次耗尽单 hook 30秒预算；source 内应限制4并发，失败后 drain 已开始的请求再抛错，不遗留后台任务。缺少某个 ID 的结果由 NetworkFavorites 补为 `{isFavorited:null,folderIds:null}`。single 的已知 folderIds 最多一个。宿主不得遍历全部文件夹推断归属。
- single 必须实现 getFavoriteStates、setFavorite，并声明每个文件夹的可写能力。文件夹 `id:"0"` 没有固有含义；“全部”等聚合夹不声明 add，宿主不能将其作为普通可写夹。
- 打开选择页先查所选册，unknown 不预选；已收藏但夹未知明确显示。single UI 只选一个目标。已收藏显示“移至此文件夹”，未收藏显示“收藏到此文件夹”，并提供独立取消收藏。
- **source 的 setFavorite 必须在写前再次读取最新状态**。unknown 不写，抛 `stateUnknown`。toggle+move 站点：未收藏才 toggle 添加后 move，已收藏只 move，移除仅已收藏时 toggle。显式赋值站点（EH）：向目标夹明确赋值，已收藏可直接移动；null 使用独立删除值，不能用 toggle 猜测。已在目标夹/已未收藏则无操作成功；写后按 endpoint 明确信号或重新读取当前册确认，HTTP200及任意HTML不能证明成功。
- toggle 超时/网络结果不明后重新读取状态，禁止盲重放。确认达到目标成员状态后才继续；仍 unknown 抛 `outcomeUnknown`。move 结果未知也抛 `outcomeUnknown`，不盲重试、不遍历文件夹查归属。明确的服务端拒绝与结果未知必须区分；空对象或任意消息文本不等于写成功，按 endpoint 确认成功字段。
- JM 在发送 toggle/move 前持久化不确定标记，按 uid+comicId 隔离。move 未确认会跨 runtime 锁定该册添加/移动，独立取消仍可用，但失败的取消不能擦除原 move 锁。用户在网站核对后，可在源设置输入漫画编号并确认解除锁定；重新进入选择页后再操作。不会自动重放 move 或遍历收藏夹核对。
- JM 自动签到的尝试日期、完成日期、结果按 uid 隔离，单日自动失败不重复刷，允许人工重试；自动请求使用短 HTTP deadline，不影响已经成功的内容读取，不重放原读写。
- JM 登录成功后将 username/password/已确认 uid 保存到 secrets，不保存为设置。只读请求收到明确「请先登录会员」的 HTTP401 时，共用一次自动重登并最多重试该读取一次；任意其他401不推断为登录过期。重登核对 uid，不得切换账号。注销或凭据变更清除 Cookie/uid/凭据并使旧重登失效；收藏、文件夹、签到写入及其写前/核对读取不触发自动重登或整段重放。源更新前没有保存重登凭据的会话需先注销并手动登录一次。
- NetworkFavorites.set 对同一 `(sourceId,comicId)` 的调用跨包装实例串行；只调用 hook 一次，不实现 toggle、全请求重放或自动重试。source 可另做同册串行，不能声称与其他客户端的并发修改绝对原子。
- 独立取消必须有相应 `remove` capability；不能因为 single 或 setFavorite 存在就把只读容器当成可取消。成功写入另一目标后，同册其他目标的旧 success 回执失效，unknown 回执仍谨慎保留。
- 成功后 UI 重新读状态；失败/结果未知不得标记已保存，也不应把同一请求自动重试。重新操作必须重新读取最新状态。批量操作逐册执行，可能部分完成。
- `NetworkFavorites.states(ids)` 提供精确状态（无 hook 时全部 unknown）；`singleMembership` 和 `canReadStates` 供 UI 分支；`set(id,folder:folder)` 设置目标，`set(id)` 取消。现有多夹 add/remove hooks 保持不变。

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
- 分类结果列表优先使用 `getListFilters({target})`，否则使用 `listFilters`；选择按 source + target 保存，与搜索、探索独立。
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

- 每项为有标题的选项组，按声明顺序显示；`dropdown` 为单选，`multiselect` 为多选。入口页呈现为按钮而非下拉框。多选 `default:["value",...]` 必须是有效且不重复的字符串数组，`[]` 表示明确全不选，不等于无值或默认全选。
- `key` 唯一且稳定，`label` 非空，`options` 非空且 `value` 为唯一非空字符串。`dropdown.default` 如声明必须是匹配选项的字符串；`enabled:false` 禁用该组交互。
- 用户选择按 source 在本地保存；首次使用采用默认值，无默认值则不选中，`filters` 省略该 key。
- 更新 source 后，已移除的 key 或 value 不会传入请求，无效选择回落到新默认值。
- 搜索收到 `{query,page,filters}` 或声明 cursor 模式后的 `{query,cursor,filters}`。`filters` 中 dropdown 值为 string，多选值为 string[]，不是 JSON 编码字符串；`"0"` 是有效单选值。分页、刷新和重试使用同一份选项快照。
- 切换 source 保留关键词和各自选项，不自动搜索；历史仅保存关键词，点击时使用当前 source 和选项。
- source 在应用设置中拖动排序，搜索入口沿用顺序，只展示已启用且支持搜索的 source。

## 列表筛选

在 `defineSource` 中声明可选的 `listFilters`，需要实现 `getList`。格式与 `searchFilters` 相同，支持 `dropdown` 单选与 `multiselect` 多选组。

```js
listFilters: [
  {key: "sort", type: "dropdown", label: "排序", default: "new",
   options: [{value: "new", label: "最新"}, {value: "popular", label: "热门"}]},
],
```

- 探索与分类结果列表通过「筛选与排序」面板编辑，点击「应用」才生效，并从第一页重新请求。
- 探索按栏目保存选择，分类结果及首页“更多”按 source + target 保存；两者与搜索选项互不影响。
- `explore[].filters` 如声明则覆盖该栏目的 `listFilters`。已有的 switch/textfield 默认值仍会传入，面板展示 dropdown 与 multiselect。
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
  // ...当前 readingMode 所需的内容 hooks
});
```

- 设置在漫画源列表内展开，普通项采用左侧标签、右侧控件；switch/dropdown 选择后立即保存，普通 textfield 通过编辑弹窗保存。没有全局确认。
- textfield 可声明 `address:{allowPath:false}`，由宿主统一离线解析服务器地址；`allowPath` 省略为 false，true 允许部署路径。裸主机名自动补 HTTPS，显式 HTTP(S) 保留，支持端口、IPv4、IPv6 和 localhost；整理首尾空白、默认端口及末尾斜线。拒绝空输入、无效主机/端口、其他协议、内嵌凭据、查询、片段、反斜线、路径穿越及不允许的部署路径；不静默删除这些内容。只可用于非 secret textfield，不用于连通性测试。编辑弹窗在保存前显示格式错误，无效输入不落库。保存、`onSettingChanged.value` 和 `oho.settings.get` 使用同一规范化地址；非空 default 也按同一规则读取，空 default 保留为未配置状态。站点特有约束（例如 LANraragi 地址不能以 `/api` 结尾）仍由源处理。源不再自行给地址设置补协议；此规则不适用于任意站内链接或图片 URL。
- button 默认是可点击的「标签 + 图标」行，不附加「执行」文案。可选 `icon` 为 `refresh/check/login/logout/play`，未声明时显示前进图标；可选 `actionLabel` 为右侧胶囊按钮的短文案，例如 `{key:'refresh',type:'button',label:'刷新域名列表',actionLabel:'刷新'}`。`actionLabel` 不用于账户角色按钮。
- 账户入口用 button 的 `role:'login'` 声明，必须提供布尔 `loggedIn`，可选 `form` 是本次 `settings` 中的 key 数组。例如：
  ```js
  {key:'username',type:'textfield',label:'用户名'},
  {key:'password',type:'textfield',label:'密码',secret:true},
  {key:'login',type:'button',label:'登录',role:'login',loggedIn:false,
   form:['username','password']},
  {key:'logout',type:'button',label:'注销',role:'logout'},
  ```
  每个源最多一个 login 入口；有 logout 时必须有 login。`getSettings()` 根据源保存的认证状态更新 `loggedIn`，宿主不得依据用户名、密码或 token 已填写来猜测登录成功，也不把保存的会话状态等同于远端实时验证。
- login 可选 `registerUrl:'https://example.org/register'`，只允许无内嵌凭据的 HTTP(S) URL。宿主在登录页显示「创建账号」入口，用户点击后复用源的临时 WebView 打开原 URL；不提交登录表单、不调用源 action、不导入注册页返回的 Cookie/凭据、不判定注册或登录成功。它不是普通设置。完成或关闭后回到登录页，输入保留；正常关闭不显示登录取消错误。复用现有前台限制、单窗口互斥和源禁用/卸载取消机制。
- 未登录仅显示「登录 + 登录图标」；已登录仅显示「注销 + 退出图标」。账户操作位于普通设置之后，登录过期时可先注销再登录。
- `form` 引用的项目仅在独立登录页面出现，不能重复引用，也不能引用带 role 的项目；支持 textfield、备用登录 button 和说明 text。因此 EH 可将备用 Cookie 字段及 Cookie 登录按钮放入网页登录入口的 form，而非在主设置列表平铺。
- 登录页面的所有输入初始为空，不读取或保存为设置；提交时通过 `onAction({key,values})` 的 `values` 对象传递本次表单的 textfield 值（包括空字符串，不包括禁用字段）。登录 action 与 form 内备用按钮均可接收同一份临时输入；普通动作的 `values` 为 `{}`。源只在认证成功后保留实际所需的 Cookie／凭据和状态，注销时清除。取消输入不保存；登录失败留在页面显示错误，允许重试；源的动态 `loggedIn:true` 确认后才关闭页面。没有 form 且没有 registerUrl 的登录入口直接调用源 action，可用于纯 WebView 登录；声明 registerUrl 时仍打开登录页。普通设置与按钮仍保留原有立即保存行为。
- secret 文本仅显示「已设置 / 未设置」，编辑时不回显旧值，确认空字符串可清除。
- 设置按钮在正式 runtime 中运行，普通配置读取已保存的设置，登录表单读取 `values`；写入 Cookie、state、secrets 无需额外确认。操作返回的 `message` 用于展示结果。测试连接完全可选，不是设置保存的前置条件。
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
  timeoutMs: 8000, // 可选；1..25000 整数，整个请求 deadline；默认25000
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

### 通用 crypto（非浏览器 WebCrypto）

```js
const bytes = await oho.crypto.encode("abc"); // 默认 UTF-8 => Uint8Array
const digest = await oho.crypto.md5(bytes);   // 16 个原始字节，非 hex 文本
const sha = await oho.crypto.sha256(bytes);  // 32 个原始字节，非 HMAC
const mac = await oho.crypto.hmacSha256({bytes, key: rawKey}); // 32 个原始字节；原始 Uint8Array key
const hex = await oho.crypto.decode(digest, "hex"); // 小写 hex 字符串
const raw = await oho.crypto.encode(hex, "hex");
const b64 = await oho.crypto.decode(bytes, "base64");
const same = await oho.crypto.encode(b64, "base64");
const plain = await oho.crypto.aesEcbDecrypt({bytes: ciphertext, key: rawKey,
  padding: "pkcs7"}); // Uint8Array
const text = await oho.crypto.decode(plain); // 严格 UTF-8
```

- 所有方法返回 Promise。`encode(text,encoding)` 将文本表示解析为 Uint8Array；`decode(bytes,encoding)` 将字节转为字符串。encoding 只支持 `utf8`（默认）、`hex`、`base64`。
- hex 必须偶数长度、仅十六进制字符；输出小写。base64 为标准字母表、正确 `=` padding，不接受空白或 URL-safe 变体。UTF-8 解码不替换无效字节。
- bytes/key 必须 Uint8Array，不接受 number[]、字符串或自动密码派生。HMAC-SHA256 使用标准 HMAC，输出32字节，可用 decode(mac,'hex') 转为小写签名；key 同样受8 MiB限制。AES 为 ECB，无 IV；key 为原始 16/24/32 字节（AES-128/192/256），不是自动 UTF-8/MD5 后的值，源自行 encode/派生。
- ciphertext 必须 16 字节对齐。padding 默认为 `pkcs7`，校验并移除完整填充，空密文无效；`none` 不移除任何字节，可处理空输入。不支持 zero padding。
- 二进制输入/codec 输出最多 8 MiB；文本输入最多 16 Mi 字符；超限 limitExceeded，格式/填充错误 invalidData，不包含输入或密钥值。不记录运算内容日志。
- 成熟 Dart crypto/PointyCastle 实现，后台 isolate 顺序执行，全应用最多接纳4个任务，满时 busy；不承诺浏览器 crypto/subtle 或加密算法集合。

### 通用图像尺寸与区域拼接

```js
const {width, height} = await oho.image.info(bytes);
const result = await oho.image.compose({
  bytes, width, height, format: "jpeg", quality: 90,
  pieces: [{sx:0,sy:600,width:800,height:600,dx:0,dy:0},
           {sx:0,sy:0,width:800,height:600,dx:0,dy:600}],
}); // Uint8Array，FINAL encoded image bytes，可直接从 transformImage 返回
```

- 已通过 AppDependencies 接通：后台 isolate 使用 Dart image 库读取编码尺寸、解码、区域复制、编码，不阻塞 UI；全应用一次一个任务，最多接纳4个，满时 busy。
- info 支持静态 JPEG/PNG/WebP，返回编码像素 `{width,height}`，不自动旋转 EXIF；compose 支持相同输入。GIF/动画由 source 跳过 transform，不转成静态首帧；其他格式返回 unsupported。普通阅读未变，不要求所有图片经过这些方法。
- compose 的 width/height 为输出画布正整数。坐标从左上起，sx/sy 为原图起点，dx/dy 为输出起点，width/height 为该片区域正整数，不缩放。所有区域必须完全在原图/输出画布内，禁止越界裁切、负数和小数。
- 按 pieces 顺序直接复制，重叠后片覆盖前片。PNG 输出保留 alpha，未写区域透明；JPEG 不保留 alpha，未写区域黑色。format 默认 jpeg，仅支持 jpeg/png，quality 为1..100整数，默认90，仅影响 JPEG。
- 输入和最终输出各最多32 MiB；输入/输出各最多24 Mi像素，单边最多32768；区域1..4096个，区域总面积最多48 Mi像素。解码前校验头部尺寸，编码后再校验输出字节数；这不是绝对内存沙箱。JS bridge 的 Uint8List→List→JsTypedArray 会额外复制，32 MiB 输出限额不保证能通过64 MiB JS heap。JM 对静态解扰页使用 JPEG quality95，接受有损重编码以减少 PNG 膨胀；不是大图内存保证。高分辨率真机内存、bridge容量及耗时尚未验证，fake/Node 测试不能证明这些能力。
- 源处理图片名时先移除 query/fragment，取 URL path 最后一段，再按最后一个点去扩展名；不得固定剪掉4/5个字符，JPEG/WebP 等扩展名长度不同。
- 对不能整除的高度，源根据 info 自行生成精确区域，包括余数；不内置网站特定条带规则。典型反转 [2,2,3] 高度条带应生成 sy:[4,2,0]、height:[3,2,2]、dy:[0,3,5]，不丢行。
- 在线和下载都通过 SourcePlugin.readImage -> transformImage 使用最终字节，无额外下载专用 hook。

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
- 在线阅读与下载已共用 readImage/transformImage。动态分区、评论、输入直达与单夹收藏操作由应用 UI 调用相应 service/model；源仍需实现对应可选 hooks。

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
# 本漫画源仓库的旧测试已移除，自动化测试待重建。
```
