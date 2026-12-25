"""Check actual content after Vercel confirms this deployment, using stored data only."""
import json
import re
from html.parser import HTMLParser
from urllib.request import urlopen
from xml.etree import ElementTree as XML

ROOT = "https://theblueboard.co"


def fetch(path, kind):
    with urlopen(ROOT + path, timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != kind:
            raise ValueError("Unexpected response for " + path)
        return response.read().decode("utf-8")


class FlightPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.canonical = None
        self.has_record = False
        self.indexable = True

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "link" and values.get("rel") == "canonical":
            self.canonical = values.get("href")
        if tag == "meta" and values.get("name") == "robots":
            self.indexable = "noindex" not in values.get("content", "").lower()
        if "data-fp-archive" in values:
            self.has_record = True


def check(get=fetch):
    root = XML.fromstring(get("/sitemap-flights.xml", "application/xml"))
    ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
    urls = [r.findtext(ns+"loc") or "" for r in root.findall(ns+"url")]
    if root.tag != ns+"urlset" or not urls or len(set(urls)) != len(urls):
        raise ValueError("Missing or duplicate flight URLs")
    if not all(re.fullmatch(re.escape(ROOT) + r"/flight/UA[1-9][0-9]{0,3}", url) for url in urls):
        raise ValueError("Unexpected flight address")
    # The sitemap and HTML have independent caches. A single number can
    # change routes while the previous XML is still being served.
    for url in urls[:3]:
        ident = url.rsplit("/", 1)[1]
        page = FlightPage()
        page.feed(get("/flight/" + ident, "text/html"))
        if page.canonical != url or not page.indexable or not page.has_record:
            continue
        data = json.loads(get("/api/flight?ident=" + ident, "application/json"))
        if data.get("ident") == ident and data.get("status") == "ok":
            print(f"Flight XML, HTML and JSON OK ({len(urls)} URLs, {ident})")
            return
    raise ValueError("Flight sample lacks canonical, indexable archive HTML or valid status data")


if __name__ == "__main__":
    check()
