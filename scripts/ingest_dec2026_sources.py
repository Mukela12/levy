#!/usr/bin/env python3
"""Ingest the December 2026 source additions staged from official sites.

Customs and Excise (Amendment) Acts 11 and 18 of 2025 (parliament.gov.zm),
ZRA practice notes and budget highlights (zra.org.zm), and Bank of Zambia
Acts, regulations, directives and guidelines (boz.zm). Staged and checked by
hand into STAGE with manifest.json (see the research report
"New sources for Levy 2026-12"). Scans are OCR'd first (ocrmypdf), so no
document goes in as a title with no text. Re-runnable: identical files are
skipped by hash.

  backend/.venv/bin/python scripts/with_harvest_key.py scripts/ingest_dec2026_sources.py STAGE_DIR [--dry-run]
"""
import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "scripts"))
from app.db.supabase import get_db  # noqa: E402
from app.services.form_ingester import ingest_form_pdf  # noqa: E402
from harvest_judgments_v2 import store, pages_of  # noqa: E402

# Left out on purpose (12 Dec 2026 staging review).
EXCLUDE = {
    "boz/boz_1228.pdf": "byte-identical copy of boz_692",
    "boz/boz_1232.pdf": "second copy of the BFSA 2017 (boz_1231)",
    "boz/boz_1266.pdf": "same Gazette Notice as boz_1265",
    "boz/boz_1242.pdf": "SI 182/1995 revoked by rule 28 of SI 62/2025",
    "boz/boz_1244.pdf": "SI 184/1995 revoked by rule 28 of SI 62/2025",
    "boz/boz_1261.pdf": "AML Directives 2004 repealed by the 2017 Directives",
    "boz/boz_1371.pdf": "a DRAFT, replaced by the gazetted Deposit Insurance Directives 2025",
    "boz/boz_1233.pdf": "a 2007 letter to banks, not a legal instrument",
    # already in the library
    "boz/boz_692.pdf": "held: Banking and Financial Services (Amendment) Act, 2020",
    "boz/boz_1230.pdf": "held: Bank of Zambia Act, 2022",
    "boz/boz_1231.pdf": "held: Banking and Financial Services Act (Cap. 387)",
    "boz/boz_1235.pdf": "held: Credit Reporting Act, 2018",
    "boz/boz_1236.pdf": "held: Movable Property (Security Interest) Act, 2016",
    "zra/zra_33.pdf": "held: ZRA Practice Note No. 1 of 2026",
}
FORCE_OCR = {"zra/zra_37.pdf", "zra/zra_38.pdf"}      # text drawn as images or outlines
BFSA_NOTE = ("Made under the Banking and Financial Services Act (Cap. 387). The Banking and Financial "
             "Services Act, 2026 (No. 9 of 2026) will repeal Cap. 387 when it commences, but its section "
             "214(5) keeps orders, notices and directives in force until revoked.")
OLD_REGS = ("Made in 1995/1996 under the Banking and Financial Services Act, 1994, before the 2017 Act. "
            "Check that it has not been revoked or replaced before relying on it.")


def doc_type(m: dict) -> str:
    if m["group"] == "customs" or m["kind"] == "act":
        return "act"
    if m["kind"] in ("directive", "regulation"):
        return "statutory_instrument"
    return "reference"


def authority(m: dict) -> str:
    if m["group"] == "customs":
        return "Parliament of Zambia"
    if m["group"] == "zra":
        return "Zambia Revenue Authority"
    return "Parliament of Zambia" if m["kind"] == "act" else "Bank of Zambia"


def describe(m: dict) -> tuple[str, str]:
    title = m["title"].strip()
    year = m.get("year")
    if m["group"] == "zra":
        if m["kind"] == "budget_highlights" and year == 2027:
            title += " (proposals in the 2027 Budget, not yet law)"
            return title, ("Zambia Revenue Authority summary of the tax changes PROPOSED in the 2027 national "
                           "budget. These are proposals until the amending Acts are passed; do not state them "
                           "as current law.")
        if m["kind"] == "budget_highlights":
            return title, f"Zambia Revenue Authority summary of the tax changes in the {year} national budget."
        return title, ("Zambia Revenue Authority practice note: ZRA's published explanation of how it applies "
                       "the tax law. It is guidance, not law; the Act itself governs. Later Acts may have "
                       "changed the figures.")
    if m["group"] == "customs":
        return title, "Act of Parliament amending the Customs and Excise Act (Cap. 322)."
    desc = "Published by the Bank of Zambia."
    if m["kind"] in ("directive", "regulation", "guideline") and (year or 0) >= 2017:
        desc += " " + BFSA_NOTE
    if m["kind"] == "regulation" and (year or 0) < 2000:
        desc += " " + OLD_REGS
    return title, desc


def ocr(src: Path, dst: Path, force: bool) -> Path:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.is_file():
        return dst
    cmd = [sys.executable, "-m", "ocrmypdf", "--force-ocr" if force else "--skip-text",
           "-l", "eng", "--optimize", "0", "--output-type", "pdf", str(src), str(dst)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode not in (0, 6):            # 6 = already had text (skip-text)
        raise RuntimeError(f"ocrmypdf {r.returncode}: {r.stderr[-300:]}")
    return dst if dst.is_file() else src


def slug(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:80]


def main() -> int:
    stage = Path(sys.argv[1])
    dry = "--dry-run" in sys.argv
    manifest = json.loads((stage / "manifest.json").read_text())
    db = get_db()
    done = skipped = excluded = failed = 0
    for m in manifest:
        if m["file"] in EXCLUDE:
            excluded += 1
            print(f"  exclude {m['file']}: {EXCLUDE[m['file']]}", flush=True)
            continue
        title, desc = describe(m)
        dtype = doc_type(m)
        src = stage / m["file"]
        if dry:
            print(f"  would ingest [{dtype}] {title[:90]}  ({'text' if m['text_layer'] else 'OCR'})", flush=True)
            done += 1
            continue
        try:
            path = src if (m["text_layer"] and m["file"] not in FORCE_OCR) else \
                ocr(src, stage / "ocr" / m["file"], m["file"] in FORCE_OCR)
            res = ingest_form_pdf(str(path), title=title, short_name=title[:120], description=desc,
                                  document_type=dtype, category=dtype,
                                  issuing_authority=authority(m), source_url=m["source_url"])
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"  FAILED {m['file']}: {type(e).__name__}: {str(e)[:200]}", flush=True)
            continue
        if res.get("status") == "skipped":
            skipped += 1
            print(f"  skip (same file already held): {title[:80]}", flush=True)
            continue
        b = Path(path).read_bytes()
        doc = res["document"]
        upd = {"is_global": True, "owner_id": None, "pdf_storage_path": store(b, f"dec2026/{slug(title)}.pdf"),
               "pdf_page_count": pages_of(b), "canonical_url": m["source_url"]}
        if m.get("year"):
            upd["year"] = m["year"]
        if m["group"] == "customs" and m.get("number"):
            upd["act_number"] = str(m["number"]).replace("Act No. ", "").replace("No. ", "")
        db.table("legal_documents").update(upd).eq("id", doc["id"]).execute()
        done += 1
        print(f"  INGESTED [{dtype}] {title[:80]} (chunks={doc.get('total_chunks')})", flush=True)
    print(f"\nDONE ingested={done} skipped={skipped} excluded={excluded} failed={failed}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
