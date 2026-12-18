// Tiny deterministic packer for this app's named exports and static imports.
// Read only these sources. Never discover files or embed catalogues from disk.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Script} from 'node:vm';

const path = name => new URL('../' + name, import.meta.url);
const read = name => readFileSync(path(name),'utf8').replaceAll('\r\n','\n');
const modules = ['csv','fields','catalog','demo','import','ui'];
const built = new Set();
const packed = modules.map(name => {
  const block = read('src/' + name + '.mjs');
  const exposed = [];
  const source = block.replace(/^import \{([^}]+)\} from '\.\/(\w+)\.mjs';$/gm,
    (_, vars, from) => {
      if (!built.has(from)) throw new Error('Unsupported module order: ' + from);
      return 'const {' + vars + '} = mod_' + from + ';';
    })
    .replace(/^export (const|function) (\w+)/gm, (_, kind, key) => {
      exposed.push(key);
      return kind + ' ' + key;
    });
  built.add(name);
  return 'const mod_' + name + ' = (() => {\n' + source + '\nreturn {' + exposed.join(',') + '};\n})();';
}).join('\n');
const script = '\n"use strict";\n' + packed + '\n';
new Script(script);
if (/<\/script/i.test(script)) throw new Error('Unexpected script terminator.');
const digest = createHash('sha256').update(script).digest('base64');
const html = read('index.html')
  .replace('<link rel="stylesheet" href="./style.css">', () => '<style>\n' + read('style.css') + '\n</style>')
  .replace('<script type="module" src="./src/ui.mjs"></script>', () => '<script>' + script + '</script>')
  .replace("script-src 'self' 'unsafe-inline'", "script-src 'sha256-" + digest + "'");
if (!html.includes('<script>') || !html.includes('<style>') || !html.includes(digest) ||
    html.includes('src="./src/')) throw new Error('Unexpected HTML template.');
const output = 'inventory-importer.html';
if (process.argv.includes('--check')) {
  if (read(output) !== html) throw new Error('Rebuild inventory-importer.html with node tools/build.mjs');
} else writeFileSync(path(output),html);
