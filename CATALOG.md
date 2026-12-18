# Matching a physical printing

A seller's SKU identifies a listing. A collector number identifies a printing **within a set**. A marketplace product ID can point to more than one printing. Keep these fields separate throughout the import.

## Prepare a local Magic catalogue

The importer does not bundle a catalogue. To build one, supply a local MTGJSON AllPrintings CSV archive and use Python 3.10+ with its standard library. The browser and JavaScript matcher do not need Python. The builder reads the archive directly, without extracting files or making network requests.

From the project directory, point the command at your own files. Store all data outside the repository. The output must be a new file.

```sh
python tools/build-catalog.py ../AllPrintingsCSVFiles.zip ../printings.json --sha256 ../AllPrintingsCSVFiles.zip.sha256
```

The SHA-256 file is optional. When supplied, its first whitespace-separated value must match the archive digest. If you have an existing filtered snapshot with identical release metadata, you can add `--filtered ../filtered.json` to skip reprocessing the cards and translations. The snapshot is specific to the builder and is unnecessary for normal use.

The standard build keeps released paper printings with an English primary record and a Scryfall ID. It omits oversized and online-only cards and secondary face records. Spanish names and localised IDs are attached when present. Cardmarket product IDs and alternate set names come from the same archive. The output excludes selling prices, inventory and images. A catalogue built from third-party data has its own usage terms. Check those terms before sharing it.

### Optional PowerTools product labels

When PowerTools uses different expansion names, codes, version suffixes or collector numbers, supply its **product catalogue CSV** alongside the archive. Keep the store's inventory export separate. A catalogue identifies products and cannot supply available quantities, asking prices or the condition of a particular copy.

```sh
python tools/build-catalog.py ../AllPrintingsCSVFiles.zip ../printings-pt.json --powertools ../products.csv
```

The CSV must be UTF-8 with headers `cardmarketId`, `scryfallId`, `name`, `expansionCode`, `expansion` and `collectorNumber`. Additional columns are ignored. Both nonempty IDs must agree with the same base record. Blank or conflicting IDs do not add labels. Conflicting duplicate labels for one ID pair stop the build.

The builder records the four labels together under `powerTools`. For an inventory row, at least one of the linked IDs must be present to use those labels. All supplied fields must agree with a single naming scheme. A product ID and the PowerTools expansion name can be sufficient if they identify one printing. A PowerTools expansion name combined with an incompatible base collector number requires review. A blank vendor number stays blank. Finish and language checks apply in either scheme.

### Optional Cardmarket product checks

Some marketplace products lack a reliable link to a printing in the archive. To recognise those products in a draft, supply both the PowerTools product catalogue CSV and the Cardmarket Magic singles **products** JSON. A price guide cannot identify these products.

```sh
python tools/build-catalog.py ../AllPrintingsCSVFiles.zip ../catalog.json --powertools ../products.csv --cardmarket ../products_singles_1.json
```

The builder adds separate `sourceProduct` records only for IDs missing from the base index. Each needs a unique Cardmarket product ID, agreement on the Magic singles title and an expansion supported by linked records. A PowerTools version suffix such as `(V.2)` is ignored for the catalogue title comparison only. The inventory row must retain it. Conflicting expansion mappings block the fallback. An Art Series product ID attached to a playable printing is removed from that printing.

When PowerTools lacks a Scryfall ID, the builder restricts acceptable finishes to foil or nonfoil options shared by comparable entries with the same title in the linked sets. This can rule out a finish but cannot prove a particular treatment. If PowerTools supplies a Scryfall ID for an excluded non-English paper printing, both IDs must agree with the archive. The builder checks title, set and number and keeps the printed language and finishes as constraints.

The matcher requires an exact source product ID, full title, set code, set name, collector number and compatible finish. A blank number must be explicitly present in the file and blank in the product record. An incoming Scryfall ID prevents a source-only match. The importer keeps the seller's language and flags disagreement with `printedLanguage` for physical review.

Product-only matches have `matchStatus: "source"` and leave the Scryfall ID empty. They may enter the inventory draft if all listing checks pass. Use the all-rows report to preserve the distinction. Workflows requiring an exact printing should hold these rows until confirmed. The simple ready CSV carries the product ID and labels but omits match status.

## Supply your own JSON

Use an array of objects. Here are two fictional printings that share a product ID.

```json
[
  {
    "productId": "701", "scryfallId": "demo-1",
    "name": "Lantern of Fjords", "nameEs": "Farol de los fiordos",
    "setCode": "FK1", "setName": "Fjord Keepers",
    "number": "42", "finishes": ["nonfoil"]
  },
  {
    "productId": "701", "scryfallId": "demo-2",
    "name": "Lantern of Fjords", "nameEs": "Farol de los fiordos",
    "setCode": "FK1", "setName": "Fjord Keepers",
    "number": "42★", "finishes": ["foil"]
  }
]
```

Every printing needs `name`, `setCode`, `number` and a nonempty `finishes` array. Use strings for IDs and collector numbers to preserve leading zeroes, stars and suffixes. Optional fields include `productId` (Cardmarket), `scryfallId`, `setName`, `nameEs`, `scryfallIdEs`, `aliases` (other card names), `setAliases` (other set names) and `languages` (explicit list of permitted language codes).

## Use the matcher

```js
import { createCatalog } from './src/catalog.mjs';

const match = createCatalog(entries); // Parse your local JSON array once.
match({ productId: '701' }).status; // 'ambiguous'
match({ productId: '701', finish: 'foil' }).match.number; // '42★'
match({ productId: '701', number: '42', finish: 'foil' }).status; // 'conflict'
```

The matcher checks every supplied printing field after Unicode NFC, whitespace and case normalisation. Accents, punctuation, suffixes and leading zeroes remain significant. A card name alone never establishes a printing, even if the current snapshot has only one candidate.

| Result | Meaning |
|---|---|
| `matched` | One printing agrees with the supplied details and has a matching product ID, Scryfall ID or set plus collector number. Read `match` for the entry. |
| `source` | The full product details agree with the source record. No printing ID is inferred. Check listing status separately. |
| `ambiguous` | Several printings remain possible or a strong identifier is missing. Inspect `candidates`. |
| `unmatched` | No indexed printing was found. Check the identifiers, column mapping and catalogue date. |
| `conflict` | The fields disagree. The returned candidates show the initial lookup for review. |

Treat returned entries as read-only. A matched printing alone cannot confirm a sellable copy. An English title may describe a Spanish card. A Spanish Scryfall ID conflicts with an explicit non-Spanish language, but a canonical Scryfall ID can represent any translation. Without an explicit `languages` list, this matcher does not verify physical availability in a given language. Validate the finish, language, condition, quantity, asking price and special attributes separately.
