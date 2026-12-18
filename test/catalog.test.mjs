import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../src/catalog.mjs';
import { parseTable } from '../src/csv.mjs';
import { convert } from '../src/import.mjs';

const plain = {
  productId: '701', scryfallId: 'demo-1', scryfallIdEs: 'demo-1-es',
  name: 'Lantern of Fjords', nameEs: 'Farol de los fiordos',
  setCode: 'FK1', setName: 'Fjord Keepers', setAliases: ['Guardianes del fiordo'],
  number: '42', finishes: ['nonfoil']
};
const shiny = { ...plain, scryfallId: 'demo-2', scryfallIdEs: 'demo-2-es', number: '42★', finishes: ['foil'] };
const reprint = {
  name: 'Lantern of Fjords', setCode: 'FK2', setName: 'Fjord Keepers II',
  productId: 702, number: '042', scryfallId: 'demo-3', finishes: ['etched', 'foil'],
  languages: ['EN', 'ES']
};
const single = {
  name: 'Kite of the Cairn', setCode: 'FK1', number: '22a', finishes: ['nonfoil'],
  aliases: ['Cometa del túmulo']
};
const match = createCatalog([plain, shiny, reprint, single]);

test('one product may identify two different printings', () => {
  assert.deepEqual(match({ productId: '701' }), { status: 'ambiguous', candidates: [plain, shiny] });
  assert.equal(match({ productId: 701, finish: 'foil' }).match, shiny);
  assert.equal(match({ productId: '701', finish: 'nonfoil' }).match, plain);
  assert.equal(match({ productId: '701', number: '42★' }).match, shiny);
  assert.equal(match({ productId: '701', finish: 'etched' }).status, 'conflict');
});

test('strong IDs cannot override conflicting details or fall back on a similar name', () => {
  const row = { productId: '701', scryfallId: 'demo-1' };
  for (const extra of [
    { name: single.name }, { setCode: 'FK2' }, { setName: 'Fjord Keepers II' },
    { number: '042' }, { finish: 'foil' }, { productId: 702 }, { scryfallId: 'unknown' }
  ]) {
    const result = match({ ...row, ...extra });
    assert.equal(result.status, 'conflict');
    assert.ok(!result.match);
  }
  assert.equal(match({ productId: 999, name: plain.name }).status, 'unmatched');
  assert.equal(match({ scryfallId: 'unknown', setCode: 'FK1', number: '42' }).status, 'conflict');
});

test('exact set and collector number preserve suffixes and leading zeroes', () => {
  assert.equal(match({ setCode: 'fk1', number: '22a' }).match, single);
  assert.equal(match({ setCode: 'FK2', number: '042' }).match, reprint);
  assert.equal(match({ setCode: 'FK2', number: '42' }).status, 'unmatched');
  assert.equal(match({ setName: 'Guardianes del fiordo', number: '42★' }).match, shiny);
  assert.equal(match({ setName: 'FK1', number: '42' }).status, 'conflict');
});

test('Spanish names, canonical IDs and localised IDs are distinct from language', () => {
  assert.equal(match({ productId: '701', name: ' FAROL   DE LOS FIORDOS ', language: 'ES', finish: 'foil' }).match, shiny);
  assert.equal(match({ scryfallId: 'DEMO-1-ES', language: 'ES' }).match, plain);
  assert.equal(match({ scryfallId: 'demo-1-es', language: 'EN' }).status, 'conflict');
  assert.equal(match({ scryfallId: 'demo-1', language: 'ES' }).match, plain);
  assert.equal(match({ productId: 702, language: 'IT' }).status, 'conflict');
  assert.equal(match({ setCode: 'fk1', number: '22a', name: 'Cometa del tu\u0301mulo' }).match, single);
});

