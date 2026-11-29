from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
HTML_FILE = ROOT / "index.html"
CSS_FILE = ROOT / "styles.css"

class SiteParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.duplicates = set()
        self.fragments = []
        self.local_files = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        element_id = attrs.get("id")
        if element_id:
            if element_id in self.ids:
                self.duplicates.add(element_id)
            self.ids.add(element_id)
        for key in ("href", "src"):
            value = attrs.get(key, "")
            if not value or value.startswith(("#", "http://", "https://", "mailto:", "tel:", "data:", "javascript:")):
                if key == "href" and value.startswith("#"):
                    self.fragments.append(value[1:])
                continue
            parsed = urlsplit(value)
            if parsed.path:
                self.local_files.append(parsed.path)

parser = SiteParser()
parser.feed(HTML_FILE.read_text(encoding="utf-8"))
errors = []

if parser.duplicates:
    errors.append("Duplicate HTML IDs: " + ", ".join(sorted(parser.duplicates)))

missing_fragments = sorted(set(parser.fragments) - parser.ids)
if missing_fragments:
    errors.append("Broken in-page links: " + ", ".join("#" + item for item in missing_fragments))

for relative in sorted(set(parser.local_files)):
    target = (ROOT / relative).resolve()
    if not target.is_relative_to(ROOT) or not target.is_file():
        errors.append("Missing or unsafe local asset: " + relative)

css = CSS_FILE.read_text(encoding="utf-8")
for raw_url in re.findall(r"""url\(\s*["']?([^"')]+)["']?\s*\)""", css):
    value = raw_url.strip()
    if not value or value.startswith(("data:", "http://", "https://", "#")):
        continue
    target = (ROOT / value).resolve()
    if not target.is_relative_to(ROOT) or not target.is_file():
        errors.append("Missing CSS asset: " + value)

if errors:
    print("\n".join("ERROR: " + item for item in errors))
    sys.exit(1)

print("Website checks passed.")
print(f"Checked {len(parser.ids)} unique IDs and {len(set(parser.local_files))} local HTML assets.")
