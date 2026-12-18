"""Fictional local catalogues exercise the optional cross-checks."""

import csv
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


script = Path(__file__).resolve().parents[1] / "tools" / "build-catalog.py"
spec = importlib.util.spec_from_file_location("builder", script)
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class SourceCatalogTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.pt = Path(temp.name) / "products.csv"
        self.cm = Path(temp.name) / "singles.json"
        self.entries = [
            {"productId": "11", "scryfallId": "snow", "name": "Snowfall", "setCode": "IC",
             "setName": "Winter", "number": "1", "finishes": ["nonfoil", "foil"]},
            {"productId": "12", "scryfallId": "frost", "name": "Frost Day", "setCode": "IC",
             "setName": "Winter", "number": "2", "finishes": ["nonfoil"]},
        ]
        self.rows = [[11, "snow", "Snowfall (V.2)", "1"], [12, "frost", "Frost Day", "2"]]
        self.products = [self.product(11, "Snowfall"), self.product(12, "Frost Day")]

    @staticmethod
    def product(pid, title, expansion=4):
        return {"idProduct": pid, "idCategory": 1, "categoryName": "Magic Single",
                "idExpansion": expansion, "name": title}

    def build(self):
        with self.pt.open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["cardmarketId", "scryfallId", "name", "collectorNumber",
                             "expansionCode", "expansion"])
            for row in self.rows:
                writer.writerow(row + ["ICE", "Winter specials"])
        self.cm.write_text(json.dumps({"products": self.products}), encoding="utf-8")
        builder.add_powertools(self.entries, self.pt)
        return builder.add_source_products(self.entries, self.pt, self.cm, None)

    def test_require_exact_product_and_supported_expansion(self):
        self.rows.extend([[13, "", "Snowfall (V.1)", "001"], [14, "", "Snowfall (V.3)", "3"],
                          [15, "", "Frost Day", ""], [16, "", "Frost Day", "4"],
                          [17, "", "Frost Day", "5"]])
        self.products.extend([self.product(13, "Snowfall"), self.product(14, "Snowfall", 5),
                              self.product(15, "Frost Day"), self.product(16, "Heat Wave")])
        self.assertEqual(self.build(), 2)
        first, second = self.entries[-2:]
        self.assertEqual(first["name"], "Snowfall (V.1)")
        self.assertEqual(first["number"], "001")
        self.assertTrue(first["sourceProduct"])
        self.assertNotIn("scryfallId", first)
        self.assertEqual(second["number"], "")
        self.assertEqual(second["finishes"], ["nonfoil"])

    def test_two_expansion_ids_for_the_same_edition_block_fallback(self):
        self.products[0]["idExpansion"] = 5
        self.rows.append([13, "", "Snowfall (V.1)", "1"])
        self.products.append(self.product(13, "Snowfall"))
        self.assertEqual(self.build(), 0)

    def test_do_not_carry_art_product_ids_over_to_playable_printings(self):
        self.products[1]["name"] = "Art Series: Frost Day"
        self.rows[1][2] = "Art Series: Frost Day (V.1)"
        self.rows.append([13, "", "Frost Day", "2"])
        self.products.append(self.product(13, "Frost Day"))
        self.assertEqual(self.build(), 1)
        self.assertEqual(self.entries[1]["productId"], "")
        self.assertNotIn("powerTools", self.entries[1])
        self.assertEqual(self.entries[-1]["productId"], "13")
        self.assertNotIn("scryfallId", self.entries[-1])

    def test_non_english_paper_variant_requires_both_ids(self):
        self.rows.extend([[13, "rare", "Snowfall (V.1)", "4"], [14, "wrong", "Snowfall (V.3)", "4"]])
        self.products.extend([self.product(13, "Snowfall"), self.product(14, "Snowfall")])
        tables = {
            "cardIdentifiers": [{"uuid": "v", "mcmId": "13", "scryfallId": "rare"},
                                {"uuid": "w", "mcmId": "14", "scryfallId": "other"}],
            "meta": [{"date": "2025-03-01"}],
            "sets": [{"code": "IC", "releaseDate": "2024-01-01"}],
            "cards": [{"uuid": uid, "name": "Snowfall", "setCode": "IC", "language": "Phyrexian",
                       "availability": "paper", "side": "", "isOnlineOnly": "", "isOversized": "",
                       "finishes": "foil", "number": "4"} for uid in ("v", "w")],
        }
        with patch.object(builder, "table", lambda _, name: iter(tables[name])):
            self.assertEqual(self.build(), 1)
        self.assertEqual(self.entries[-1]["productId"], "13")
        self.assertEqual(self.entries[-1]["printedLanguage"], "Phyrexian")
        self.assertEqual(self.entries[-1]["finishes"], ["foil"])

    def test_duplicate_product_guards(self):
        self.products.append(self.product(12, "Frost Day"))
        with self.assertRaisesRegex(ValueError, "Duplicate Cardmarket"):
            self.build()
        self.products.pop()
        self.rows.append(self.rows[1])
        with self.assertRaisesRegex(ValueError, "Duplicate PowerTools"):
            self.build()


if __name__ == "__main__":
    unittest.main()
