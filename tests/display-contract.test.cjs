const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');
const {validateDeclaration, validateComic} = require('./display-harness.cjs');
const names = ['ehentai', 'hitomi', 'jm', 'lanraragi', 'nhentai', 'picacg', 'wnacg'];
function load(name) {
  let source;
  runInNewContext(readFileSync(`${__dirname}/../sources/${name}.js`, 'utf8'), {
    defineSource: value => {source = value;}, oho: {},
  });
  return source;
}
function json(value) { return JSON.parse(JSON.stringify(value)); }
function unavailable(source) {
  return {id: 'fixture', title: 'Fixture', fields: Object.fromEntries(
    Object.keys(source.display.fields).map(id => [id, {state: 'unavailable', reason: 'notProvidedByEndpoint'}])
  )};
}
for (const name of names) {
  test(`${name}: declaration defines every hook's field authority`, () => {
    const source = load(name);
    validateDeclaration(source);
    for (const [hook, allowed] of Object.entries(source.display.capabilities)) {
      const comic = unavailable(source);
      validateComic(source, comic, hook);
      for (const id of Object.keys(source.display.fields).filter(id => !allowed.includes(id))) {
        const invalid = structuredClone(comic);
        invalid.fields[id] = {state: 'empty'};
        assert.throws(() => validateComic(source, invalid, hook), `${hook} cannot clear ${id}`);
      }
    }
  });
}

test('validation rejects incomplete states, action mismatches and malformed ratings', () => {
  const source = load('ehentai');
  const valid = unavailable(source);
  valid.fields.author = {state: 'value', items: [{text: 'Author', query: 'artist:"Author$"'}]};
  valid.fields.rating = {state: 'value', items: [{value: 0, max: 5, count: 0}]};
  validateComic(source, valid, 'getComic');
  const mutations = [
    comic => {delete comic.fields.pages;},
    comic => {comic.fields.extra = {state: 'empty'};},
    comic => {comic.fields.pages = null;},
    comic => {comic.fields.pages = {state: 'empty', items: []};},
    comic => {comic.fields.pages = {state: 'unavailable', reason: 'unknown'};},
    comic => {comic.fields.author.items[0].text = ' ';},
    comic => {delete comic.fields.author.items[0].query;},
    comic => {comic.fields.author.items[0].target = {};},
    comic => {comic.fields.pages = {state: 'value', items: [{text: '42P', query: '42'}]};},
    comic => {comic.fields.rating.items[0].max = 0;},
    comic => {comic.fields.rating.items[0].value = NaN;},
    comic => {comic.fields.rating.items[0].count = -1;},
    comic => {comic.fields.rating.items[0].text = '0';},
    comic => {comic.fields.rating.items.push({value: 1, max: 5});},
    comic => {comic.tags = [];},
  ];
  for (const mutate of mutations) {
    const comic = structuredClone(valid); mutate(comic);
    assert.throws(() => validateComic(source, comic, 'getComic'));
  }
});

test('declarations reject duplicate placement, type mismatch and unknown capabilities', () => {
  for (const mutate of [
    d => d.list.tags.push('author'),
    d => d.list.rating.push('author'),
    d => d.list.badge.push('pages'),
    d => {d.fields.rating.action = 'search';},
    d => {d.capabilities.related = [];},
    d => {d.capabilities.search.push('unknown');},
  ]) {
    const source = load('ehentai'); source.display = json(source.display); mutate(source.display);
    assert.throws(() => validateDeclaration(source));
  }
});

test('recommendations declare their own field authority and details reject embedded recommendations', () => {
  const source = load('picacg');
  const result = unavailable(source);
  result.fields.pages = {state: 'value', items: [{text: '42P'}]};
  validateComic(source, result, 'getRecommendations');
  result.fields.team = {state: 'value', items: [{text: 'Team', query: 'team'}]};
  assert.throws(() => validateComic(source, result, 'getRecommendations'));
  const detail = unavailable(source); detail.related = [];
  assert.throws(() => validateComic(source, detail, 'getComic'));
});

test('template implements the complete protocol for all comic-returning hooks', async () => {
  let source;
  runInNewContext(readFileSync(`${__dirname}/../template.js`, 'utf8'), {defineSource: value => {source = value;}, oho: {}});
  validateDeclaration(source);
  for (const hook of Object.keys(source.display.capabilities)) {
    const response = await source[hook]({comicId: 'demo', query: 'demo', page: 1, folderId: 'demo', target: {kind: 'latest'}});
    const comics = hook === 'getComic' ? [response] : hook === 'getHome' ? response.sections.flatMap(section => section.comics) : response.items;
    if (hook !== 'getRecommendations') assert.ok(comics.length);
    for (const comic of comics) validateComic(source, comic, hook);
  }
  const detail = await source.getComic({comicId: 'demo'});
  assert.equal(detail.fields.pages.items[0].text, '42 P');
  assert.equal(detail.fields.likes.items[0].text, '0 likes');
  assert.equal(detail.fields.updated.items[0].text, '2026-01-01');
  assert.equal(detail.fields.team.state, 'empty');
  const authorList = await source.getList({target: detail.fields.author.items[0].target, page: 1});
  const search = await source.search({query: detail.fields.genre.items[0].query, page: 1});
  for (const response of [authorList, search]) {
    assert.equal(response.items[0].title, 'Demo comic');
    assert.equal(response.items[0].fields.pages.state, 'unavailable');
    assert.equal(response.items[0].fields.team.state, 'unavailable');
    assert.equal(response.items[0].fields.likes.items[0].text, '0 likes');
  }
});
