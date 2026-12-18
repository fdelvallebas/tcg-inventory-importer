// Only exact normalised aliases qualify. In particular, "price" must not
// match "purchase price", "price trend" or an arbitrary guide value.
const definitions = [
  ['listingId', 'Listing ID / SKU', [
    'idArticle', 'article ID', 'offer ID', 'SKU', 'seller SKU', 'item ID', 'stock ID',
    'external ID', 'id artículo', 'id de artículo', 'id anuncio', 'referencia interna',
  ]],
  ['productId', 'Cardmarket product ID', [
    'idProduct', 'Cardmarket ID', 'Cardmarket product ID', 'Cardmarket idProduct',
    'MKM product ID', 'MKM ID', 'MCM ID', 'MCM product ID', 'ID Cardmarket', 'ID MKM',
    'ID producto Cardmarket', 'ID producto MKM',
  ]],
  ['scryfallId', 'Scryfall printing ID', ['Scryfall UUID', 'ID Scryfall', 'Scryfall printing ID']],
  ['name', 'Card name', [
    'card', 'card name', 'product name', 'name (English)', 'English name',
    'nombre', 'carta', 'nombre de carta', 'nombre de la carta', 'nombre carta', 'nombre del producto',
  ]],
  ['setCode', 'Set code', ['expansion code', 'edition code', 'código de edición', 'código edición',
    'código expansión', 'código de expansión', 'código del set', 'código set']],
  ['setName', 'Set / expansion name', [
    'expansion', 'expansion name', 'edition', 'edition name', 'edición', 'nombre de la edición',
    'nombre de expansión', 'nombre de la expansión', 'nombre del set',
  ]],
  ['number', 'Collector number', [
    'collector number', 'collector no', 'collector #', 'card number', 'card no', 'card #', 'cn',
    'número', 'número coleccionista', 'número de coleccionista', 'número carta', 'número de carta',
  ]],
  ['finish', 'Finish / foil', ['foil', 'isFoil', 'foiling', 'acabado', 'es foil', 'brillante']],
  ['language', 'Language', ['lang', 'language code', 'card language', 'idioma', 'lengua', 'código idioma']],
  ['condition', 'Condition', ['grade', 'card condition', 'estado', 'condición', 'estado carta', 'estado de la carta']],
  ['quantity', 'Quantity', [
    'count', 'amount', 'qty', 'copies', 'stock', 'available', 'available quantity', 'quantity available',
    'cantidad', 'copias', 'unidades', 'existencias', 'disponible', 'cantidad disponible', 'stock disponible',
  ]],
  ['price', 'Selling price', [
    'price EUR', 'price €', 'unit price', 'selling price', 'sale price', 'sell price', 'asking price',
    'listing price', 'your price', 'precio', 'precio EUR', 'precio €', 'precio de venta', 'precio venta',
    'precio unitario', 'tu precio',
  ]],
  ['currency', 'Currency', ['currency code', 'price currency', 'moneda', 'divisa', 'código moneda']],
  ['location', 'Stock location', [
    'stock location', 'storage location', 'storage', 'bin', 'box', 'ubicación', 'almacén', 'localización', 'caja',
  ]],
  ['comment', 'Comment', [
    'comments', 'note', 'notes', 'remarks', 'description', 'comentario', 'comentarios', 'nota', 'notas', 'descripción',
  ]],
  ['signed', 'Signed', ['isSigned', 'firmada', 'firmado', 'autographed']],
  ['altered', 'Altered', ['isAltered', 'alterada', 'alterado', 'modificada', 'modificado']],
  ['misprint', 'Misprint', [
    'isMisprint', 'misprinted', 'isMisprinted', 'error de impresión', 'error impresión',
    'impresión errónea', 'mal impresa', 'mal impreso',
  ]],
  ['playset', 'Playset', ['isPlayset', 'es playset']],
  ['firstEdition', 'First edition', ['first ed', 'isFirstEd', 'isFirstEdition', '1st edition', 'primera edición']],
  ['sourceError', 'Previous import error', ['error', 'import error', 'error de importación']],
];

export const FIELDS = definitions.map(([key, label]) => ({ key, label }));

function normalise(header) {
  return header.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s._()\-/:]+/g, '');
}

const aliases = new Map();
for (const [key, label, names] of definitions) {
  // "Product ID" also occurs in exports from unrelated e-commerce systems.
  // Require either a Cardmarket-specific alias or the canonical camelCase.
  if (key !== 'productId') aliases.set(normalise(key), key);
  aliases.set(normalise(label), key);
  for (const name of names) aliases.set(normalise(name), key);
}

// Distinguish the full singles stock download from the PowerTools example,
// product catalogue, error reports and ordinary spreadsheets. Only the full
// export has a verified empty/true encoding for isFoil.
export function isPowerToolsStock(headers) {
  const names = new Set(headers.map(h => h.trim().toLowerCase()));
  return ['cardmarketid','quantity','name','set','setcode','cn','condition','language',
    'isfoil','isplayset','issigned','price','comment','namede','namees','namefr',
    'nameit','rarity','listedat'].every(h => names.has(h));
}

export function hasMultipleListingIds(headers) {
  return headers.filter(h => aliases.get(normalise(h)) === 'listingId').length > 1;
}

/** Multiple plausible columns for a field require an explicit choice. */
export function autoMap(headers) {
  const mapped = {};
  const seen = new Set();
  // The PowerTools example uses "set" for a full expansion name. In
  // other files "set" could be a code, so leave that decision to the user.
  const columns = new Set(headers.map(normalise));
  const powerTools = isPowerToolsStock(headers) || ['idproduct','quantity','isfoil','isplayset','isfirsted']
    .every(column => columns.has(column));
  for (const [index, header] of headers.entries()) {
    const key = powerTools && normalise(header) === 'set' ? 'setName'
      : header === 'productId' ? 'productId' : aliases.get(normalise(header));
    if (!key) continue;
    if (seen.has(key)) delete mapped[key];
    else mapped[key] = index;
    seen.add(key);
  }
  // An error report may have carried a collection cost into its generic
  // price column. It is unsafe to offer those amounts as asking prices.
  if (mapped.sourceError !== undefined && normalise(headers[mapped.sourceError]) !== 'sourceerror' &&
      mapped.price !== undefined &&
      ['price','precio'].includes(normalise(headers[mapped.price]))) delete mapped.price;
  return mapped;
}

/** Accept a zero-based column map, including values from HTML select elements. */
export function readFields(cells, map) {
  const fields = {};
  const used = new Set();
  for (const { key } of FIELDS) {
    if (!Object.hasOwn(map, key)) continue;
    const raw = map[key];
    if (raw == null || raw === '' || raw === -1 || raw === '-1') continue;
    const index = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) {
      throw new RangeError(`Invalid column for ${key}.`);
    }
    if (used.has(index)) throw new RangeError(`Column ${index + 1} is mapped more than once.`);
    used.add(index);
    fields[key] = cells[index].trim();
  }
  return fields;
}
