# Akihabara · TCG inventory importer

Turn a shop spreadsheet into a checked inventory draft. The importer runs locally, without an account, package installation or server. It never publishes listings, adjusts stock, or changes your original file.

**[Download the offline importer](https://github.com/fdelvallebas/tcg-inventory-importer/raw/refs/heads/main/inventory-importer.html)** and open the saved HTML in a current desktop browser. If GitHub shows the source, choose **Download raw file**. Choose **Try sample data** for ten fictional listings, including three that need attention.

## Check a file

1. Choose a CSV, TSV or delimited text file, or paste a table with column headers. For Excel or Sheets, export CSV or paste cells.
2. Open **Column mapping** and check the sample values. Verify that quantity means available units and that price is your asking price for one copy. Keep your original export.
3. Optionally add a local [printing catalogue](CATALOG.md). Without a catalogue, the importer validates fields but cannot confirm the printing. An unchecked result is only a draft.
4. Filter by status and open **Edit row**. Add a blank selling-price column if the source only has acquisition costs. A correction rechecks the entire file. You can restore the source row before closing the session.
5. Download **Ready CSV** for passing rows, or **All rows CSV** or **All rows JSON** to review exceptions. Filters only change what you see. Closing or clearing the tab drops unsaved edits. Check quantities and prices again before using drafts in another system.

### What gets held back?

| Status | Meaning |
| --- | --- |
| Ready | The row passed the active checks. The catalogue summary separates verified printings from source product matches. |
| Review | Missing data, zero stock, duplicate listing, unresolved printing, special copy, past import error or a field that needs human judgement. |
| Invalid | A structurally usable row contains a broken price, inconsistent currency, invalid quantity, unusable product ID or missing identity. |

A broken file structure stops the whole import. The parser reports the source line for malformed quotes and unequal column counts. It recognises comma, semicolon, tab and pipe separators, quoted newlines, Excel separator directives, UTF-8 and an optional Windows-1252 fallback.

With the optional [Cardmarket product checks](CATALOG.md#optional-cardmarket-product-checks), a product can be identified even when its Scryfall printing is unresolved. Search for `source` in the preview to find these rows. The importer retains the product details and leaves the printing ID blank. A discrepancy in printed language puts the listing on hold. Check the physical copy before making corrections.

## Compatibility

- **TCG PowerTools** — supports the Magic singles stock download and the official example layout. In the full stock format, `set` is the expansion name and a blank `isFoil` means nonfoil. The importer checks for the [complete stock header](src/fields.mjs) and displays this interpretation. Other layouts keep blank finishes on hold. Confirm prices and units for playsets. The product catalogue has no stock quantities. A past error report is for review only. Its generic price column stays unmapped.
- **ManaBox** — reads collection columns, foil state, language, collector number, condition and Scryfall IDs. Purchase prices are never automatically selected as selling prices.
- **Cardmarket-style data and custom files** — recognises common English and Spanish headings. Review unknown fields manually. No marketplace credentials or API access are required. No automated sync or protection against simultaneous cross-channel sales is provided.
- **Games** — the optional builder targets physical Magic singles. The importer can process other compatible inventory tables, but it does not understand every game's special treatments or grading scales.

### Draft format

The ready CSV is UTF-8 with a BOM. It includes these fields in the order defined in [fields.mjs](src/fields.mjs).

| Purpose | Fields |
| --- | --- |
| Identity | `listingId` (seller SKU or article), `productId` (Cardmarket), `scryfallId`, `name`, `setCode`, `setName`, `number` |
| Copy | `finish`, `language`, `condition`, `signed`, `altered`, `misprint`, `playset`, `firstEdition` |
| Stock | `quantity`, `price`, `currency`, `location`, `comment`, `sourceError` |

Prices use major currency units and two decimal places. Both `1,25` and `1.25` mean one and a quarter. Thousands separators are rejected. EUR is the default for unlabelled prices. USD and GBP are also available. The tool does no currency conversion. Preserve identifier columns as text when opening CSVs in a spreadsheet.

A card name alone cannot identify a printing. A product ID, Scryfall ID or set plus collector number is required. Repeated listing IDs and identical normalised rows without listing IDs are held for review. If several columns could be the listing ID, choose one in Column mapping. Quantities are never summed across listings. An absent row never means deletion.

The PowerTools stock layout has a Cardmarket product ID but no unique seller listing ID. Two listings can share a product and differ in finish, condition or language. Treat this as a snapshot. Never use product ID alone to update stock. Check the original file against the unfiltered stock screen and verify the currency before using the draft.

The all-rows reports include line, status, match status and reasons. They contain mapped data and any enriched identifiers. Unmapped cell contents are excluded. Formula-like values are held and prefixed with an apostrophe in CSV output. JSON retains the normalised strings. Treat all exported files as private.

## Command line

Use Node.js 22 or later. No dependencies are required. From the project folder run the following commands with your own paths.

```sh
node tools/cli.mjs ../stock.csv
node tools/cli.mjs ../stock.csv --catalog ../printings.json --out ../review-01 --strict
node tools/cli.mjs --help
```

The default is a dry run with counts only. The optional output path must be a new directory. It receives `ready.csv`, `review.csv` and `review.json`. Exit code 1 means an error. With `--strict`, code 2 means review or invalid rows were found.

Use `--map ../columns.json` for repeated imports with custom headers. Values are exact source headings. A null value disconnects a field.

```json
{"listingId":"Shop code","quantity":"Available copies","price":"My asking price","comment":null}
```

## Development and privacy

```sh
node --test
node tools/build.mjs
node tools/build.mjs --check
python -B test/test_builder.py
```

Edit the sources in `src/`, `index.html` and `style.css`, then regenerate the standalone file before committing. The build only reads named sources and hashes the embedded script for the page's content security policy. The app contains no analytics, persistence or network calls.

Please use invented examples in bug reports and tests. Never attach a real shop export, customer record, credential or third-party catalogue. Keep private data outside the repository. The exporter cannot recover unmapped inputs, and the optional reference catalogue is only as current and complete as the local file supplied.

## Licence

[Apache License 2.0](LICENSE). Independent project. No third-party card database, real inventory or seller credentials are included.
