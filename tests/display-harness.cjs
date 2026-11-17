const assert = require('node:assert/strict');
const legacy = ['tags', 'subtitle', 'footer', 'badge', 'rating', 'listSubtitleTagGroups', 'listHiddenTagGroups'];
const hooks = ['getComic', 'getRecommendations', 'getHome', 'search', 'getList', 'getFavoriteComics'];
function validateDeclaration(source) {
  const d = source.display;
  assert.ok(d && d.fields && d.list && Array.isArray(d.detail) && d.capabilities);
  const ids = Object.keys(d.fields);
  assert.ok(ids.length);
  for (const field of Object.values(d.fields)) {
    assert.ok(typeof field.label === 'string' && field.label.trim());
    assert.ok(['text', 'rating'].includes(field.type));
    assert.ok(['none', 'search', 'list'].includes(field.action));
    if (field.role !== undefined) assert.equal(field.role, 'author');
    if (field.type === 'rating') assert.equal(field.action, 'none');
    if (field.action === 'search') assert.equal(typeof source.search, 'function');
    if (field.action === 'list') assert.equal(typeof source.getList, 'function');
  }
  const placed = [];
  for (const [slot, values] of Object.entries(d.list)) {
    assert.ok(['subtitle', 'tags', 'stats', 'badge', 'rating'].includes(slot));
    if (slot === 'badge' || slot === 'rating') assert.ok(values.length <= 1);
    for (const id of values) {
      assert.ok(ids.includes(id));
      assert.equal(d.fields[id].type, slot === 'rating' ? 'rating' : 'text');
      assert.ok(!placed.includes(id)); placed.push(id);
    }
  }
  for (const id of d.detail) assert.ok(ids.includes(id));
  assert.equal(new Set(d.detail).size, d.detail.length);
  for (const hook of hooks) {
    if (source[hook]) assert.ok(Array.isArray(d.capabilities[hook]), hook);
  }
  for (const [hook, values] of Object.entries(d.capabilities)) {
    assert.ok(hooks.includes(hook)); assert.equal(typeof source[hook], 'function');
    for (const id of values) assert.ok(ids.includes(id));
    assert.equal(new Set(values).size, values.length);
  }
}
function validateComic(source, comic, hook) {
  const d = source.display;
  for (const key of legacy) assert.ok(!(key in comic), key);
  assert.deepEqual(Object.keys(comic.fields).sort(), Object.keys(d.fields).sort());
  if (comic.observed !== undefined) assert.equal(typeof comic.observed, 'boolean');
  for (const [id, field] of Object.entries(comic.fields)) {
    const declaration = d.fields[id];
    assert.ok(['unavailable', 'empty', 'value'].includes(field.state));
    if (!d.capabilities[hook].includes(id)) assert.equal(field.state, 'unavailable');
    if (field.state === 'unavailable') {
      assert.deepEqual(Object.keys(field).sort(), ['reason', 'state']);
      assert.ok(['notProvidedByEndpoint', 'notRequested', 'absentInResponse'].includes(field.reason));
      continue;
    }
    if (field.state === 'empty') { assert.deepEqual(Object.keys(field), ['state']); continue; }
    assert.deepEqual(Object.keys(field).sort(), ['items', 'state']);
    assert.ok(Array.isArray(field.items) && field.items.length);
    if (declaration.type === 'rating') assert.equal(field.items.length, 1);
    for (const item of field.items) {
      if (declaration.type === 'rating') {
        assert.ok(Number.isFinite(item.value) && Number.isFinite(item.max) && item.max > 0 && item.value >= 0 && item.value <= item.max);
        if (item.count !== undefined) assert.ok(Number.isSafeInteger(item.count) && item.count >= 0);
        assert.ok(Object.keys(item).every(key => ['value', 'max', 'count'].includes(key)));
      } else {
        assert.ok(typeof item.text === 'string' && item.text.trim());
        assert.ok(Object.keys(item).every(key => ['text', 'translation', ...(declaration.action === 'search' ? ['query'] : declaration.action === 'list' ? ['target'] : [])].includes(key)));
        if (item.translation) { assert.ok(item.translation.namespace && item.translation.name); }
        if (declaration.action === 'search') assert.ok(typeof item.query === 'string' && item.query.trim());
        if (declaration.action === 'list') assert.ok(item.target && typeof item.target === 'object' && !Array.isArray(item.target));
      }
    }
  }
  assert.ok(!('related' in comic), 'Recommendations must use getRecommendations');
}
function validateSource(source) {
  validateDeclaration(source);
  assert.equal(source.getChapters, undefined, 'Directory belongs in getComic');
  for (const hook of hooks) {
    if (!source[hook]) continue;
    const original = source[hook];
    source[hook] = async function(args, context) {
      const response = await original.call(source, args, context);
      const comics = hook === 'getComic' ? [response] : hook === 'getHome' ? response.sections.flatMap(section => section.comics) : response.items;
      for (const comic of comics) validateComic(source, comic, hook);
      if (hook === 'getComic') {
        if ((response.readingMode || source.readingMode || 'chapters') === 'chapters') {
          assert.ok(Array.isArray(response.chapters), 'Detail requires a complete directory');
          const ids = new Set(); let order = -Infinity;
          for (const chapter of response.chapters) {
            assert.ok(typeof chapter.id === 'string' && chapter.id && !ids.has(chapter.id));
            assert.ok(typeof chapter.title === 'string' && chapter.title.trim());
            assert.ok(Number.isFinite(chapter.order) && chapter.order >= order);
            ids.add(chapter.id); order = chapter.order;
          }
        } else assert.ok(!('chapters' in response), 'Gallery omits chapters');
      }
      return response;
    };
  }
  return source;
}
module.exports = {validateSource, validateComic, validateDeclaration};
