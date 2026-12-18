"""Build a local Magic printing index from a user-supplied MTGJSON CSV ZIP."""

import argparse
import csv
import hashlib
import io
import json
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


def add_powertools(entries, path):
    """Attach vendor labels only after both IDs resolve to the same printing."""
    by_id = {e["scryfallId"].lower(): e for e in entries if e["productId"].strip()}
    fields = {"name": "name", "setCode": "expansionCode", "setName": "expansion",
              "number": "collectorNumber"}
    required = {"cardmarketId", "scryfallId", *fields.values()}
    linked = 0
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
            entry = by_id.get(sid)
            if not product or not sid or not entry or entry["productId"] != product:
                continue
            labels = {key: row[column].strip() for key, column in fields.items()}
            # Some release catalogues leave the collector number empty. Never
            # infer it from another naming scheme or use it as a wildcard.
            if not all(labels[key] for key in ("name", "setCode", "setName")):
                continue
            if "powerTools" in entry:
                if entry["powerTools"] != labels:
                    raise ValueError(f"Conflicting PowerTools labels at line {rows.line_num}")
                continue
            entry["powerTools"] = labels
            linked += 1
    return linked


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Local AllPrintingsCSVFiles.zip")
    parser.add_argument("output", type=Path, help="New .json file outside the source tree")
    parser.add_argument("--filtered", type=Path, help="Optional prefiltered printings in JSON")
    parser.add_argument("--sha256", type=Path, help="Optional digest file for the archive")
    parser.add_argument("--powertools", type=Path, help="Optional PowerTools product catalogue CSV")
    args = parser.parse_args()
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
        linked = add_powertools(entries, args.powertools)
        print(f"Verified both IDs for {linked:,} PowerTools product records.")
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(entries, output, ensure_ascii=False, separators=(",", ":"))
    print(f"Built {len(entries):,} printings. {sum(bool(e['productId']) for e in entries):,} have a Cardmarket ID.")


if __name__ == "__main__":
    main()
