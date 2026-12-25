'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const {buildIndex, serializeIndex} = require('../scripts/build-index.cjs');

const ROOT = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(ROOT, 'index.json');

test('index.json exists and matches sources/*.js exactly', () => {
  assert.ok(fs.existsSync(INDEX_PATH), 'index.json must exist; run node scripts/build-index.cjs');
  const raw = fs.readFileSync(INDEX_PATH, 'utf8');
  const expected = serializeIndex(buildIndex(ROOT));
  assert.equal(raw, expected, 'index.json is out of date; run node scripts/build-index.cjs');
});

test('index.json entries have valid relative paths, hashes, and unique ids', () => {
  const index = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  assert.equal(index.formatVersion, 1);
  assert.equal(typeof index.name, 'string');
  assert.ok(index.name.trim().length > 0);
  assert.ok(Array.isArray(index.sources) && index.sources.length > 0);

  const ids = new Set();
  for (const entry of index.sources) {
    assert.ok(!ids.has(entry.id), `duplicate id: ${entry.id}`);
    ids.add(entry.id);
    assert.ok(!entry.path.startsWith('/'), `path must be relative: ${entry.path}`);
    assert.ok(!entry.path.includes('..'), `path must not traverse: ${entry.path}`);
    assert.ok(entry.path.endsWith('.js'), `path must end with .js: ${entry.path}`);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);

    const filePath = path.join(ROOT, entry.path);
    const bytes = fs.readFileSync(filePath);
    assert.equal(entry.size, bytes.length);
    assert.equal(
      entry.sha256,
      crypto.createHash('sha256').update(bytes).digest('hex'),
    );
  }
});
