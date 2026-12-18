import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../src/catalog.mjs';
import { parseTable } from '../src/csv.mjs';
import { convert, exportCsv } from '../src/import.mjs';

const source = {
  sourceProduct:true, productId:'302', name:'Snowfall (V.1)', setCode:'ICE', setName:'Winter',
  number:'003', finishes:['nonfoil']
};
const base = {
  productId:'303', scryfallId:'fictional', name:'Snowfall', setCode:'ICE', setName:'Winter',
  number:'003', finishes:['foil','nonfoil']
};
const row = { productId:'302', name:source.name, setCode:'ICE', setName:'Winter', number:'003', finish:'nonfoil' };
const match = createCatalog([source,base]);

test('a complete source product stays separate from a similarly numbered printing', () => {
  assert.deepEqual(match(row),{status:'source',match:source,candidates:[source]});
  assert.equal(match({setCode:'ICE',number:'003'}).match,base);
  assert.equal(match({name:source.name}).status,'unmatched');
  for (const extra of [
    {productId:'303'}, {scryfallId:'fictional'}, {scryfallId:'unknown'}, {finish:'foil'},
    {finish:''}, {name:'Snowfall'}, {name:'Snowfall (V.2)'}, {number:'3'}, {number:''},
    {setCode:'XYZ'}, {setName:'Summer'}, {setName:''}, {setCode:''}, {name:''}
  ]) {
    assert.equal(match({...row,...extra}).status,'conflict');
  }
});

test('source-only entries cannot claim printing IDs, translations or an indexed product', () => {
  for (const entries of [[base,{...source,productId:'303'}],[{...source,productId:'303'},base],[source,source]]) {
    assert.throws(()=>createCatalog(entries),/Overlapping/);
  }
  for (const extra of [
    {scryfallId:'fictional'}, {scryfallIdEs:'fictional-es'}, {aliases:['alias']}, {nameEs:'alias'},
    {productId:0}, {setName:''}, {number:3}, {printedLanguage:42}, {sourceProduct:false}
  ]) assert.throws(()=>createCatalog([{...source,...extra}]),/Invalid catalogue/);
});

test('a verified blank collector number cannot stand in for an absent column', () => {
  const matcher = createCatalog([{...source,number:''}]);
  assert.equal(matcher({...row,number:undefined}).status,'conflict');
  assert.equal(matcher(row).status,'conflict');
  const csv = 'idProduct,qty,name,setCode,setName,price,foil,lang,grade\n302,2,Snowfall (V.1),ICE,Winter,1,no,EN,NM';
  const missing = convert(parseTable(csv),{matcher}).rows[0];
  assert.equal(missing.status,'review');
  assert.equal(missing.matchStatus,'conflict');
  const result = convert(parseTable(csv.replace('grade','grade,cn')+','),{matcher});
  assert.equal(result.rows[0].status,'ready');
  assert.equal(result.rows[0].matchStatus,'source');
  assert.equal(result.rows[0].item.scryfallId,'');
  assert.equal(result.rows[0].item.number,'');
  assert.equal(exportCsv(convert(parseTable(exportCsv(result)),{matcher})),exportCsv(result));
});

test('source identity and listing readiness remain independent on a language mismatch', () => {
  const matcher = createCatalog([{...source,printedLanguage:'Phyrexian'}]);
  const csv = 'idProduct,qty,name,setCode,setName,cn,price,foil,lang,grade\n302,2,Snowfall (V.1),ICE,Winter,003,1,no,English,NM';
  const held = convert(parseTable(csv),{matcher});
  const [listing] = held.rows;
  assert.equal(listing.status,'review');
  assert.equal(listing.matchStatus,'source');
  assert.equal(listing.item.language,'EN');
  assert.match(listing.issues[0],/Check printed language.*Phyrexian/);
  assert.equal(parseTable(exportCsv(held)).rows.length,0);
  const all = exportCsv(held,{mode:'all'});
  assert.equal(exportCsv(convert(parseTable(all),{matcher}),{mode:'all'}),all);
  const [checked] = convert(parseTable(csv.replace('English','Phyrexian')),{matcher}).rows;
  assert.equal(checked.status,'ready');
  assert.equal(checked.item.language,'PH');
  assert.equal(checked.item.scryfallId,'');
});
