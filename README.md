# oho-sources

Oho 漫画源独立仓库，与应用分开维护和发布。

- 开发契约：[docs/source-api.md](docs/source-api.md)
- 起始模板：[template.js](template.js)
- 实际漫画源：放在 `sources/<source-id>.js`，在 Oho「书源 → +」导入。

仅依赖 Oho 的 `apiVersion`，不引用应用内部实现。本仓库不收录漫画内容。

## Picacg

`sources/picacg.js`（API v1）：账号登录与只读请求过期后重登；随机、最新、日周月榜、主题分类、作者分类、搜索排序、详情、相关推荐、章节阅读、只读评论与回复、无文件夹网络收藏。普通设置仅为参考源的 API 地址、图片质量、分流和收藏排序；登录页「创建账号」复用临时 WebView 打开原注册网址，不提交登录输入或导入注册页凭据。账号密码与 token 按 API 地址绑定保存在 secrets，注销或切换地址时清除。

列表标题不附加页数，footer 使用 `50P | 1024 likes`。详情上传者、更新时间、页数及统计使用 metadata tags；不显示点赞或发送评论操作。榜单单页，随机通过刷新重新取样；章节使用真实 order，不重新编号。收藏写前读取、写后确认，不自动重放 toggle。

行为与协议参考 [venera-configs/picacg.js](https://github.com/venera-app/venera-configs/blob/a04e05591f7832f7166d6660546613c114d6738a/picacg.js)（1.0.6）。该参考树未查到明确复制许可，本源独立实现 Oho 契约，不移植 Venera 代码。需要支持 metadata/listTarget、只读回复和 HMAC-SHA256 的 Oho 宿主。未做真机或活站验收；全量目录/章节分页共用24秒预算，单 HTTP 最多5秒，大目录或慢站可能明确失败而非返回部分目录。

## EHentai

`sources/ehentai.js`（id 与名称均为 `ehentai`，API v1）：

- EH/EX 域名切换；gid/token 跨域统一身份、严格链接直达。
- 最新、热门、关注、搜索、四种排行与网络收藏游标读取；十类多选、最低评分、中文/英文/日文筛选。
- 详情原文标题/副标题、评分、分组标签及 EHTag 翻译身份；上传信息保留站点文本，不猜时区。词典及中英文标签搜索建议由 Oho 管理，选中建议使用 EH 精确标签语法。
- 无章节 gallery 阅读，按需 showpage/MPV 图片解析与 nl 故障恢复；独立缩略图分页、sprite 裁切及原页定位；纯文本只读评论。
- 错误识别限定页面级结构、独立错误页文本与 API error 字段；不扫描成功页面用户内容或 API 图片正文，保留 HTTP 错误及明确额度/权限占位图检测。
- Oho 已发布下载可在详情联网失败、源禁用或卸载后读取本地正文与缩略图；详情显示非实时快照和非阻塞源错误。离线章节目录仅包含已下载单元，正常在线目录不受部分下载影响。
- 网页登录（推荐）、备用 Cookie、独立论坛身份及 EH/EX 可访问性验证。取消/候选失败不替换原会话；EX 拒绝不抹掉已确认 EH 身份。
- 十个固定网络收藏夹与只读“全部”；明确目标赋值/移动/删除，写前重读、写后确认，结果不明不重放。只用 fake 测试，没有活站写操作。

限制与真实风险：未做真机或活站验收，HTML/API、账号权限、H@H、站点挑战及 Cookie 可复用性仍需只读人工验证。HTTP 每次限6秒，避免耗尽宿主30秒 hook；慢站可能失败。key/缩略图 batch 仅短时有界缓存，最终图片地址不缓存。普通图定位后核对真实页号；批大小改变时有界重建一次，仍不一致则明确失败，不打开错误原页；整次图片解析另设24秒预算。账号 Cookie 只向明确可信 EH/论坛/EX 主机设置 host-only 凭据，不扩大 domain；igneous 不跨站复制。主设置仅包含域名与登录／注销入口。登录页支持四项 Cookie 临时输入或 WebView 登录，不保存表单副本、不回填旧值；注销清除 Cookie/UA/状态/缓存。

暂不提供：评分提交、评论写入/投票/richtext、reader 缩略图面板、Original/Resample/ZIP/H@H 下载包、torrent、归档、代理、系统 deep-links、news/HV 事件，以及收藏夹创建/重命名/删除、收藏搜索/排序/备注。图片可能来自 H@H，但不实现 H@H 下载任务。

### 参考与许可

协议与布局研究参考 [venera-configs/ehentai.js](https://github.com/venera-app/venera-configs/blob/a04e05591f7832f7166d6660546613c114d6738a/ehentai.js)，commit `a04e05591f7832f7166d6660546613c114d6738a`。已核对该树根目录与 README：没有 LICENSE 或明确复制许可，不能视为公共领域；本 EH 源独立实现 Oho 契约，没有移植参考实现。另核对 [Venera 宿主](https://github.com/venera-app/venera) LICENSE 为 GPLv3；未复制、打包或依赖其宿主代码。若今后移植代码，必须先解决相应许可，不以这份参考说明代替授权。

翻译数据库由应用独立下载：[EhTagTranslation/Database](https://github.com/EhTagTranslation/Database)，主要 CC BY-NC-SA 3.0 中国大陆，部分条目另有来源许可；保留贡献者署名、许可与修改说明。源不打包词典。

## Hitomi

`sources/hitomi.js`（id `hitomi`，名称 `hitomi.la`，API v1）：最新、语言与类别分类、四周期排行榜、七种搜索与分类排序；namespace/排除/OR 搜索、本地 EhTag 建议与翻译、详情推荐、独立缩略图和 AVIF gallery 阅读。无独立设置、登录或网络收藏；动画分类保留，视频阅读不支持。

独立实现公开协议，功能研究参考 [venera-configs/hitomi.js](https://github.com/venera-app/venera-configs/blob/main/hitomi.js)，不复制未明确授权的参考代码。索引分段读取，以紧凑字节和位图限制内存；图片路由静态解析，不执行远端脚本。需要支持 SHA-256 与通用 EhTag 建议的 Oho 宿主。已通过 Windows 原生 JSF 和只读活站验证，未做 Android/iOS 真机验收。

## 验证

```powershell
$files = @(Get-ChildItem tests/*.test.cjs | ForEach-Object FullName)
node --test @files
node --check sources/ehentai.js
node --check template.js
```

Node vm+fake oho 测试使用自含 HTML/JSON fixture，不向源注入 URL/DOM/Node 全局，不启动真实 JSF/native 引擎，不请求付费或账号写接口。测试通过不能代替真机/活站验证。
