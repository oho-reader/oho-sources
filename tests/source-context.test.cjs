const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');
const {validateSource} = require('./display-harness.cjs');

for (const [name, ids] of [
  ['picacg', ['a'.repeat(24), 'b'.repeat(24)]],
  ['jm', ['100', '200']],
  ['lanraragi', ['a'.repeat(40), 'b'.repeat(40)]],
  ['nhentai', ['100', '200']],
  ['ehentai', ['100/abcdef1234', '200/abcdef5678']],
  ['hitomi', ['100', '200']],
  ['wnacg', ['100', '200']],
]) {
  test(`${name}: concurrent hooks forward their own context to transport after async preparation`, async () => {
    let source;
    const seen = [];
    const logs = [];
    const contexts = [Object.freeze({name: 'first'}), Object.freeze({name: 'second'})];
    class SourceError extends Error {
      constructor(code, message) {super(message); this.code = code;}
    }
    const settings = {
      baseUrl: 'https://library.example', domain0: 'https://mirror.example',
      domainSelection: '0', refreshDomainsOnStart: false,
    };
    const cookies = [{name: 'ipb_member_id', value: '123'}, {name: 'ipb_pass_hash', value: 'fixture'}];
    runInNewContext(readFileSync(`${__dirname}/../sources/${name}.js`, 'utf8'), {
      defineSource(value) {source = validateSource(value);},
      oho: {
        Error: SourceError,
        settings: {async get(key) {await Promise.resolve(); return settings[key] ?? null;}},
        storage: {async get() {await Promise.resolve(); return null;}, async set() {}, async remove() {}},
        secrets: {async get() {
          await Promise.resolve();
          return name === 'picacg' ? {base: 'https://picaapi.picacomic.com', token: 'fixture'} : null;
        }},
        cookies: {async get() {return cookies;}, async set() {}, async clear() {}},
        crypto: {
          async encode(text) {return Uint8Array.from(Buffer.from(text));},
          async md5() {return new Uint8Array(16);},
          async hmacSha256() {return new Uint8Array(32);},
          async decode() {return '0123456789abcdef0123456789abcdef';},
        },
        http: {async request(request, context) {
          seen.push({request, context});
          // Stop at transport: these tests check propagation, not website fixtures.
          throw new SourceError('contextTestStop', 'No real network');
        }},
        async log(message, context, fields) {logs.push({message, context, fields});},
      },
    });
    await Promise.allSettled(ids.map((comicId, index) => source.getComic({comicId}, contexts[index])));
    assert.ok(seen.length >= 2, 'both hooks reach transport');
    for (const {request, context} of seen) {
      const index = ids.findIndex(id => request.url.includes(id));
      assert.notEqual(index, -1, `unexpected request ${request.url}`);
      assert.equal(context, contexts[index], request.url);
    }
    if (['jm', 'nhentai', 'hitomi'].includes(name)) {
      seen.length = 0;
      logs.length = 0;
      await Promise.allSettled([
        source.getComic({comicId: ids[0]}, contexts[0]),
        source.getRecommendations({comicId: ids[0]}, contexts[1]),
      ]);
      assert.equal(seen.length, 1, 'shared work must not cause duplicate network requests');
      assert.equal(seen[0].context, contexts[0]);
      const reused = logs.find(log => log.context === contexts[1] && log.fields?.related === contexts[0]);
      assert.ok(reused, 'the consumer explicitly identifies the owner of shared evidence');
      assert.equal(reused.fields.cacheHit, true);
    }
  });
}
