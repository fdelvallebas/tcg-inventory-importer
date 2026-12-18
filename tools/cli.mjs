#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseTable } from '../src/csv.mjs';
import { autoMap, FIELDS } from '../src/fields.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { convert, exportCsv } from '../src/import.mjs';

const usage = `Usage: node tools/cli.mjs <inventory.csv> [options]
  --catalog FILE     local printing catalogue JSON
  --currency CODE    default on unlabelled prices (EUR, USD, GBP)
  --delimiter NAME   auto, comma, semicolon, tab or pipe
  --encoding NAME    utf-8 or windows-1252
  --map FILE         JSON overrides using exact header names, null to ignore
  --out DIRECTORY    new directory for ready.csv, review.csv and review.json
  --strict           exit with code 2 if any rows need attention
With no --out, only the summary is printed. No requests are sent.`;

function run() {
  const { values, positionals } = parseArgs({
    options: {
      catalog: { type:'string' }, out: { type:'string' }, map: { type:'string' },
      encoding: { type:'string', default:'utf-8' }, delimiter: { type:'string', default:'auto' },
      currency: { type:'string', default:'EUR' }, strict: { type:'boolean' }, help: { type:'boolean' }
    },
    allowPositionals:true
  });
  if (values.help) return console.log(usage);
  if (positionals.length !== 1) throw new Error(usage);
  if (!['EUR','GBP','USD'].includes(values.currency)) throw new Error('Unsupported default currency.');
  if (!['utf-8','windows-1252'].includes(values.encoding)) throw new Error('Unsupported encoding.');
  const separators = { auto:'auto', comma:',', semicolon:';', tab:'\t', pipe:'|' };
  if (!Object.hasOwn(separators,values.delimiter)) throw new Error('Unknown delimiter.');
  const text = new TextDecoder(values.encoding,{fatal:true}).decode(readFileSync(positionals[0]));
  const table = parseTable(text,{delimiter:separators[values.delimiter]});
  if (table.rows.length === 0) throw new Error('No inventory rows found.');
  const map = autoMap(table.headers);
  if (values.map) {
    const overrides = JSON.parse(readFileSync(values.map,'utf8'));
    if (!overrides || Array.isArray(overrides) || typeof overrides !== 'object') throw new Error('Expected an object mapping fields to headers.');
    for (const [field,label] of Object.entries(overrides)) {
      if (!FIELDS.some(f => f.key === field)) throw new Error('Unknown field: ' + field);
      if (label === null) delete map[field];
      else if (!table.headers.includes(label)) throw new Error('Header not found for ' + field);
      else map[field] = table.headers.indexOf(label);
    }
  }
  const matcher = values.catalog ? createCatalog(JSON.parse(readFileSync(values.catalog,'utf8'))) : undefined;
  const result = convert(table,{ matcher, map, defaultCurrency:values.currency });
  const counts = { rows:result.rows.length, ready:0, review:0, invalid:0, matched:0, source:0, unchecked:0, unmatched:0, conflict:0, ambiguous:0 };
  for (const row of result.rows) {
    counts[row.status]++;
    counts[row.matchStatus]++;
  }
  if (values.out) {
    // Refuse to overwrite any existing folder, including the source directory.
    mkdirSync(values.out, { mode:0o700 });
    const output = (name, data) => writeFileSync(join(values.out,name), data, {flag:'wx', mode:0o600});
    output('ready.csv',exportCsv(result));
    output('review.csv',exportCsv(result,{mode:'all'}));
    output('review.json',JSON.stringify(result,null,2)+'\n');
  }
  console.log(JSON.stringify(counts));
  if (values.strict && (counts.review || counts.invalid)) process.exitCode = 2;
}

try { run(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
