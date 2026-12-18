import { parseTable } from './csv.mjs';
import { autoMap, FIELDS } from './fields.mjs';
import { createCatalog } from './catalog.mjs';
import { convert, exportCsv } from './import.mjs';
import { DEMO, DEMO_CATALOG } from './demo.mjs';

function startImporter() {
  const ui = id => document.getElementById(id);
  const number = count => count.toLocaleString('en-GB');
  const keys = new Map(FIELDS.map(f => [f.key, f.label]));
  const labels = { ready: 'Ready', review: 'Review', invalid: 'Invalid' };
  const pageSize = 25;
  const separators = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' };
  let file = null; // Never send file data to another process or persist it in local storage.
  let catalog = null;
  let result = null;
  let visible = [];
  let page = 0;
  let filter = 'all';
  let editing = null;
  let busy = false;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function alertUser(message = '') {
    ui('notice').textContent = message;
    ui('notice').hidden = !message;
    if (message) ui('notice').scrollIntoView({ block: 'nearest' });
  }

  async function run(label, action) {
    if (busy) return;
    busy = true;
    const active = document.activeElement;
    alertUser();
    ui('progress').textContent = label;
    ui('progress').hidden = false;
    ui('workspace').inert = true;
    try {
      await new Promise(resolve => setTimeout(resolve, 16));
      await action();
    } catch (error) {
      alertUser((error.message || 'Unable to open this file.') +
        (file ? ' The previous preview is still open.' : ''));
    } finally {
      ui('workspace').inert = false;
      ui('progress').hidden = true;
      busy = false;
      if (active && active.isConnected && document.activeElement === document.body) {
        active.focus({ preventScroll: true });
      }
    }
  }

  // Convert before swapping a file or catalogue into the UI. A failed parse
  // should never pair the new filename with a previous export.
  function apply(next, nextCatalog = catalog, reset = false) {
    const matcher = next?.demo ? createCatalog(DEMO_CATALOG) : nextCatalog?.matcher;
    const nextResult = next ? convert(next.table, {
      matcher, map: next.map, defaultCurrency: next.currency
    }) : null;
    file = next;
    result = nextResult;
    catalog = nextCatalog;
    alertUser();
    ui('start').hidden = Boolean(file);
    ui('review').hidden = !file;
    ui(file ? 'catalogReview' : 'catalogStart').append(ui('catalog'));
    ui('catalog').hidden = Boolean(file?.demo);

    ui('catalogInfo').textContent = catalog
      ? catalog.name + ' · ' + number(catalog.count) + ' catalogue records'
      : file ? 'Printing matches are unchecked. “Ready” covers the file checks only. Add a catalogue JSON to verify printings.'
        : 'Add a local catalogue JSON to verify exact printings and finishes.';
    ui('catalogChoose').textContent = catalog ? 'Replace catalogue' : 'Add catalogue';
    ui('catalogRemove').hidden = !catalog;
    const tag = ui('catalogTitle').querySelector('.optional');
    tag.textContent = catalog ? 'Loaded' : file ? 'Unchecked' : 'Optional';
    tag.classList.toggle('review', Boolean(file && !catalog));
    if (reset) {
      filter = 'all';
      page = 0;
      ui('query').value = '';
      ui('mapping').open = false;
      ui('cells').replaceChildren();
      ui('issues').replaceChildren();
      editing = null;
    }
    if (!file) return;
    ui('source').textContent = [
      file.name, file.encoding, separators[file.table.delimiter] + ' separated',
      file.demo ? 'Sample catalogue' : '', file.edits.size ? number(file.edits.size) + ' edited' : ''
    ].filter(Boolean).join(' · ');
    ui('sample').hidden = !file.demo;
    ui('currency').value = file.currency;
    ui('delimiter').value = file.delimiter;
    ui('delimiter').options[0].textContent = 'Auto (' + separators[file.table.delimiter] + ')';
    renderMapping();
    const counts = { all: result.rows.length, ready: 0, review: 0, invalid: 0 };
    let units = 0, matched = 0, source = 0, readyUnits = 0;
    for (const row of result.rows) {
      counts[row.status]++;
      if (row.matchStatus === 'matched') matched++;
      if (row.matchStatus === 'source') source++;
      if (Number.isInteger(row.item.quantity)) units += row.item.quantity;
      if (row.status === 'ready') readyUnits += row.item.quantity;
    }
    ui('stockSummary').textContent = [
      result.emptyFoilIsRegular ? 'PowerTools stock · blank foil flags mean nonfoil' : '',
      result.catalogueChecked ? number(matched) + ' of ' + number(counts.all) + ' rows matched to printings' : '',
      source ? number(source) + ' matched to source products only (no Scryfall link)' : '',
      file.map.quantity === undefined ? 'No quantity column mapped' :
        number(units) + ' reported units · ' + number(readyUnits) + ' ready'
    ].filter(Boolean).join(' · ');
    ui('missingPriceLabel').textContent = file.map.quantity === undefined &&
      ['cardmarketId','scryfallId','expansionCode','tcgplayerId'].every(h => file.table.headers.includes(h))
        ? 'This looks like a PowerTools product catalogue. Choose a stock file for quantities and selling prices.'
        : 'No selling price column mapped';
    for (const button of document.querySelectorAll('[data-filter]')) {
      button.querySelector('span').textContent = number(counts[button.dataset.filter]);
    }
    ui('announcements').textContent = Object.entries(labels)
      .map(([key, label]) => number(counts[key]) + ' ' + label).join(', ');
    ui('readyCsv').querySelector('span').textContent = 'Ready CSV (' + number(counts.ready) + ')';
    ui('readyCsv').disabled = counts.ready === 0;
    updateFilter();
  }

  function clear() {
    if (busy || !mayDiscard()) return;
    apply(null, null, true);
    visible = [];
    for (const id of ['fieldMap', 'results', 'source', 'stockSummary', 'range', 'ignored', 'announcements', 'mappingCount']) {
      ui(id).replaceChildren();
    }
    ui('welcome').focus();
  }

  function mayDiscard() {
    return !file?.edits.size || confirm('Discard your changes to ' +
      number(file.edits.size) + ' row(s)? Download your edits first if you need them.');
  }

  function parse(text, delimiter = 'auto') {
    const table = parseTable(text, { delimiter: delimiter === 'tab' ? '\t' : delimiter });
    if (!table.rows.length) throw new Error('No listings found. Include a header followed by at least one listing.');
    return table;
  }

  function openText(text, name, encoding, demo = false) {
    const table = parse(text);
    apply({
      text, name, encoding, demo, table, map: autoMap(table.headers),
      currency: 'EUR', delimiter: 'auto', edits: new Map(), added: new Map()
    }, catalog, true);
    // Focus after the busy state has been removed.
    setTimeout(() => ui('reviewTitle').focus(), 0);
  }

  function loadInventory(input) {
    if (!input || busy || !mayDiscard()) return;
    run('Reading listings…', async () => {
      if (/\.(xlsx?|ods|xlsm|json|zip)$/i.test(input.name)) {
        throw new Error('Choose a CSV or text inventory. Save spreadsheets as CSV first.');
      }
      const bytes = await input.arrayBuffer();
      let text, encoding = 'UTF-8';
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        encoding = 'Windows-1252';
        text = new TextDecoder('windows-1252').decode(bytes);
      }
      if (text.includes('\0')) throw new Error('Save this file as UTF-8 CSV and try again.');
      openText(text, input.name, encoding);
    });
  }

  function loadCatalog(input) {
    if (!input || busy) return;
    run('Indexing catalogue…', async () => {
      let entries;
      const text = await input.text();
      try { entries = JSON.parse(text); }
      catch { throw new Error('Could not read the catalogue. Choose a valid JSON file.'); }
      if (!Array.isArray(entries) || !entries.length) {
        throw new Error('The catalogue must contain a non-empty JSON array of printing records.');
      }
      const matcher = createCatalog(entries);
      apply(file, { name: input.name, count: entries.length, matcher });
    });
  }

  function renderMapping() {
    const { headers, rows } = file.table;
    const values = rows[0].cells;
    const used = new Map(Object.entries(file.map).map(([field, index]) => [index, field]));
    const ignored = headers.filter((_, index) => !used.has(index));
    ui('missingPrice').hidden = file.map.price !== undefined || file.added.has('price');
    ui('mappingCount').textContent = used.size + ' of ' + headers.length + ' columns mapped';
    ui('ignored').textContent = ignored.length ? 'Ignored columns · ' + ignored.join(', ') : 'Every column is mapped.';
    const activeKey = document.activeElement.dataset?.field;
    ui('fieldMap').replaceChildren();
    for (const { key, label } of FIELDS) {
      const field = element('label', label);
      const select = element('select');
      select.dataset.field = key;
      select.append(new Option('Unmapped', ''));
      if (file.map[key] === undefined && !file.added.has(key)) {
        select.append(new Option('+ Add blank column', 'add'));
      }
      headers.forEach((header, index) => {
        const owner = used.get(index);
        const option = new Option(header, String(index));
        if (owner && owner !== key) {
          option.disabled = true;
          option.textContent += ' · mapped to ' + keys.get(owner);
        }
        select.append(option);
      });
      const column = file.map[key];
      select.value = String(column ?? '');
      const sample = element('small', column === undefined ? '—' : (values[column] || 'Empty in first row'));
      sample.title = sample.textContent;
      field.append(select, sample);
      ui('fieldMap').append(field);
      if (key === activeKey) select.focus({ preventScroll: true });
    }
  }

  // Keep the original text immutable. A generated column always starts empty,
  // including when the file contains a purchase price or a market value.
  function addBlankColumn(key) {
    if (!keys.has(key) || file.map[key] !== undefined || file.added.has(key)) return;
    const column = file.table.headers.length;
    const existing = new Set(file.table.headers.map(name => name.toLowerCase()));
    let header = keys.get(key) + ' (added)';
    for (let n = 2; existing.has(header.toLowerCase()); n++) {
      header = keys.get(key) + ' (added ' + n + ')';
    }
    const table = {
      ...file.table,
      headers: [...file.table.headers, header],
      rows: file.table.rows.map(row => ({ ...row, cells: [...row.cells, ''] }))
    };
    const edits = new Map();
    for (const [index, original] of file.edits) edits.set(index, [...original, '']);
    const added = new Map(file.added).set(key, column);
    apply({ ...file, edits, added, table, map: { ...file.map, [key]: column } });
    ui('announcements').textContent = 'Added a blank column for ' + keys.get(key) + '. Use Edit row to enter values.';
  }

  function updateFilter() {
    if (!result) return;
    const term = ui('query').value.trim().toLowerCase();
    visible = [];
    for (const [index, row] of result.rows.entries()) {
      if (filter !== 'all' && row.status !== filter) continue;
      if (term && ![row.line, row.matchStatus, ...Object.values(row.item), ...row.issues].join(' ').toLowerCase().includes(term)) continue;
      visible.push(index);
    }
    for (const button of document.querySelectorAll('[data-filter]')) {
      button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
    }
    page = Math.max(0, Math.min(page, Math.ceil(visible.length / pageSize) - 1));
    renderPage();
  }

  function renderPage() {
    const body = ui('results');
    body.replaceChildren();
    const first = page * pageSize;
    for (const index of visible.slice(first, first + pageSize)) {
      const { item, line, status, issues, matchStatus } = result.rows[index];
      const tr = element('tr');
      const cell = (text, detail) => {
        const td = element('td', text);
        if (detail) td.append(element('small', detail));
        tr.append(td);
        return td;
      };
      cell(String(line), file.edits.has(index) ? 'Edited' : '');
      const identity = item.productId ? 'MKM ' + item.productId : item.scryfallId;
      const summary = [item.setCode || item.setName, item.number && '#' + item.number,
        item.listingId || identity].filter(Boolean).join(' · ');
      const card = cell();
      card.append(element('strong', item.name || identity || 'Unknown card'));
      if (summary) card.append(element('small', summary));
      if (matchStatus === 'source') card.append(element('small', 'Source product only · no Scryfall link'));
      cell([item.language, item.condition].filter(Boolean).join(' · ') || '—', item.finish);
      cell(item.quantity === '' || item.quantity == null ? '—' : item.quantity);
      cell(item.price === '' || item.price == null ? '—' : [item.price, item.currency].filter(Boolean).join(' '));
      const badge = cell();
      badge.append(element('span', labels[status], 'status ' + status));
      if (issues.length) badge.append(element('small', issues[0] +
        (issues.length > 1 ? ' (+' + (issues.length - 1) + ')' : '')));
      const edit = element('button', 'Edit row', 'quiet');
      edit.setAttribute('aria-label', 'Edit row on line ' + line);
      edit.onclick = () => openEditor(index);
      cell().append(edit);
      body.append(tr);
    }
    if (!visible.length) {
      const tr = element('tr');
      const cell = element('td', 'No matching listings. Try another filter or search.');
      cell.colSpan = 7;
      tr.append(cell);
      body.append(tr);
    }
    body.closest('.scroll').scrollTop = 0;
    ui('prev').disabled = page === 0;
    ui('next').disabled = first + pageSize >= visible.length;
    ui('range').textContent = visible.length
      ? number(first + 1) + '–' + number(Math.min(first + pageSize, visible.length)) +
        ' of ' + number(visible.length) + ' listings'
      : '0 listings';
  }
  function openEditor(index) {
    editing = index;
    const { line, item, issues, status } = result.rows[index];
    ui('editTitle').textContent = 'Line ' + line + ' · ' + labels[status];
    ui('issues').replaceChildren(...issues.map(issue => element('li', issue)));
    ui('issues').hidden = !issues.length;
    const cells = file.table.rows[index].cells;
    const original = file.edits.get(index) || cells;
    const columns = new Map(Object.entries(file.map).map(([field, col]) => [col, field]));
    const grid = ui('cells');
    grid.replaceChildren();
    file.table.headers.forEach((header, col) => {
      const field = element('label', header);
      const input = element('textarea');
      input.value = cells[col];
      input.rows = cells[col].length > 32 ? 2 : 1;
      input.autocomplete = 'off';
      input.spellcheck = false;
      const key = columns.get(col);
      const preview = key ? keys.get(key) + ' · ' + (item[key] ?? '—') : 'Unmapped';
      field.append(input, element('small', preview));
      if (original[col] !== cells[col]) field.append(element('small', 'Original · ' + (original[col] || 'empty')));
      grid.append(field);
    });
    ui('revert').disabled = !file.edits.has(index);
    ui('editor').showModal();
    ui('editor').scrollTop = 0;
  }

  function saveRow(restore) {
    const index = editing;
    const rows = file.table.rows.slice();
    const previous = rows[index].cells;
    const edits = new Map(file.edits);
    const original = edits.get(index) || previous;
    const cells = restore ? original : Array.from(ui('cells').querySelectorAll('textarea'), (input, i) => {
      // Textareas normalise line endings. Preserve source text in unchanged cells.
      return input.value === previous[i].replace(/\r\n?/g, '\n') ? previous[i] : input.value;
    });
    if (cells.every((v, i) => v === original[i])) edits.delete(index);
    else edits.set(index, original);
    rows[index] = { ...rows[index], cells };
    ui('editor').close();
    run('Rechecking inventory…', () => apply({ ...file, edits, table: { ...file.table, rows } }));
  }

  function download(mode) {
    if (!result || busy) return;
    const json = mode === 'json';
    const contents = json ? JSON.stringify(result, null, 2) : exportCsv(result, { mode });
    const data = new Blob([!json && !contents.startsWith('\uFEFF') ? '\uFEFF' : '', contents], {
      type: json ? 'application/json' : 'text/csv;charset=utf-8'
    });
    const url = URL.createObjectURL(data);
    const link = element('a');
    link.href = url;
    link.download = 'akihabara-' + (mode === 'ready' ? 'ready' : 'review') + (json ? '.json' : '.csv');
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    ui('announcements').textContent = 'Download requested · ' + link.download;
  }

  ui('helpButton').onclick = () => ui('guide').showModal();
  ui('paste').onclick = () => {
    ui('pasteDialog').showModal();
    ui('pasteText').focus();
  };
  ui('pasteDialog').onclose = () => { ui('pasteText').value = ''; };
  ui('checkPaste').onclick = () => {
    const text = ui('pasteText').value;
    ui('pasteDialog').close();
    run('Reading rows…', () => openText(text, 'Pasted inventory', 'Text'));
  };
  for (const close of document.querySelectorAll('[data-close]')) {
    close.onclick = () => close.closest('dialog').close();
  }
  ui('editor').onclose = () => {
    editing = null;
    ui('cells').replaceChildren();
    ui('issues').replaceChildren();
    ui('editTitle').textContent = 'Edit row';
  };
  ui('saveEdits').onclick = () => saveRow(false);
  ui('revert').onclick = () => saveRow(true);

  ui('choose').onclick = ui('replace').onclick = () => ui('inventoryFile').click();
  ui('catalogChoose').onclick = () => ui('catalogFile').click();
  ui('catalogRemove').onclick = () => run('Rechecking inventory…', () => apply(file, null));
  ui('clear').onclick = clear;
  ui('demo').onclick = () => run('Checking sample…', () => openText(DEMO, 'Example inventory', 'UTF-8', true));
  for (const [id, handler] of [['inventoryFile', loadInventory], ['catalogFile', loadCatalog]]) {
    ui(id).onchange = event => {
      const input = event.target.files[0];
      event.target.value = '';
      handler(input);
    };
  }
  // Prevent a misplaced file drop from navigating away and losing edits.
  document.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    ui('drop').classList.toggle('active', ui('drop').contains(event.target));
  });
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) ui('drop').classList.remove('active');
  });
  document.addEventListener('drop', event => {
    ui('drop').classList.remove('active');
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (busy || document.querySelector('dialog[open]')) return;
    if (event.dataTransfer.files.length !== 1) return alertUser('Drop one file at a time.');
    const input = event.dataTransfer.files[0];
    if (/\.json$/i.test(input.name)) {
      if (file?.demo) return alertUser('Choose your own inventory before changing the sample catalogue.');
      loadCatalog(input);
    } else loadInventory(input);
  });

  ui('fieldMap').onchange = event => {
    const { value, dataset } = event.target;
    if (value === 'add') return addBlankColumn(dataset.field);
    const map = { ...file.map };
    if (value === '') delete map[dataset.field];
    else map[dataset.field] = Number(value);
    apply({ ...file, map });
  };
  ui('addPrice').onclick = () => {
    addBlankColumn('price');
    ui('listTitle').focus();
  };
  ui('autoMap').onclick = () => {
    const map = { ...autoMap(file.table.headers), ...Object.fromEntries(file.added) };
    apply({ ...file, map });
  };
  ui('currency').onchange = event => apply({ ...file, currency: event.target.value });
  ui('delimiter').onchange = event => {
    const delimiter = event.target.value;
    if (mayDiscard()) {
      try {
        const table = parse(file.text, delimiter);
        apply({ ...file, table, delimiter, map: autoMap(table.headers), edits: new Map(), added: new Map() });
      } catch (error) {
        alertUser(error.message + ' Kept previous separator.');
      }
    }
    ui('delimiter').value = file.delimiter;
  };
  ui('done').onclick = () => {
    ui('mapping').open = false;
    ui('listTitle').focus();
  };
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.onclick = () => {
      filter = button.dataset.filter;
      page = 0;
      updateFilter();
    };
  }
  ui('query').oninput = () => { page = 0; updateFilter(); };
  ui('prev').onclick = () => { page--; renderPage(); };
  ui('next').onclick = () => { page++; renderPage(); };
  ui('readyCsv').onclick = () => download('ready');
  ui('allCsv').onclick = () => download('all');
  ui('allJson').onclick = () => download('json');
}

startImporter();
