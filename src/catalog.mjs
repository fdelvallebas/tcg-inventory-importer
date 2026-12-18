// Printing identity is separate from seller listing IDs, language, condition and price.
// In particular, keep collector numbers as text. "22", "022" and "22★" may differ.
const key = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
const pair = (edition, number) => edition + '\0' + number;
const names = item => [item.name, item.nameEs, ...(item.aliases ?? [])];
const sets = item => [item.setName, ...(item.setAliases ?? [])];
const ids = item => [item.scryfallId, item.scryfallIdEs];
const includes = (values, target) => values.some(value => key(value) === target);

function assertEntry(item, index) {
  const invalid = field => { throw new TypeError(`Invalid catalogue entry ${index + 1}: ${field}`); };
  if (!item || typeof item !== 'object' || Array.isArray(item)) invalid('expected an object');
  if ('sourceProduct' in item) {
    if (item.sourceProduct !== true || !/^[1-9]\d*$/.test(item.productId) ||
        typeof item.number !== 'string' || !key(item.setName) ||
        item.scryfallId || item.scryfallIdEs || item.powerTools ||
        item.aliases || item.setAliases || item.languages || item.nameEs) invalid('sourceProduct');
    if (item.printedLanguage != null && (typeof item.printedLanguage !== 'string' ||
        !key(item.printedLanguage))) invalid('printedLanguage');
  }
  for (const field of ['name', 'setCode']) {
    if (!key(item[field])) invalid(field);
  }
  if (!item.sourceProduct && !key(item.number)) invalid('number');
  for (const field of ['name', 'nameEs', 'scryfallId', 'scryfallIdEs', 'setCode', 'setName']) {
    if (item[field] != null && typeof item[field] !== 'string') invalid(field);
  }
  for (const field of ['number', 'productId']) {
    const v = item[field];
    if (v != null && typeof v !== 'string' && !Number.isSafeInteger(v)) invalid(field);
  }
  for (const field of ['finishes', 'aliases', 'setAliases', 'languages']) {
    const v = item[field];
    if (field !== 'finishes' && v == null) continue;
    if (!Array.isArray(v) || v.some(s => typeof s !== 'string' || !key(s))) invalid(field);
    if (field === 'finishes' && !v.length) invalid(field);
  }
  if (item.powerTools != null) {
    const labels = item.powerTools;
    if (!key(item.productId) || !key(item.scryfallId)) invalid('PowerTools needs both IDs');
    for (const field of ['name', 'setCode', 'setName', 'number']) {
      if (typeof labels[field] !== 'string' || (field !== 'number' && !key(labels[field]))) {
        invalid(`powerTools.${field}`);
      }
    }
  }
}

// Keep singletons compact. Repeated IDs are genuine for some product variants.
function indexValue(index, k, item) {
  if (!k) return;
  const previous = index.get(k);
  if (!previous) index.set(k, item);
  else if (Array.isArray(previous)) {
    if (previous.at(-1) !== item) previous.push(item);
  } else if (previous !== item) index.set(k, [previous, item]);
}

/**
 * Index a read-only array of printings once. The returned function never changes
 * the row or catalogue. It checks every supplied identifier and printing field.
 * The importer must separately validate required listing fields such as finish.
 */
export function createCatalog(entries) {
  if (!Array.isArray(entries)) throw new TypeError('Expected an array of catalogue entries');
  const product = new Map(), scryfall = new Map(), name = new Map(), collector = new Map();
  const source = new Map();
  for (const [i, item] of entries.entries()) {
    assertEntry(item, i);
    // Product-only records never populate the printing or collector indexes.
    // Reject overlapping IDs in either input order rather than masking a conflict.
    const id = key(item.productId);
    if (source.has(id) || (item.sourceProduct && product.has(id))) {
      throw new TypeError(`Overlapping source product ID at catalogue entry ${i + 1}`);
    }
    if (item.sourceProduct) {
      source.set(id, item);
      continue;
    }
    indexValue(product, key(item.productId), item);
    for (const id of ids(item)) indexValue(scryfall, key(id), item);
    for (const label of names(item)) indexValue(name, key(label), item);
    for (const edition of [item.setCode, ...sets(item)]) {
      if (key(edition)) indexValue(collector, pair(key(edition), key(item.number)), item);
    }
  }

  return function matchPrinting(row) {
    const productId = key(row.productId), scryfallId = key(row.scryfallId);
    const setCode = key(row.setCode), setName = key(row.setName), number = key(row.number);
    const label = key(row.name), finish = key(row.finish), language = key(row.language);
    const record = source.get(productId);
    if (record) {
      const candidates = [record];
      // Only a complete, exact vendor tuple can verify the source product.
      // A deliberately blank number is significant. Never infer a printing ID.
      if (scryfallId || label !== key(record.name) || setCode !== key(record.setCode) ||
          setName !== key(record.setName) || row.number == null || number !== key(record.number) ||
          !includes(record.finishes, finish)) return { status: 'conflict', candidates };
      return { status: 'source', candidates, match: record };
    }
    const numbered = (setCode || setName) && number;
    const strong = productId || scryfallId || numbered;
    const hit = (productId && product.get(productId)) ||
      (scryfallId && scryfall.get(scryfallId)) ||
      (numbered && collector.get(pair(setCode || setName, number))) ||
      (!strong && label && name.get(label));
    if (!hit) return { status: 'unmatched', candidates: [] };

    const pool = Array.isArray(hit) ? hit : [hit];
    const candidates = [];
    for (const item of pool) {
      if (productId && key(item.productId) !== productId) continue;
      if (scryfallId && !includes(ids(item), scryfallId)) continue;
      if (finish && !includes(item.finishes, finish)) continue;
      if (language && item.languages && !includes(item.languages, language)) continue;
      if (language && language !== 'es' && scryfallId && scryfallId === key(item.scryfallIdEs)) continue;
      // Some alternate set names are also in the base archive. If a distinct
      // vendor label is supplied, use that complete tuple for the gap fill.
      const pt = item.powerTools;
      const vendorLabel = pt && (
        (setName && setName === key(pt.setName) && setName !== key(item.setName)) ||
        (label && label === key(pt.name) && label !== key(item.name)));
      if (!vendorLabel && (!label || includes(names(item), label)) &&
          (!setCode || key(item.setCode) === setCode) &&
          (!setName || includes(sets(item), setName)) &&
          (!number || key(item.number) === number)) {
        candidates.push(item);
        continue;
      }

      // The vendor labels form one alternate tuple, never four independent
      // aliases. Only an ID can unlock it. Do not mix in canonical labels
      // when filling the user's missing fields, even if a number is blank.
      if (!pt || !(productId || scryfallId)) continue;
      if (scryfallId && scryfallId !== key(item.scryfallId)) continue;
      if (label && key(pt.name) !== label) continue;
      if (setCode && key(pt.setCode) !== setCode) continue;
      if (setName && key(pt.setName) !== setName) continue;
      if (number && key(pt.number) !== number) continue;
      candidates.push({ ...item, name: pt.name, setCode: pt.setCode, setName: pt.setName, number: pt.number });
    }
    if (!candidates.length) return { status: 'conflict', candidates: pool.slice() };
    if (!strong || candidates.length > 1) return { status: 'ambiguous', candidates };
    return { status: 'matched', candidates, match: candidates[0] };
  };
}
