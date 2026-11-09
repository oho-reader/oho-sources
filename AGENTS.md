# oho-sources

这里实现适用于oho漫画阅读器的漫画源，阅读器代码：`D:\Projects\oho`

阅读 `oho.js` 以了解api，从`template.js` 开始实现新的source。 漫画源放在`sources/`下。

## Tags and cached snapshots

- Use `kind: "metadata"` for page counts, chapter counts, dates, uploaders, statistics, and file information. Do not attach `searchQuery` or `listTarget` to metadata. Keep content authors and categories as content tags.
- Audit `getComic`, HTML/API fallbacks, related comics, and shared builders, not only list hooks. History and library lists can display tags from persisted detail snapshots even when source lists return no tags.
- Test metadata classification and absence of navigation fields. Serialize detail results to JSON and verify that filtering `kind === "metadata"` removes metadata while retaining content tags. Cover both gallery and chapter modes when supported.
- Run `node --test` before completing source changes. Refresh existing detail snapshots when verifying a fix against previously cached comics.