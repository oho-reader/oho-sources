# oho-sources

Oho 漫画源独立仓库，与应用分开维护和发布。

- 开发契约：[docs/source-api.md](docs/source-api.md)
- 起始模板：[template.js](template.js)
- 实际漫画源：放在 `sources/<source-id>.js`，在 Oho「书源 → +」导入。

仅依赖 Oho 的 `apiVersion`，不引用应用内部实现。
