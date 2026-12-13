"""Optional Windows integration check invoked by check-tauri-export.mjs."""
from pathlib import Path
import sys

import pymupdf
from win32com.client import DispatchEx


def render(word, source):
    document = word.Documents.Open(str(source), ReadOnly=True, AddToRecentFiles=False)
    try:
        document.ExportAsFixedFormat(str(source.with_suffix(".pdf")), 17)
    finally:
        document.Close(0)


def compare(folder, preset):
    with (pymupdf.open(folder / f"{preset}-electron.pdf") as reference,
          pymupdf.open(folder / f"{preset}-rust.pdf") as actual):
        if len(actual) < 2 or len(actual) != len(reference):
            raise ValueError(f"{preset}: page count {len(actual)} vs {len(reference)}")
        for i, page in enumerate(actual):
            expected = reference[i]
            if not page.get_text().strip() or page.rect != expected.rect:
                raise ValueError(f"{preset}: empty page or incorrect dimensions on {i+1}")
            if page.get_pixmap(dpi=144).samples != expected.get_pixmap(dpi=144).samples:
                raise ValueError(f"{preset}: rendering differs on page {i+1}")
        print(f"{preset}: {len(actual)} pages matched at 144 dpi")


def main(folder):
    # Keep the user's existing Word session separate.
    word = DispatchEx("Word.Application")
    try:
        word.Visible = False
        word.DisplayAlerts = 0
        word.AutomationSecurity = 3  # Disable macros.
        for preset in ("standard", "gost"):
            for engine in ("electron", "rust"):
                render(word, folder / f"{preset}-{engine}.docx")
            compare(folder, preset)
    finally:
        word.Quit(0)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
