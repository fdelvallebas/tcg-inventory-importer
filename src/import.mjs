import { autoMap, FIELDS, hasMultipleListingIds, isPowerToolsStock, readFields } from './fields.mjs';

const token = s => String(s ?? '').normalize('NFKD').replace(/\p{M}/gu,'')
  .trim().toLowerCase().replace(/[\s_]+/g,'').replace(/([a-z])-(?=[a-z])/g,'$1');
const aliases = groups => new Map(Object.entries(groups).flatMap(([code, names]) =>
  [code, ...names.split('|')].map(name => [token(name), code])));

const languages = aliases({
  EN:'English|Inglés|ENG', ES:'Español|Castellano|Spanish|SPA', FR:'French|Français|Francés',
  DE:'German|Deutsch|Alemán', IT:'Italian|Italiano', PT:'Portuguese|Português',
  JA:'JP|Japanese|Japonés|日本語', KO:'KR|Korean|Coreano', RU:'Russian|Ruso',
  'ZH-HANS':'ZHS|Chinese Simplified|Simplified Chinese|Chino simplificado',
  'ZH-HANT':'ZHT|Chinese Traditional|Traditional Chinese|Chino tradicional',
  HE:'Hebrew|Hebreo', LA:'Latin', GR:'Ancient Greek', AR:'Arabic', SA:'Sanskrit', PH:'Phyrexian'
});
const conditions = aliases({
  MT:'Mint', NM:'Near Mint', EX:'Excellent|Excelente', GD:'Good|Bueno',
  LP:'Light Played|Lightly Played', PL:'Played|Jugado', PO:'Poor',
  MP:'Moderately Played', HP:'Heavily Played', DMG:'Damaged|Dañado'
});
const booleans = aliases({true:'1|yes|sí|y|s|x', false:'0|no|n'});
const finishes = aliases({
  nonfoil:'normal|regular|no foil|standard|false|0|no|n',
  foil:'true|1|yes|sí|y|s|x', etched:'foil etched|etched foil'
});
const currencyCodes = { '€':'EUR', '£':'GBP', EUR:'EUR', GBP:'GBP', USD:'USD' };
const fieldKeys = FIELDS.map(f => f.key);
const csvRisk = /^[\s\u0000-\u001f\ufeff]*[=+\-@＝＋－＠]/u;

function pricing(item, defaultCurrency, header, review, invalid) {
  const hint = /\bEUR\b|€/i.test(header) ? 'EUR' : '';
  const explicit = item.currency.toUpperCase();
  const amount = item.price.toUpperCase();
  const affix = /^(EUR|GBP|USD|€|£|\$)\s*|\s*(EUR|GBP|USD|€|£|\$)$/g;
  const markers = Array.from(amount.matchAll(affix), m => m[1] || m[2]);
  const codes = [hint,explicit,...markers].filter(x => x && x !== '$');
  const resolved = new Set(codes.map(c => Object.hasOwn(currencyCodes,c) ? currencyCodes[c] : c));
  item.currency = [...resolved][0] || defaultCurrency;
  if (!['EUR','GBP','USD'].includes(item.currency)) review('Confirm the currency. Only EUR, USD and GBP are supported.');
  if (resolved.size > 1 || (markers.includes('$') && item.currency !== 'USD')) invalid('Conflicting currency information.');
  if (!amount) { review('Add a selling price.'); return; }
  // Reject ambiguous grouping such as 1,000. Do not round or convert currencies.
  const parts = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(amount.replace(affix,'').trim());
  if (!parts || markers.length > 1 || (+parts[1] === 0 && !Number(parts[2]))) {
    invalid('Use a positive price with at most two decimals and no thousands separator.');
  } else item.price = String(Number(parts[1])) + '.' + (parts[2] || '').padEnd(2,'0');
}

