"""Refresh Belgian ALDI and SPAR Colruyt Group branches. Requires Python 3.10+ and pymupdf."""
from collections import defaultdict
from io import BytesIO
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote
from urllib.request import urlopen
from zipfile import ZipFile

import pymupdf


def fetch(url):
    with urlopen(url, timeout=40) as response:
        return response.read()


def slug(name):
    plain = unicodedata.normalize("NFKD", name.lower()).encode("ascii", "ignore").decode()
    return re.sub("[^a-z0-9]+", "-", plain).strip("-")


def directory():
    # GeoNames BE postal towns provide approximate search centres, never GPS positions.
    towns = defaultdict(dict)
    with ZipFile(BytesIO(fetch("https://download.geonames.org/export/zip/BE.zip"))) as archive:
        for line in archive.read("BE.txt").decode().splitlines():
            fields = line.split("\t")
            towns[slug(fields[2])][fields[1]] = (fields[2], float(fields[9]), float(fields[10]))

    def store(key, chain, city, street, postcode=""):
        locations = towns.get(slug(city), {})
        if not postcode and len(locations) == 1:
            postcode = next(iter(locations))
        record = dict(id=key, chain=chain, format=chain, city=city, postcode=postcode, street=street)
        if postcode in locations:
            record["city"], record["lat"], record["lon"] = locations[postcode]
        return record

    aldi = fetch("https://www.aldi.be/sitemaps/.aldi-nord-sitemap-stores.xml").decode()
    for city, street, code in re.findall(r"/supermarkten/([^/<>]+)/([^/<>]+)/(\d+)\.html</loc>", aldi):
        # The sitemap also lists the temporary Outlet Enghien at ALDI Binche's address.
        if code == "5096399":
            continue
        yield store("ALDI:be-" + code, "ALDI", unquote(city).replace("-", " ").title(),
                    unquote(street).replace("-", " ").capitalize())

    spar = "https://www.mijnspar.be"
    pages = fetch(spar + "/sitemap.xml").decode()
    editors = fetch(spar + "/verantwoordelijke-uitgevers").decode()
    pdf = re.findall(r'href="(/content/dam/spar/[^"]+\.pdf)"', editors)[-1]
    addresses = defaultdict(list)
    with pymupdf.open(stream=fetch(spar + pdf), filetype="pdf") as document:
        for page in document:
            rows = [line.strip() for line in page.get_text().splitlines()]
            for i in range(2, len(rows) - 1):
                if rows[i-2].startswith("Spar") and re.fullmatch(r"\d{4}", rows[i]):
                    addresses[slug(rows[i+1])].append((rows[i-1], rows[i]))
    for key in re.findall(r"<loc>https://www\.mijnspar\.be/winkels/(spar-[a-z0-9-]+)</loc>", pages):
        place = key.removeprefix("spar-").removesuffix("-0")
        # Never guess an address when multiple branches share a town.
        matches = addresses[place]
        street, postcode = matches[0] if len(matches) == 1 else ("", "")
        yield store(key, "SPAR", place.replace("-", " ").title(), street, postcode)


if __name__ == "__main__":
    stores = sorted(directory(), key=lambda row: row["id"])
    if len(stores) < 600 or len(set(row["id"] for row in stores)) != len(stores):
        raise ValueError("Check store sources before replacing snapshot")
    target = Path(__file__).resolve().parents[1] / "shared/data/stores.json"
    target.write_text("[\n" + ",\n".join("  " + json.dumps(row, ensure_ascii=False, separators=(",", ":"))
                                       for row in stores) + "\n]\n", encoding="utf-8")
