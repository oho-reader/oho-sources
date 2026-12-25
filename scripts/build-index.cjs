'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_SCRIPT_BYTES = 2 * 1024 * 1024;
const SUPPORTED_API_VERSION = 1;
const SOURCE_ID_RE = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const HEADER_RE = /^\s*\/\*\s*@oho-source\s*\r?\n([\s\S]*?)\*\//;

const REPO_METADATA = {
  formatVersion: 1,
  name: 'Oho Official Sources',
  description: 'Official comic sources for the Oho manga reader.',
  homepage: 'https://github.com/oho-reader/oho-sources',
};

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid or missing "${field}"`);
  }
  return value.trim();
}

function optionalNonEmptyString(value, field) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new Error(`Invalid "${field}"`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseSourceManifest(bytes, fileLabel = 'source.js') {
  if (!Buffer.isBuffer(bytes)) {
    bytes = Buffer.from(bytes, 'utf8');
  }
  if (bytes.length === 0 || bytes.length > MAX_SCRIPT_BYTES) {
    throw new Error(`${fileLabel}: script size ${bytes.length} exceeds limit`);
  }
  const script = bytes.toString('utf8');
  if (script.includes('\u0000')) {
    throw new Error(`${fileLabel}: script contains NUL byte`);
  }
  const match = HEADER_RE.exec(script);
  if (!match) {
    throw new Error(`${fileLabel}: missing @oho-source JSON header`);
  }
  let json;
  try {
    json = JSON.parse(match[1]);
  } catch (error) {
    throw new Error(`${fileLabel}: invalid @oho-source JSON: ${error.message}`);
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error(`${fileLabel}: @oho-source header must be a JSON object`);
  }
  const id = requireNonEmptyString(json.id, 'id');
  if (id === 'local' || id.length > 128 || !SOURCE_ID_RE.test(id)) {
    throw new Error(`${fileLabel}: invalid or reserved source id "${id}"`);
  }
  const name = requireNonEmptyString(json.name, 'name');
  const version = requireNonEmptyString(json.version, 'version');
  if (!Number.isInteger(json.apiVersion) || json.apiVersion !== SUPPORTED_API_VERSION) {
    throw new Error(`${fileLabel}: unsupported apiVersion ${json.apiVersion}`);
  }
  const description = optionalNonEmptyString(json.description, 'description');
  const author = optionalNonEmptyString(json.author, 'author');
  return {
    id,
    name,
    version,
    apiVersion: json.apiVersion,
    ...(description !== undefined ? {description} : {}),
    ...(author !== undefined ? {author} : {}),
  };
}

function buildIndex(rootDir = path.resolve(__dirname, '..')) {
  const sourcesDir = path.join(rootDir, 'sources');
  const fileNames = fs
    .readdirSync(sourcesDir, {withFileTypes: true})
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const seenIds = new Set();
  const sources = [];

  for (const fileName of fileNames) {
    const relativePath = `sources/${fileName}`;
    const fullPath = path.join(sourcesDir, fileName);
    const bytes = fs.readFileSync(fullPath);
    const manifest = parseSourceManifest(bytes, relativePath);
    if (seenIds.has(manifest.id)) {
      throw new Error(`Duplicate source id "${manifest.id}" in ${relativePath}`);
    }
    seenIds.add(manifest.id);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    sources.push({
      ...manifest,
      path: relativePath,
      size: bytes.length,
      sha256,
    });
  }

  sources.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return {
    ...REPO_METADATA,
    sources,
  };
}

function serializeIndex(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

if (require.main === module) {
  const checkOnly = process.argv.includes('--check');
  const rootDir = path.resolve(__dirname, '..');
  const indexPath = path.join(rootDir, 'index.json');
  const expected = serializeIndex(buildIndex(rootDir));

  if (checkOnly) {
    if (!fs.existsSync(indexPath)) {
      console.error('index.json is missing. Run: node scripts/build-index.cjs');
      process.exit(1);
    }
    const actual = fs.readFileSync(indexPath, 'utf8');
    if (actual !== expected) {
      console.error('index.json is out of date. Run: node scripts/build-index.cjs');
      process.exit(1);
    }
    console.log('index.json is up to date.');
  } else {
    fs.writeFileSync(indexPath, expected, 'utf8');
    console.log(`Wrote ${indexPath}`);
  }
}

module.exports = {
  buildIndex,
  parseSourceManifest,
  serializeIndex,
};
