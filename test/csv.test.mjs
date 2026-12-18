import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTable } from '../src/csv.mjs';
import { FIELDS, autoMap, readFields } from '../src/fields.mjs';

test('preserves quotes, embedded line endings and physical line numbers', () => {
  const csv = '\uFEFF\r\n"Name, English";Amount;Price;Note\r\n'
    + '"Example, ""Blue""";02;3,50;"shelf A\r\nrow 2"\r\n'
    + '\r\n\r\nOther;1;0,01;';
  assert.deepEqual(parseTable(csv), {
    headers: ['Name, English', 'Amount', 'Price', 'Note'],
    delimiter: ';',
    rows: [
      { line: 3, cells: ['Example, "Blue"', '02', '3,50', 'shelf A\r\nrow 2'] },
      { line: 7, cells: ['Other', '1', '0,01', ''] },
    ],
  });
});

test('detects CSV, TSV, pipe and semicolon using the header, not the data', () => {
  for (const delimiter of [',', ';', '|', '\t']) {
    for (const eol of ['\r', '\n', '\r\n']) {
      const csv = ['  Name ', ' Price '].join(delimiter) + eol
        + ['"Example, Test; |\t"', '"5,10"'].join(delimiter) + eol;
      const result = parseTable(csv);
      assert.equal(result.delimiter, delimiter);
      assert.deepEqual(result.headers, ['Name', 'Price']);
      assert.deepEqual(result.rows, [{ line: 2, cells: ['Example, Test; |\t', '5,10'] }]);
    }
  }
});

test('honours Excel sep directives and explicit choices on ambiguous headers', () => {
  for (const prefix of ['sep=;', '"SEP=;"']) {
    const text = '\uFEFF' + prefix + '\nName;Price, EUR\nA;1,20';
    const result = parseTable(text);
    assert.equal(result.delimiter, ';');
    assert.deepEqual(result.rows, [{ line: 3, cells: ['A', '1,20'] }]);
    assert.throws(() => parseTable(text, { delimiter: ',' }), /conflicts/);
  }
  assert.throws(() => parseTable('Name;Price, EUR\nA;0,25'), /Several delimiters/);
  const chosen = parseTable('Name;Price, EUR\nA;0,25', { delimiter: ';' });
  assert.deepEqual(chosen.rows[0].cells, ['A', '0,25']);
  assert.throws(() => parseTable('a,b', { delimiter: 'x' }), RangeError);
});

test('rejects structural errors, retaining source line references', () => {
  for (const [csv, message] of [
    ['', /empty/], [' \n\r\n', /empty/], ['a\0b', /encoding/], ['a\uFFFD', /encoding/],
    [',Price', /Line 1: empty header/], ['Name, NAME ', /duplicate header/],
    ['Name,Price\nabc,def,ghi', /Line 2: too many/],
    ['Name,Price\n"multi\nline",5\nabc', /Line 4: expected/],
    ['a,b\na"b,2', /Line 2: quote/],
    ['a,b\n"a"b,2', /Line 2: unexpected/],
    ['a,b\n"a\nb,2', /Line 2: unclosed/],
  ]) {
    assert.throws(() => parseTable(csv), message);
  }
  assert.deepEqual(parseTable('Name,Price\n').rows, []);
});

test('maps Cardmarket-style columns while retaining identifiers as strings', () => {
  const table = parseTable(
    'idArticle;idProduct;Name;Expansion;Language;Condition;Count;Price;isFoil;isSigned;isAltered;isPlayset;isFirstEd;Comments\n'
    + '000147;000914;Mock Card;Test Set;English;NM;4;1,99;0;0;0;1;0;"Box B; Row 12"',
  );
  assert.deepEqual(readFields(table.rows[0].cells, autoMap(table.headers)), {
    listingId: '000147', productId: '000914', name: 'Mock Card', setName: 'Test Set',
    language: 'English', condition: 'NM', quantity: '4', price: '1,99', finish: '0',
    signed: '0', altered: '0', playset: '1', firstEdition: '0', comment: 'Box B; Row 12',
  });
});

test('maps ManaBox-style exports without assuming purchase price is a selling price', () => {
  const headers = [
    'Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'ManaBox ID',
    'Scryfall ID', 'Purchase price', 'Misprint', 'Altered', 'Condition', 'Language', 'Purchase price currency',
  ];
  assert.deepEqual(autoMap(headers), {
    name: 0, setCode: 1, setName: 2, number: 3, finish: 4, quantity: 6,
    scryfallId: 8, misprint: 10, altered: 11, condition: 12, language: 13,
  });
});

test('carries misprint flags and leaves catalogues without stock or selling prices', () => {
  const headers = ['Name', 'CardmarketId', 'Expansion Code', 'Expansion', 'Scryfall ID',
    'Collector Number', 'Rarity', 'TCGplayer ID', 'Reference Price'];
  assert.deepEqual(autoMap(headers), {
    name: 0, productId: 1, setCode: 2, setName: 3, scryfallId: 4, number: 5,
  });
  assert.deepEqual(readFields(['sí'], autoMap(['Error de impresión'])), { misprint: 'sí' });
  assert.deepEqual(readFields(['1'], autoMap(['isMisprint'])), { misprint: '1' });
});

test('maps Spanish accents, casing and separators', () => {
  const headers = [
    'SKU', 'ID producto MKM', 'Nombre de la carta', 'CÓDIGO EDICIÓN', 'Número de coleccionista',
    'Idioma', 'Estado', 'Acabado', 'Cantidad', 'Precio de venta', 'Moneda', 'Ubicación', 'Notas',
  ];
  assert.deepEqual(autoMap(headers), {
    listingId: 0, productId: 1, name: 2, setCode: 3, number: 4, language: 5, condition: 6,
    finish: 7, quantity: 8, price: 9, currency: 10, location: 11, comment: 12,
  });
});

test('never guesses an ambiguous column or sells at a guide value', () => {
  assert.deepEqual(autoMap([
    'ID', 'Product ID', 'Scryfall Oracle ID', 'SKU', 'Article ID', 'Offer ID',
    'Price', 'Sell price', 'Qty', 'Count', 'Name',
  ]), { name: 10 });
  assert.deepEqual(autoMap([
    'Guide Price', 'Trend', 'Cardmarket price', 'Average Price', 'Low Price', 'Buy Price',
    'Cost', 'Price USD', 'Price ($)', 'Precio de compra', '__proto__', 'constructor',
  ]), {});
});

test('canonical mappings round-trip and manual selections are validated', () => {
  assert.deepEqual(autoMap(FIELDS.map(f => f.key)), Object.fromEntries(FIELDS.map((f, i) => [f.key, i])));
  assert.deepEqual(autoMap(FIELDS.map(f => f.label)), autoMap(FIELDS.map(f => f.key)));
  assert.deepEqual(readFields([' 0001 ', '2,45'], {
    listingId: '0', price: 1, name: -1, location: '', comment: '-1', bogus: 1,
  }), { listingId: '0001', price: '2,45' });
  assert.throws(() => readFields(['a'], { price: 0, name: '0' }), /mapped more than once/);
  for (const value of [-2, 1, 0.1, '0.2', 'NaN', '  ', false]) {
    assert.throws(() => readFields(['a'], { name: value }), /Invalid column/);
  }
});
