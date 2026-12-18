import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTable } from '../src/csv.mjs';
import { autoMap } from '../src/fields.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { convert, exportCsv } from '../src/import.mjs';

// Fictional listings in the complete singles stock layout.
const stock = `"cardmarketId","quantity","name","set","setCode","cn","condition","language","isFoil","isPlayset","isSigned","price","comment","nameDE","nameES","nameFR","nameIT","rarity","listedAt"
111,2,"Moon Cradle","North Sky","XYZ",003,NM,Spanish,,,,1.30,,,,,,Common,
111,1,"Moon Cradle","North Sky","XYZ",003,EX,English,true,,,2.35,,,,,,Common,`;
const matcher = createCatalog([{productId:'111', name:'Moon Cradle', setName:'North Sky',
  setCode:'XYZ', number:'003', finishes:['nonfoil','foil']}]);

test('stock preserves distinct finishes, versions, quantity and unit prices', () => {
  const t = parseTable(stock);
  const r = convert(t,{matcher});
  assert.equal(r.emptyFoilIsRegular,true);
  assert.equal(autoMap(t.headers).setName,3);
  assert.deepEqual(r.rows.map(x=>[x.status,x.matchStatus,x.item.finish,x.item.language,
    x.item.condition,x.item.number,x.item.price,x.item.quantity,x.item.listingId]), [
    ['ready','matched','nonfoil','ES','NM','003','1.30',2,''],
    ['ready','matched','foil','EN','EX','003','2.35',1,'']
  ]);
  assert.equal(exportCsv(convert(parseTable(exportCsv(r)),{matcher})),exportCsv(r));
  const bad = convert(parseTable(stock.replace('North Sky','South Sky')),{matcher});
  assert.equal(bad.rows[0].matchStatus,'conflict');
  assert.equal(bad.rows[0].status,'review');
});

test('never assume blank is regular outside the verified stock field', () => {
  const t = parseTable(stock);
  const custom = {...autoMap(t.headers),finish:12};
  delete custom.comment;
  const empty = {...autoMap(t.headers)};
  delete empty.finish;
  for (const r of [convert(t,{map:custom}),convert(t,{map:empty}),
    convert(parseTable(stock.replace('listedAt','other'))),
    convert(parseTable('cardmarketId,quantity,price,isFoil,condition,language\n111,1,1.30,,EX,ES'))]) {
    assert.equal(r.emptyFoilIsRegular,false);
    assert.equal(r.rows[0].status,'review');
    assert.equal(r.rows[0].item.finish,'');
  }
});

test('signed numbers are not silently converted to boolean flags', () => {
  const r = convert(parseTable('idProduct,qty,price,foil,lang,grade,isSigned\n111,1,1.30,-1,en,near-mint,-1'));
  assert.equal(r.rows[0].status,'review');
  assert.equal(r.rows[0].item.condition,'NM');
  assert.equal(r.rows[0].item.finish,'-1');
  assert.equal(r.rows[0].item.signed,'-1');
});

test('competing identifiers require explicit mapping before duplicate checks', () => {
  const t = parseTable('idArticle,SKU,idProduct,qty,price,foil,lang,grade\nA,X,111,1,1.30,1,EN,NM\nA,Y,111,3,1.20,0,EN,NM');
  const map = autoMap(t.headers);
  assert.equal(map.listingId,undefined);
  assert.ok(convert(t).rows.every(x=>x.status==='review'));
  assert.ok(convert(t,{map:{...map,listingId:0}}).rows.every(x=>x.issues.includes('Repeated listing ID.')));
  assert.ok(convert(t,{map:{...map,listingId:1}}).rows.every(x=>x.status==='ready'));
});
