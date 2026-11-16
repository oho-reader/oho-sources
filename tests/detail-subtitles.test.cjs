const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');
const {validateSource} = require('./display-harness.cjs');

function loadSource(name, {main = 'Main title', secondary = '', apiTitle = null} = {}) {
  let source;
  runInNewContext(readFileSync(`${__dirname}/../sources/${name}.js`, 'utf8'), {
    defineSource(value) { source = validateSource(value); },
    oho: {
      Error: class extends Error {
        constructor(code, message) { super(message); this.code = code; }
      },
      settings: {async get() { return null; }},
      storage: {async get() { return null; }},
      secrets: {async get() { return null; }},
      cookies: {async get() { return []; }, async set() {}},
      http: {
        async request() {
          return {status: 200, body: apiTitle ? JSON.stringify({
            id: 1, title: apiTitle, pages: [], related: [
              {id: 2, title: apiTitle, tags: []},
            ],
          }) : 'HTML fixture'};
        },
      },
      html: {
        async select(html, selector) {
          if (selector.startsWith('#gn, #gdt')) return [{text: main}];
          if (selector === '#gn' || selector === 'h1.title') return main ? [{text: main}] : [];
          if (selector === '#gj' || selector === 'h2.title') return secondary ? [{text: secondary}] : [];
          return [];
        },
      },
    },
  });
  return source;
}

for (const name of ['nhentai', 'ehentai']) {
  for (const secondary of ['Alternate title', '', 'Main title']) {
    test(`${name} HTML detail restores a distinct alternate title (${JSON.stringify(secondary)})`, async () => {
      const source = loadSource(name, {secondary});
      const comic = await source.getComic({comicId: name === 'ehentai' ? '1/0123456789' : '1'});
      const distinct = secondary && secondary !== 'Main title';
      assert.equal(comic.title, name === 'nhentai' && secondary ? secondary : 'Main title');
      assert.equal(comic.detailSubtitle, distinct ? (name === 'nhentai' ? 'Main title' : secondary) : null);
      assert.ok(!source.display.detail.includes('originalTitle'), 'Do not repeat the subtitle in the information section');
      assert.deepEqual(Array.from(source.display.list.subtitle), ['author', 'team']);
    });
  }
}

for (const english of ['English title', '', 'Pretty title']) {
  test(`nhentai API detail restores a distinct English subtitle (${JSON.stringify(english)})`, async () => {
    const source = loadSource('nhentai', {apiTitle: {pretty: 'Pretty title', english}});
    const comic = await source.getComic({comicId: '1'});
    assert.equal(comic.title, 'Pretty title');
    assert.equal(comic.detailSubtitle, english && english !== comic.title ? english : null);
    const related = await source.getRecommendations({comicId: '1'});
    assert.equal(related.items[0].title, 'Pretty title');
    assert.equal(related.items[0].detailSubtitle, undefined);
  });
}

test('nhentai HTML detail with only a secondary title has no subtitle', async () => {
  const comic = await loadSource('nhentai', {main: '', secondary: 'Only title'}).getComic({comicId: '1'});
  assert.equal(comic.title, 'Only title');
  assert.equal(comic.detailSubtitle, null);
});
