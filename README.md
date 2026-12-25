# oho-sources

Comic sources for the Oho manga reader.

Use [oho.js](oho.js) for the API reference and [template.js](template.js) to develop a new source. Place source scripts in `sources/`.

## Remote repository

Add this repository index URL in the Oho or Oho iOS **Source Repositories** screen to browse, install, and update sources remotely:

```text
https://raw.githubusercontent.com/windytiany/oho-sources/main/index.json
```

After adding or updating scripts under `sources/`, regenerate `index.json`:

```sh
node scripts/build-index.cjs
```

Third-party repositories can host any static `index.json` (`formatVersion: 1`) alongside relative `.js` paths with matching `size`, lowercase `sha256`, and `@oho-source` manifest fields (`id`, `name`, `version`, `apiVersion`).

## Memory budgets

The adapters keep source-private working-set limits below the runtime heap limit. Oversized collections fail with `limitExceeded`; they are never silently truncated. Byte budgets are conservative estimates (UTF-16 strings/JSON plus descriptor overhead), not measurements of the engine heap.

- Hitomi processes search terms sequentially and serializes complex matchers. Indexes are capped at 8,000,000 bytes and membership bitmaps at 8 MiB. The two search-result cache entries remain bounded by the index limit. Gallery metadata is limited to 10,000 files and a 4 MiB estimate, with a combined 4 MiB/four-entry gallery cache.
- Picacg projects each API page immediately into reading descriptors, retaining no full multi-page raw collection. Directories/chapters allow at most 1,000 API pages, 10,000 descriptors and a 4 MiB estimate.
- LANraragi builds only the selected chapter's descriptors, preserving absolute page IDs. A chapter allows at most 10,000 descriptors and a 4 MiB estimate.
- WNACG serializes image-list loads, limits the input HTML to an 8 MiB UTF-16 estimate, and allows at most 10,000 descriptors/a 4 MiB estimate per list. Its 60-second cache is limited to eight entries and a combined 4 MiB estimate.
- E-Hentai allows at most 10,000 reading-page descriptors. nhentai applies the same count limit and a 4 MiB descriptor estimate, and validates thumbnail metadata without building a discarded reading-descriptor array.

Run regression checks with `node --test`. Host bridge tests and device verification live in the reader repository; passing Node tests alone does not establish QuickJS or iPhone memory safety.

## Credits

- [venera-configs](https://github.com/venera-app/venera-configs)
- [EhTagTranslation/Database](https://github.com/EhTagTranslation/Database) — [CC BY-NC-SA 3.0 CN](https://github.com/EhTagTranslation/Database/blob/master/LICENSE.md)
