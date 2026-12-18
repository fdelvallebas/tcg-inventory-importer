"""Build a local Magic printing index from a user-supplied MTGJSON CSV ZIP."""

import argparse
import csv
import hashlib
import io
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile


def table(archive, name):
    with archive.open(f"AllPrintingsCSVFiles/{name}.csv") as member:
        with io.TextIOWrapper(member, encoding="utf-8-sig", newline="") as stream:
            yield from csv.DictReader(stream)


def paper_printings(archive, sets):
    """Keep the primary English paper record. Attach translations to that identity."""
    identifiers = {r["uuid"]: r["scryfallId"] for r in table(archive, "cardIdentifiers")}
    spanish = {}
    for row in table(archive, "cardForeignData"):
        if row["language"] == "Spanish" and row["name"]:
            ids = json.loads(row["identifiers"] or "{}") or {}
            spanish[row["uuid"]] = (row["name"], ids.get("scryfallId"))
    for row in table(archive, "cards"):
        uid = row["uuid"]
        if (
            "paper" not in row["availability"].split(", ")
            or row["isOnlineOnly"] == "true"
            or row["isOversized"] == "true"
            or row["side"] not in ("", "a")
            or row["setCode"] not in sets
            or row["language"] != "English"
            or not identifiers.get(uid)
        ):
            continue
        es, es_id = spanish.get(uid, (None, None))
        yield row["name"], {
            "sid": identifiers[uid], "es": es, "esid": es_id, "code": row["setCode"],
            "no": row["number"], "finishes": row["finishes"].split(", "),
        }


def filtered_printings(path, meta):
    """Accept an optional, already filtered local catalogue from the same release."""
    snapshot = json.loads(path.read_text(encoding="utf-8-sig"))
    if snapshot["meta"] != meta:
        raise ValueError("The filtered catalogue and the CSV ZIP have different release metadata")
    for name, card in snapshot["cards"].items():
        for printing in card["prints"]:
            yield name, printing


def build(archive, filtered):
    meta = next(table(archive, "meta"))
    sets = {row["code"]: row for row in table(archive, "sets") if row["releaseDate"] <= meta["date"]}
    products = {}
    for row in table(archive, "cardIdentifiers"):
        sid, product = row["scryfallId"], row["mcmId"]
        if sid and product and products.setdefault(sid, product) != product:
            raise ValueError("Conflicting Cardmarket IDs for a Scryfall printing")

    source = filtered_printings(filtered, meta) if filtered else paper_printings(archive, sets)
    entries = []
    seen = set()
    for name, item in source:
        sid = item["sid"]
        edition = sets[item["code"]]
        if not sid or sid in seen:
            raise ValueError("Missing or repeated Scryfall printing ID")
        seen.add(sid)
        # Never copy prices, illustration URLs or inventory into a matching file.
        entry = {
            "productId": products.get(sid, ""), "scryfallId": sid, "name": name,
            "setCode": item["code"], "setName": edition["name"], "number": item["no"],
            "finishes": item["finishes"],
        }
        if edition["mcmName"] and edition["mcmName"] != edition["name"]:
            entry["setAliases"] = [edition["mcmName"]]
        if item.get("es"):
            entry["nameEs"] = item["es"]
        if item.get("esid"):
            entry["scryfallIdEs"] = item["esid"]
        entries.append(entry)
    if not entries:
        raise ValueError("No matching paper printings found")
    return entries


def read_powertools(path):
    fields = {"name": "name", "setCode": "expansionCode", "setName": "expansion",
              "number": "collectorNumber"}
    required = {"cardmarketId", "scryfallId", *fields.values()}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.DictReader(stream)
        headers = rows.fieldnames or []
        if not required.issubset(headers) or len(set(headers)) != len(headers):
            raise ValueError("Expected the PowerTools product catalogue CSV with unique headers")
        for row in rows:
            if None in row or any(row[field] is None for field in required):
                raise ValueError(f"Malformed PowerTools row at line {rows.line_num}")
            product = row["cardmarketId"].strip()
            sid = row["scryfallId"].strip().lower()
            if not product:
                continue
            labels = {key: row[column].strip() for key, column in fields.items()}
            # Some release catalogues leave the collector number empty. Never
            # infer it from another naming scheme or use it as a wildcard.
            if not all(labels[key] for key in ("name", "setCode", "setName")):
                continue
            yield product, sid, labels, rows.line_num


def add_powertools(entries, path):
    """Attach vendor labels only after both IDs resolve to the same printing."""
    by_id = {e["scryfallId"].lower(): e for e in entries if e["productId"].strip()}
    linked = 0
    for product, sid, labels, line in read_powertools(path):
        entry = by_id.get(sid)
        if not sid or not entry or entry["productId"] != product:
            continue
        if "powerTools" in entry:
            if entry["powerTools"] != labels:
                raise ValueError(f"Conflicting PowerTools labels at line {line}")
            continue
        entry["powerTools"] = labels
        linked += 1
    return linked


def title(name):
    """Compare catalogue titles only. Retain the full version in the product record."""
    return re.sub(r" \(V\.\d+\)$", "", unicodedata.normalize("NFC", name.strip())).casefold()