function normalise(row, map, matcher, defaultCurrency, profile) {
  const raw = readFields(row.cells, map);
  const item = Object.fromEntries(fieldKeys.map(key => [key, raw[key] ?? '']));
  const issues = [];
  let status = 'ready';
  const review = issue => { if (status === 'ready') status = 'review'; issues.push(issue); };
  const invalid = issue => { status = 'invalid'; issues.push(issue); };

  if (!item.quantity) review('Add available quantity.');
  else if (!/^\d{1,9}$/.test(item.quantity)) invalid('Quantity must be a non-negative whole number.');
  else {
    item.quantity = Number(item.quantity);
    if (!item.quantity) review('Zero quantity. Confirm the item is out of stock.');
  }
  pricing(item, defaultCurrency, profile.priceHeader, review, invalid);
  if (profile.ambiguousListingId) review('Multiple listing ID columns. Map the seller’s unique listing ID.');
  if (profile.emptyFoilIsRegular && raw.finish === '') item.finish = 'nonfoil';
  if (item.sourceError) review('Previous import failed. Check the original error and confirm the corrected row.');
  item.setCode = item.setCode.toUpperCase();
  item.scryfallId = item.scryfallId.toLowerCase();
  if (item.productId && !/^[1-9]\d*$/.test(item.productId)) invalid('Expected a positive Cardmarket product ID.');
  for (const [field, values] of [['language', languages], ['condition', conditions], ['finish', finishes]]) {
    const value = values.get(token(item[field]));
    if (value) item[field] = value;
    else review(item[field] ? 'Check unknown ' + field + '.' : 'Add ' + field + '.');
  }
  for (const field of ['signed','altered','misprint','playset','firstEdition']) {
    if (!item[field]) continue;
    const value = booleans.get(token(item[field]));
    if (value == null) review('Check the ' + field + ' flag.');
    else {
      item[field] = value;
      if (value === 'true') review(field === 'playset'
        ? 'Playset. Confirm units and whether price is per set.'
        : 'Special copy. Check ' + field + ' before listing.');
    }
  }
  const hasIdentity = item.productId || item.scryfallId || item.name ||
    ((item.setCode || item.setName) && item.number);
  let matchStatus = 'unchecked';
  if (!hasIdentity) invalid('Missing card identity. Supply a printing ID or set and collector number.');
  else if (matcher) {
    const result = matcher(item);
    matchStatus = result.status;
    // A missing collector-number column is different from a verified blank.
    if (matchStatus === 'source' && raw.number == null) matchStatus = 'conflict';
    if (matchStatus === 'matched') {
      for (const k of ['name','productId','scryfallId','setCode','setName','number']) {
        if (!item[k] && result.match[k] != null) item[k] = String(result.match[k]);
      }
    } else if (matchStatus === 'source') {
      const printed = result.match.printedLanguage;
      if (printed && languages.get(token(printed)) !== item.language) {
        review('Check printed language. Catalogue shows ' + printed + '. Confirm the physical copy.');
      }
    } else if (matchStatus === 'ambiguous') review('Ambiguous printing. Add the exact version or ID.');
    else if (matchStatus === 'conflict') review('Catalogue conflict. Check IDs, name, set, number, language and finish.');
    else review('No printing found in this catalogue.');
  } else if (!item.productId && !item.scryfallId && !((item.setCode || item.setName) && item.number)) {
    review('Name alone cannot identify a printing.');
  }
  if (fieldKeys.some(key => csvRisk.test(String(item[key])))) review('Potential spreadsheet formula. Check text fields.');
  return { line: row.line, status, matchStatus, issues, item };
}

/** A dry run. The same snapshot always produces the same result. Never merge stock implicitly. */
export function convert(table, { map = autoMap(table.headers), matcher, defaultCurrency = 'EUR' } = {}) {
  const powerTools = isPowerToolsStock(table.headers);
  const profile = {
    priceHeader: table.headers[map.price] || '',
    ambiguousListingId: hasMultipleListingIds(table.headers) && !table.headers[map.listingId],
    emptyFoilIsRegular: powerTools && table.headers[map.finish]?.toLowerCase() === 'isfoil'
  };
  const seen = new Map();
  const rows = table.rows.map(row => {
    const result = normalise(row, map, matcher, defaultCurrency, profile);
    const i = result.item;
    const key = i.listingId ? 'sku:' + i.listingId : 'row:' + JSON.stringify(i);
    const first = seen.get(key);
    if (first) {
      const problem = i.listingId ? 'Repeated listing ID.' : 'Possible duplicate row without a listing ID.';
      for (const ref of [first,result]) {
        if (ref.status === 'ready') ref.status = 'review';
        if (!ref.issues.includes(problem)) ref.issues.push(problem);
      }
    } else seen.set(key, result);
    return result;
  });
  const used = new Set(Object.values(map).filter(v => v !== '' && v != null).map(Number));
  return { version: 1, catalogueChecked: !!matcher, defaultCurrency,
    emptyFoilIsRegular: !!profile.emptyFoilIsRegular,
    unmappedHeaders: table.headers.filter((h,i) => !used.has(i)), rows };
}

function quoteCell(value) {
  const text = String(value ?? '');
  const safe = csvRisk.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"','""') + '"';
}

export function exportCsv(result, {mode = 'ready'} = {}) {
  if (!['ready','all'].includes(mode)) throw new TypeError('Expected ready or all.');
  const fields = mode === 'all' ? ['line','status','matchStatus','issues',...fieldKeys] : fieldKeys;
  const lines = [fields.map(quoteCell).join(',')];
  for (const row of result.rows) {
    if (mode === 'ready' && row.status !== 'ready') continue;
    const values = fieldKeys.map(k => row.item[k]);
    if (mode === 'all') values.unshift(row.line,row.status,row.matchStatus,row.issues.join(' '));
    lines.push(values.map(quoteCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
