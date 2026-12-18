import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DEMO, DEMO_CATALOG } from '../src/demo.mjs';
import { parseTable } from '../src/csv.mjs';

const cli = fileURLToPath(new URL('../tools/cli.mjs',import.meta.url));
const call = (...args) => spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});

test('dry run is private and strict export refuses to overwrite', t => {
  const temp = mkdtempSync(join(tmpdir(),'tcg-test-'));
  t.after(() => rmSync(temp,{recursive:true,force:true}));
  const csv = join(temp,'sample.csv'), json = join(temp,'catalog.json'), out = join(temp,'out');
  writeFileSync(csv,DEMO);
  writeFileSync(json,JSON.stringify(DEMO_CATALOG));
  const dry = call(csv,'--catalog',json);
  assert.equal(dry.status,0,dry.stderr);
  assert.equal(JSON.parse(dry.stdout).ready,7);
  assert.doesNotMatch(dry.stdout,/Copperwing/);
  assert.equal(readdirSync(temp).length,2);
  const strict = call(csv,'--catalog',json,'--strict','--out',out);
  assert.equal(strict.status,2,strict.stderr);
  assert.equal(parseTable(readFileSync(join(out,'ready.csv'),'utf8')).rows.length,7);
  assert.equal(parseTable(readFileSync(join(out,'review.csv'),'utf8')).rows.length,10);
  assert.equal(JSON.parse(readFileSync(join(out,'review.json'))).rows.length,10);
  assert.equal(call(csv,'--out',out).status,1);
  assert.equal(readFileSync(csv,'utf8'),DEMO);
});

test('explicit column overrides must reference real fields and unique headers', t => {
  const temp = mkdtempSync(join(tmpdir(),'tcg-map-'));
  t.after(() => rmSync(temp,{recursive:true,force:true}));
  const csv = join(temp,'sample.csv'), map = join(temp,'map.json');
  writeFileSync(csv,'Item,Units,Ask,Language,Grade,Foil\n91001,1,1.20,en,NM,no');
  writeFileSync(map,JSON.stringify({productId:'Item',quantity:'Units',price:'Ask'}));
  assert.equal(call(csv,'--map',map,'--strict').status,0);
  writeFileSync(map,JSON.stringify({productId:'Item',price:'Item'}));
  assert.equal(call(csv,'--map',map).status,1);
  assert.equal(call(csv,'--currency','BTC').status,1);
});
