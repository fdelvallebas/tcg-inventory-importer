const DELIMITERS = [',', ';', '\t', '|'];

// Inspect the first logical record only. Values like 3,50 and punctuation in
// quoted labels must not influence the choice of column separator.
function detectDelimiter(text) {
  const found = new Set();
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '\n' || ch === '\r') break;
    if (DELIMITERS.includes(ch)) found.add(ch);
  }
  if (found.size > 1) {
    throw new SyntaxError('Several delimiters in the header. Choose the delimiter explicitly.');
  }
  return found.values().next().value ?? ',';
}

/**
 * Parse a delimited inventory with a header. Row numbers identify the start
 * of each record in the original file, including blank lines and Excel sep=.
 * Preserve cell text verbatim. Spreadsheet formulae are never evaluated.
 */
export function parseTable(text, { delimiter } = {}) {
  if (typeof text !== 'string') throw new TypeError('Expected decoded CSV text.');
  if (text.includes('\0') || text.includes('\uFFFD')) {
    throw new SyntaxError('Invalid text encoding. Save as a UTF-8 CSV and try again.');
  }
  if (delimiter === '' || delimiter === 'auto' || delimiter == null) delimiter = undefined;
  if (delimiter !== undefined && !DELIMITERS.includes(delimiter)) {
    throw new RangeError('Choose comma, semicolon, tab or pipe as the delimiter.');
  }

  text = text.replace(/^\uFEFF/, '');
  const leading = text.match(/^(?:[ \t]*(?:\r\n|\r|\n))*/)[0];
  let line = 1 + (leading.match(/\r\n|\r|\n/g)?.length ?? 0);
  text = text.slice(leading.length);
  const directive = text.match(/^(?:sep=([,;\t|])|"sep=([,;\t|])")(?:\r\n|\r|\n|$)/i);
  if (directive) {
    const declared = directive[1] ?? directive[2];
    if (delimiter && delimiter !== declared) {
      throw new SyntaxError('The selected delimiter conflicts with the file’s sep= directive.');
    }
    delimiter = declared;
    text = text.slice(directive[0].length);
    line++;
  }
  delimiter ??= detectDelimiter(text);

  let i = 0;
  let headers;
  const rows = [];
  function newline() {
    if (text[i] === '\r' && text[i + 1] === '\n') i++;
    i++;
    line++;
  }
  function readCell() {
    if (text[i] !== '"') {
      const start = i;
      while (i < text.length && text[i] !== delimiter && text[i] !== '\r' && text[i] !== '\n') {
        if (text[i] === '"') throw new SyntaxError(`Line ${line}: quote inside unquoted field.`);
        i++;
      }
      return text.slice(start, i);
    }

    const firstLine = line;
    const start = ++i;
    while (i < text.length) {
      if (text[i] === '\r' || text[i] === '\n') {
        newline();
      } else if (text[i] !== '"') {
        i++;
      } else if (text[i + 1] === '"') {
        i += 2;
      } else {
        const value = text.slice(start, i++).replaceAll('""', '"');
        if (i < text.length && text[i] !== delimiter && text[i] !== '\r' && text[i] !== '\n') {
          throw new SyntaxError(`Line ${line}: unexpected text after closing quote.`);
        }
        return value;
      }
    }
    throw new SyntaxError(`Line ${firstLine}: unclosed quoted field.`);
  }

  while (i < text.length) {
    const firstLine = line;
    const cells = [readCell()];
    while (text[i] === delimiter) {
      i++;
      if (headers && cells.length === headers.length) {
        throw new SyntaxError(`Line ${firstLine}: too many columns. Expected ${headers.length}.`);
      }
      cells.push(readCell());
    }
    if (i < text.length) newline();
    if (cells.length === 1 && !cells[0].trim()) continue;
    if (!headers) {
      headers = cells.map(value => value.trim());
      const seen = new Set();
      for (const [index, header] of headers.entries()) {
        const key = header.normalize('NFC').toLowerCase();
        if (!key) throw new SyntaxError(`Line ${firstLine}: empty header in column ${index + 1}.`);
        if (seen.has(key)) throw new SyntaxError(`Line ${firstLine}: duplicate header in column ${index + 1}.`);
        seen.add(key);
      }
    } else {
      if (cells.length !== headers.length) {
        throw new SyntaxError(`Line ${firstLine}: expected ${headers.length} columns, got ${cells.length}.`);
      }
      rows.push({ line: firstLine, cells });
    }
  }
  if (!headers) throw new SyntaxError('The CSV is empty. Include a header row.');
  return { headers, rows, delimiter };
}