test('insufficient evidence never selects the only candidate by accident', () => {
  assert.deepEqual(match({}), { status: 'unmatched', candidates: [] });
  assert.equal(match({ name: single.name, setCode: 'FK1' }).status, 'ambiguous');
  assert.equal(match({ name: 'Cometa del tumulo' }).status, 'unmatched');
  assert.equal(match({ name: plain.name, finish: 'etched' }).status, 'ambiguous');
  assert.equal(match({ listingId: '701', number: '42' }).status, 'unmatched');
  assert.equal(match({ scryfallId: 'demo-3' }).match, reprint);
});

test('lists of candidates are isolated, and malformed catalogues fail explicitly', () => {
  match({ productId: '701' }).candidates.pop();
  assert.equal(match({ productId: '701' }).candidates.length, 2);
  assert.throws(() => createCatalog({}), /array/);
  assert.throws(() => createCatalog([null]), /entry 1/);
  assert.throws(() => createCatalog([shiny, { ...plain, finishes: 'foil' }]), /entry 2: finishes/);
  assert.throws(() => createCatalog([{ ...shiny, aliases: [false] }]), /aliases/);
});

const vendor = { name: 'Fjord Lantern (V.2)', setCode: 'XFK', setName: 'Fjord Collectors', number: 'B42' };
const enriched = { ...shiny, powerTools: vendor };
const vendorMatch = createCatalog([plain, enriched, reprint]);

test('a vendor tuple requires a printing or product ID and honours every supplied identifier', () => {
  assert.equal(vendorMatch(vendor).status, 'unmatched');
  assert.equal(vendorMatch({ productId: '701', setName: vendor.setName }).match.scryfallId, shiny.scryfallId);
  assert.equal(vendorMatch({ scryfallId: shiny.scryfallId, ...vendor }).match.productId, shiny.productId);
  assert.equal(vendorMatch({ productId: '701', finish: 'foil', ...vendor }).match.number, vendor.number);
  assert.equal(vendorMatch({ productId: '701', finish: 'foil' }).match.number, shiny.number);
  for (const extra of [
    { scryfallId: 'demo-1' }, { scryfallId: 'unknown' }, { finish: 'nonfoil' },
    { productId: '702' }, { number: shiny.number }, { name: shiny.name },
    { setCode: shiny.setCode }, { setName: shiny.setName },
  ]) {
    assert.equal(vendorMatch({ productId: '701', ...vendor, ...extra }).status, 'conflict');
  }
});

test('a blank vendor number is preserved, never a wildcard for another variant', () => {
  const withBlank = createCatalog([{ ...shiny, powerTools: { ...vendor, number: '' } }]);
  const row = { productId: '701', setName: vendor.setName };
  assert.equal(withBlank(row).match.number, '');
  assert.equal(withBlank({ ...row, number: shiny.number }).status, 'conflict');
  assert.throws(() => createCatalog([{ ...enriched, scryfallId: '' }]), /both IDs/);
  assert.throws(() => createCatalog([{ ...enriched, productId: '' }]), /both IDs/);
  assert.throws(() => createCatalog([{ ...enriched, powerTools: { ...vendor, setCode: '' } }]), /setCode/);
});

test('a vendor label shared with the base aliases cannot be combined with a different collector number', () => {
  const overlap = createCatalog([{ ...enriched, setAliases: [vendor.setName] }]);
  const row = { productId: '701', setName: vendor.setName };
  assert.equal(overlap(row).match.number, vendor.number);
  assert.equal(overlap({ ...row, number: shiny.number }).status, 'conflict');
  assert.equal(overlap({ setName: vendor.setName, number: shiny.number }).status, 'conflict');
});

test('conversion retains the submitted alias and fills gaps from the same tuple', () => {
  const table = parseTable('idProduct,expansion,language,condition,foil,quantity,price\n701,Fjord Collectors,ES,NM,1,2,4.50');
  const [row] = convert(table, { matcher: vendorMatch }).rows;
  assert.equal(row.status, 'ready');
  assert.equal(row.item.scryfallId, shiny.scryfallId);
  for (const [k,v] of Object.entries(vendor)) assert.equal(row.item[k], v);
});
