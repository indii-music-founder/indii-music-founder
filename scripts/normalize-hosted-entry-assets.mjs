import { readFileSync, writeFileSync } from 'node:fs';

const entry = process.argv[2];
if (!entry) throw new Error('Pass the hosted renderer index.html path.');

const original = readFileSync(entry, 'utf8');
let normalized = original.replace(
  /\b(src|href)=(['"])(?:%BASE_URL%|\.\/|\/)?(bootstrap\.js|assets\/[^'"]+)\2/g,
  (_match, attribute, quote, asset) => `${attribute}=${quote}/${asset}${quote}`,
);

// ISSUE-1796: the import map's file names resolve against the page URL, so they must be
// root-based too, or a nested route would look for its scripts under that route.
let importMapFound = false;
const withImportMap = normalized.replace(
  /(<script type="importmap">)([\s\S]*?)(<\/script>)/,
  (_match, open, text, close) => {
    importMapFound = true;
    const map = JSON.parse(text);
    for (const [key, file] of Object.entries(map.imports ?? {})) {
      const asset = file.replace(/^(?:\.\/|\/)?(?=assets\/)/, '');
      if (!asset.startsWith('assets/')) throw new Error(`Import map entry ${key} is not a bundle asset: ${file}`);
      map.imports[key] = `/${asset}`;
    }
    return `${open}${JSON.stringify(map)}${close}`;
  },
);
if (!importMapFound) throw new Error('Hosted entry has no import map (scripts/import-map-chunks.mjs).');
normalized = withImportMap;

const bootstrap = normalized.match(/\bsrc=['"]\/(?:assets\/)?bootstrap(?:-[^'"/]+)?\.js['"]/);
const moduleScript = normalized.match(/\bsrc=['"]\/assets\/[^'"]+\.js['"]/);
if (!bootstrap || !moduleScript) {
  const assetReferences = [...normalized.matchAll(/\b(?:src|href)=['"][^'"]*(?:bootstrap\.js|assets\/)[^'"]*['"]/g)]
    .map(match => match[0]);
  throw new Error(`Hosted entry has unresolved asset paths: ${assetReferences.join(', ')}`);
}

if (normalized !== original) writeFileSync(entry, normalized);
console.log('Hosted entry uses root-based bootstrap and bundle assets.');
