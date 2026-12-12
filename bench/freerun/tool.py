#!/usr/bin/env python3
"""Call one Levy research tool from the shell, or read library text directly.

    tool.py search_corpus '{"query": "meal break", "top_k": 5}'
    tool.py --page <document_id> <page>        # the stored text of one page
    tool.py --find "<title pattern>"           # library documents by title
    tool.py --quote <document_id> "<words>"    # is this exact wording in the document?
"""
import asyncio, json, os, re, sys, types
from pathlib import Path
BACKEND = Path(__file__).resolve().parents[2] / "backend"
sys.path.insert(0, str(BACKEND)); os.chdir(BACKEND)
sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))
out = sys.stdout; sys.stdout = sys.stderr
from dotenv import load_dotenv; load_dotenv(BACKEND / ".env")
from app.services import tools
from app.db.supabase import get_db

def norm(s): return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()

def chunks(doc):
    rows, start = [], 0
    while True:
        r = get_db().table("legal_chunks").select("content,page_start,page_end,chunk_index").eq("document_id", doc).order("chunk_index").range(start, start + 499).execute().data
        rows += r; start += 500
        if len(r) < 500: return rows

a = sys.argv[1:]
if a[0] == "--find":
    r = get_db().table("legal_documents").select("id,title,document_type,pdf_page_count").ilike("title", f"%{a[1]}%").eq("is_global", True).limit(25).execute().data
    res = r
elif a[0] == "--page":
    p = int(a[2]); res = [c for c in chunks(a[1]) if (c["page_start"] or 0) <= p <= (c["page_end"] or c["page_start"] or 0)]
elif a[0] == "--quote":
    text = norm(" ".join(c["content"] for c in chunks(a[1]))); res = {"found": norm(a[2]) in text}
else:
    reg = tools.build_tool_registry(owner_id=None, session_id=None)
    env = asyncio.run(tools.execute_tool(reg, a[0], json.loads(a[1]) if len(a) > 1 else {}, timeout_seconds=60))
    res = env.get("result")
out.write(json.dumps(res, ensure_ascii=False, indent=1, default=str)[:30000] + "\n")
