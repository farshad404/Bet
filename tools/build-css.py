#!/usr/bin/env python3
"""Build bundle.min.css from the readable CSS sources (in cascade order).
Run after editing any source CSS:  python3 tools/build-css.py
Then bump the ?v= hash for bundle.min.css in index.html (script prints it)."""
import hashlib, pathlib, re
ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCES = ["style.css", "auth.css", "achievements.css", "seasons.css", "we3.css"]

def minify(css: str) -> str:
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)          # comments
    css = re.sub(r"\s+", " ", css)                            # collapse ws
    css = re.sub(r"\s*([{}:;,>~])\s*", r"\1", css)            # around punctuation
    css = css.replace(";}", "}")
    return css.strip()

bundle = "\n".join((ROOT / name).read_text() for name in SOURCES)
out = "/* FootballIQ bundle — built by tools/build-css.py from " + ", ".join(SOURCES) + " */\n" + minify(bundle) + "\n"
(ROOT / "bundle.min.css").write_text(out)
print("bundle.min.css", len(out), "bytes; ?v=" + hashlib.sha256(out.encode()).hexdigest()[:8])