def magic_products(path):
    products = {}
    rows = json.loads(path.read_text(encoding="utf-8-sig")).get("products")
    if not isinstance(rows, list) or not rows:
        raise ValueError("Expected the Cardmarket Magic singles JSON")
    for row in rows:
        if (row.get("idCategory") != 1 or row.get("categoryName") != "Magic Single"
                or not isinstance(row.get("name"), str) or not row["name"].strip()
                or not re.fullmatch(r"[1-9]\d*", str(row.get("idExpansion")))
                or not re.fullmatch(r"[1-9]\d*", str(row.get("idProduct")))):
            raise ValueError("Invalid Cardmarket Magic singles product")
        product = str(row["idProduct"])
        if product in products:
            raise ValueError("Duplicate Cardmarket product ID")
        products[product] = (title(row["name"]), str(row["idExpansion"]))
    return products


def non_english_cards(archive, wanted):
    """Check primary paper records excluded by the English-only printing filter."""
    if not wanted:
        return
    by_uuid = {r["uuid"]: r["mcmId"] for r in table(archive, "cardIdentifiers")
               if r["mcmId"] in wanted and r["scryfallId"].lower() == wanted[r["mcmId"]]}
    released = next(table(archive, "meta"))["date"]
    codes = {s["code"] for s in table(archive, "sets") if s["releaseDate"] <= released}
    for card in table(archive, "cards"):
        if (card["uuid"] in by_uuid and card["setCode"] in codes
                and card["language"] not in ("", "English") and card["side"] in ("", "a")
                and "paper" in card["availability"].split(", ")
                and card["isOnlineOnly"] != "true" and card["isOversized"] != "true"):
            yield by_uuid[card["uuid"]], card


def add_source_products(entries, path, cardmarket, archive):
    """Add an isolated product index for holes in the printing catalogue."""
    products = magic_products(cardmarket)
    existing = {e["productId"] for e in entries}
    expansions, codes, finishes = defaultdict(set), defaultdict(set), defaultdict(list)
    for entry in entries:
        name = title(entry["name"])
        finishes[(name, entry["setCode"])].append(set(entry["finishes"]))
        product = products.get(entry["productId"])
        if not product:
            continue
        # A recorded ID for an Art Series insert cannot identify a playable card.
        if product[0].startswith("art series: ") != name.startswith("art series: "):
            entry["productId"] = ""
            entry.pop("powerTools", None)
            continue
        labels = entry.get("powerTools")
        if labels and name == product[0] == title(labels["name"]):
            key = (labels["setName"], labels["setCode"])
            expansions[key].add(product[1])
            codes[key].add(entry["setCode"])

    pending, wanted, seen = {}, {}, set()
    for product, sid, labels, line in read_powertools(path):
        if product in seen:
            raise ValueError(f"Duplicate PowerTools product ID at line {line}")
        seen.add(product)
        if product in existing or product not in products:
            continue
        name, expansion = products[product]
        key = (labels["setName"], labels["setCode"])
        if name != title(labels["name"]) or expansions[key] != {expansion}:
            continue
        if sid:
            # Never ignore a conflicting ID from PowerTools. Require a second
            # exact link in the raw archive for a non-English paper variant.
            wanted[product] = sid
        pending[product] = (name, key, labels)

    special = defaultdict(list)
    for product, card in non_english_cards(archive, wanted):
        special[product].append(card)
    added = []
    for product, (name, key, labels) in pending.items():
        record = {"sourceProduct": True, "productId": product, **labels}
        if product in wanted:
            if len(special[product]) != 1:
                continue
            card = special[product][0]
            if (title(card["name"]) != name or card["setCode"] not in codes[key]
                    or labels["number"] != card["number"]):
                continue
            allowed = set(card["finishes"].split(", "))
            record["printedLanguage"] = card["language"]
        else:
            # Intersect comparable printings only to rule out impossible
            # finishes. No printing or translation is assigned by similarity.
            comparable = [options for code in codes[key] for options in finishes[(name, code)]]
            if not comparable:
                continue
            allowed = set.intersection(*comparable)
        allowed &= {"nonfoil", "foil"}
        if allowed:
            record["finishes"] = sorted(allowed)
            added.append(record)
    entries.extend(added)
    return len(added)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Local AllPrintingsCSVFiles.zip")
    parser.add_argument("output", type=Path, help="New .json file outside the source tree")
    parser.add_argument("--filtered", type=Path, help="Optional prefiltered printings in JSON")
    parser.add_argument("--sha256", type=Path, help="Optional digest file for the archive")
    parser.add_argument("--powertools", type=Path, help="Optional PowerTools product catalogue CSV")
    parser.add_argument("--cardmarket", type=Path, help="Optional Magic singles products JSON for source checks")
    args = parser.parse_args()
    if args.cardmarket and not args.powertools:
        parser.error("--cardmarket requires --powertools")
    if args.output.exists():
        parser.error("Choose a new output file. Existing files are never replaced.")
    if args.sha256:
        digest = hashlib.sha256()
        with args.archive.open("rb") as source:
            for block in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(block)
        if digest.hexdigest() != args.sha256.read_text(encoding="utf-8-sig").split()[0].lower():
            parser.error("The archive does not match the SHA-256 digest")
    with ZipFile(args.archive) as archive:
        entries = build(archive, args.filtered)
        if args.powertools:
            add_powertools(entries, args.powertools)
        if args.cardmarket:
            added = add_source_products(entries, args.powertools, args.cardmarket, archive)
            print(f"Added {added:,} source products without printing links.")
    base = [e for e in entries if not e.get("sourceProduct")]
    if args.powertools:
        print(f"Linked {sum('powerTools' in e for e in base):,} PowerTools product records.")
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(entries, output, ensure_ascii=False, separators=(",", ":"))
    print(f"Built {len(base):,} printings. {sum(bool(e['productId']) for e in base):,} have a Cardmarket ID.")


if __name__ == "__main__":
    main()
