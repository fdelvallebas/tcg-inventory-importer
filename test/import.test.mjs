import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTable} from '../src/csv.mjs';
import {autoMap} from '../src/fields.mjs';
import {createCatalog} from '../src/catalog.mjs';
import {convert, exportCsv} from '../src/import.mjs';
import {DEMO, DEMO_CATALOG} from '../src/demo.mjs';

const matcher = createCatalog(DEMO_CATALOG);
const sample = 'idProduct;quantity;price;language;condition;foil;sku;comment\n';
const run = (rows,opts = {}) => convert(parseTable(sample + rows), {matcher,...opts}).rows;
const one = (price = '2,5', quantity = '4', notes = '') =>
  run('91001;' + quantity + ';' + price + ';Español;Near_mint;No;001;' + notes)[0];

test('fictional demo, ready CSV round trip and repeatable dry run', () => {
  const t = parseTable(DEMO);
  const old = structuredClone(t);
  const r = convert(t, {matcher});
  const ready = r.rows.filter(row => row.status === 'ready');
  assert.equal(ready.length,7);
  assert.equal(r.rows.filter(row => row.status === 'invalid').length,1);
  assert.equal(r.rows.filter(row => row.status === 'review').length,2);
  assert.deepEqual(t,old);
  assert.deepEqual(convert(t,{matcher}),r);
  const repeat = convert(parseTable(exportCsv(r)),{matcher});
  assert.deepEqual(repeat.rows.map(row => row.item),ready.map(row => row.item));
  assert.equal(parseTable(exportCsv(r,{mode:'all'})).rows.length,10);
});

test('PowerTools-shaped rows preserve the set, foil, language and condition. Hold playsets.', () => {
  const t = parseTable('idProduct,quantity,name,set,condition,language,isFoil,isPlayset,isSigned,isFirstEd,price,comment\n'
    + '  91002,1,Copperwing,Deep Forest,GD,English,true,true,,,1000,');
  assert.equal(Object.keys(autoMap(t.headers)).length,12);
  const check = createCatalog([{...DEMO_CATALOG[1],setName:'Deep Forest'}]);
  const r = convert(t,{matcher:check}).rows[0];
  assert.deepEqual([r.status,r.matchStatus,r.item.quantity,r.item.finish,r.item.condition,r.item.language],
    ['review','matched',1,'foil','GD','EN']);
  assert.match(r.issues.join(' '), /Playset/);
  assert.equal(autoMap(['Set']).setName,undefined);
});

test('collection purchase cost stays private and never supplies a selling price', () => {
  const t = parseTable('Name,Set code,Set name,Collector number,Foil,Quantity,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency\n'
    + 'Copperwing,WDS,,34,normal,9,38.50,False,False,near_mint,en,EUR');
  const r = convert(t,{matcher});
  assert.equal(r.rows[0].matchStatus,'matched');
  assert.equal(r.rows[0].status,'review');
  assert.equal(r.rows[0].item.price,'');
  assert.equal(r.rows[0].item.quantity,9);
  assert.equal(JSON.stringify(r).includes('38.50'),false);
  assert.equal(parseTable(exportCsv(r)).rows.length,0);
});

test('a vendor error report is evidence for review, never a source of sale prices', () => {
  const t = parseTable('name,expansion,-,cn,foil,quantity,scryfallId,price,condition,language,error\n'
    + 'Copperwing,Deep Forest,,34,normal,9,,4.25,near_mint,en,Unknown expansion');
  const r = convert(t).rows[0];
  assert.equal(r.item.number,'34');
  assert.equal(r.item.price,'');
  assert.equal(r.item.sourceError,'Unknown expansion');
  assert.equal(r.status,'review');
  assert.equal(convert(t, {map:{...autoMap(t.headers), price:7}}).rows[0].status,'review');
});

test('no invented stock, sale price, condition, language or finish in catalogue data', () => {
  const r = convert(parseTable('cardmarketId,name,collectorNumber,expansionCode\n91001,Juniper Warden,17,WDS'),{matcher}).rows[0];
  assert.equal(r.status,'review');
  assert.equal(r.matchStatus,'matched');
  assert.equal(r.issues.length,5);
});

test('price, quantity, and language handling is strict', () => {
  const {item,status} = one('€ 02,5');
  assert.deepEqual([item.quantity,item.price,item.currency,item.language,item.condition,item.listingId,status],
    [4,'2.50','EUR','ES','NM','001','ready']);
  for (const bad of ['0','-1','1,000','1.345','1e3','1.2.3','2 000','USD 3 EUR','£5£','$5']) {
    assert.equal(one(bad).status,'invalid',bad);
  }
  for (const bad of ['1.2','1e2','-2','99999999999']) assert.equal(one('1',bad).status,'invalid');
  assert.equal(one('1','0').status,'review');
  assert.equal(one('1','').status,'review');
  assert.equal(one('GBP 7.5').item.currency,'GBP');
  assert.equal(run('91001;1;2.50;English;NM;0;X;', {defaultCurrency:'USD'})[0].item.currency,'USD');
  assert.equal(run('91001;1;2.50;unknown;ungraded;maybe;X;')[0].status,'review');
});

test('name alone, mismatched and unknown printings stay out of ready.csv', () => {
  for (const id of ['010','777777']) assert.notEqual(run(id + ';1;1;EN;NM;1;A;')[0].status,'ready');
  assert.equal(run('91005;1;5;EN;NM;1;A;')[0].matchStatus,'conflict');
  assert.equal(convert(parseTable('name,quantity,price,foil,lang,grade\nCopperwing,1,2.4,no,EN,MT')).rows[0].status,'review');
  const r = run('91001;1;5;EN;NM;0;X;', {matcher:undefined})[0];
  assert.equal(r.matchStatus,'unchecked');
});

test('duplicate SKUs hold every occurrence and never merge quantities', () => {
  const r = run('91001;1;3;EN;NM;0;A;\n91002;4;4;ES;GD;0;A;\n91002;4;4;ES;GD;0;B;');
  assert.deepEqual(r.map(row => row.status),['review','review','ready']);
  assert.deepEqual(r.map(row => row.item.quantity),[1,4,4]);
  const dup = '91001;1;1;EN;NM;0;;';
  assert.equal(run(dup + '\n' + dup)[0].status,'review');
});

test('keep formula-like text in JSON, escape it in review CSV', () => {
  for (const prefix of ['=','-','+','@','＝']) {
    const row = one('1','2',' '+prefix+'TEST');
    assert.equal(row.status,'review');
    const data = parseTable(exportCsv({rows:[row]}, {mode:'all'}));
    assert.equal(data.rows[0].cells[data.headers.indexOf('comment')],"'"+prefix+'TEST');
    assert.equal(row.item.comment,prefix+'TEST');
  }
});

test('hold special copies and flags with unsupported vocabulary', () => {
  for (const flag of ['misprint','firstEdition','signed','altered','playset']) {
    for (const value of ['sí','1','unsure']) {
      const row = convert(parseTable('idProduct,qty,price,foil,language,condition,'+flag+'\n91001,1,2.00,1,ES,NM,'+value),{matcher}).rows[0];
      assert.equal(row.status,'review');
    }
  }
});
