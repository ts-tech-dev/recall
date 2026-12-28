import json
import posixpath
import re

import pytest
from fastapi.testclient import TestClient

from tests.conftest import keyed

from recall import __version__
from recall.app import create_app

H = {"X-Recall": "1"}


@pytest.fixture()
def client(data):
    return keyed(create_app(auto_index=False))


@pytest.fixture()
def ready(client, notes):
    r = client.post("/api/settings", json={"notes_dir": str(notes), "semantic_search": False, "rerank": False,
                                           "ocr": False}, headers=H)
    assert r.status_code == 200
    r = client.post("/api/index?wait=true", headers=H)
    assert r.json()["index"]["docs"] == 11
    return client


def sse(text: str) -> list[tuple[str, object]]:
    out = []
    for block in text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines())
        out.append((lines["event"], json.loads(lines["data"])))
    return out


def test_ui_served(client):
    r = client.get("/")
    assert r.status_code == 200 and "<title>Recall</title>" in r.text
    # Every script/stylesheet the page loads, and every ES module those import, is served.
    pending = re.findall(r'(?:src|href)="(/static/[^"]+)"', r.text)
    seen = set()
    while pending:
        url = pending.pop()
        if url in seen:
            continue
        seen.add(url)
        res = client.get(url)
        assert res.status_code == 200, url
        if url.endswith(".js") and "/vendor/" not in url:
            base = url.rsplit("/", 1)[0]
            for imp in re.findall(r'^import .* from "(\.{1,2}/[^"]+)";', res.text, re.M):
                pending.append(posixpath.normpath(f"{base}/{imp}"))
    base = f"/static/v{__version__}"  # an address per version, so files kept from an older one aren't used
    assert {f"{base}/js/main.js", f"{base}/js/md/enhance.js", f"{base}/js/export.js"} <= seen
    assert all(url.startswith(base) for url in seen)
    assert client.get(f"{base}/js/main.js").headers["cache-control"] == "no-cache"
    assert client.get(f"{base}/css/print.css").status_code == 200  # loaded by the PDF export's page


def test_status_without_notes(client):
    st = client.get("/api/status").json()
    assert st["notes_dir"] == "" and st["index"] is None
    assert client.get("/api/tree").status_code == 400


def test_writes_require_header(client, notes):
    assert client.post("/api/settings", json={"notes_dir": str(notes)}).status_code == 403


def test_foreign_host_rejected(client):
    assert client.get("/api/status", headers={"Host": "evil.example.com"}).status_code == 403


def test_settings_validation(client, notes):
    assert client.post("/api/settings", json={"notes_dir": "/definitely/not/here"}, headers=H).status_code == 400
    r = client.post("/api/settings", json={"top_k": 500, "api_key": "sk-ignored"}, headers=H).json()
    assert r["top_k"] == 50 and "api_key" not in r


def test_tree(ready, notes):
    t = ready.get("/api/tree").json()
    names = [c["name"] for c in t["children"]]
    assert names[0] == "networking"  # folders first
    assert ".hidden" not in names and "images" not in names
    with_images = ready.get("/api/tree?images=true").json()
    assert "images" in [c["name"] for c in with_images["children"]]
    (notes / "inbox" / "later").mkdir(parents=True)
    inbox = next(c for c in ready.get("/api/tree").json()["children"] if c["name"] == "inbox")
    assert inbox["children"] == [{"name": "later", "path": "inbox/later", "type": "dir", "children": []}]


def test_doc_preview_markdown(ready):
    d = ready.get("/api/doc", params={"path": "networking/vlans.md"}).json()
    assert d["kind"] == "markdown" and d["title"] == "VLAN Setup Guide"
    assert "/api/file?path=images/vlan-diagram.png" in d["markdown"]
    assert d["tags"] == ["networking", "homelab"]


@pytest.mark.parametrize(
    "path,kind", [("k8s-upgrade.pdf", "pdf"), ("onboarding.docx", "markdown"), ("roadmap.pptx", "markdown"),
                  ("inventory.xlsx", "markdown"), ("subnets.csv", "markdown"), ("wiki.html", "markdown"),
                  ("todo.txt", "text"), ("images/vlan-diagram.png", "image")],
)
def test_doc_preview_each_type(ready, path, kind):
    d = ready.get("/api/doc", params={"path": path}).json()
    assert d["kind"] == kind
    assert ready.get(d["raw_url"]).status_code == 200


def test_doc_preview_broken_file(ready):
    assert ready.get("/api/doc", params={"path": "broken.pdf"}).status_code == 422


def test_file_traversal_blocked(ready):
    assert ready.get("/api/file", params={"path": "../data/config.json"}).status_code == 403
    assert ready.get("/api/file", params={"path": "/etc/passwd"}).status_code == 403
    assert ready.get("/api/file", params={"path": "nope.md"}).status_code == 404


def test_hidden_files_not_served(ready, notes):
    (notes / ".git").mkdir(exist_ok=True)
    (notes / ".git" / "config").write_text("secret")
    (notes / ".env.md").write_text("secret")
    for path in (".git/config", ".env.md"):
        assert ready.get("/api/file", params={"path": path}).status_code == 403
        assert ready.get("/api/doc", params={"path": path}).status_code == 403


def test_pages_cannot_be_framed_by_other_sites(client):
    r = client.get("/")
    assert r.headers["x-frame-options"] == "SAMEORIGIN"
    assert r.headers["content-security-policy"].endswith("frame-ancestors 'self'")
    assert client.get("/api/status").headers["content-security-policy"] == "frame-ancestors 'self'"
    assert r.headers["referrer-policy"] == "no-referrer"
    assert r.headers["cross-origin-resource-policy"] == "same-site"


def test_security_document_downloads_with_this_installation(client, data):
    from recall import __version__

    r = client.get("/api/security-doc")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/markdown")
    assert f'filename="Recall-{__version__}-security.md"' in r.headers["content-disposition"]
    assert f"Recall {__version__}" in r.text and str(data) in r.text and "{{" not in r.text


def test_security_document_lists_every_endpoint(client):
    from recall.api.about import SECURITY_DOC

    doc = SECURITY_DOC.read_text()
    for path, methods in client.get("/openapi.json").json()["paths"].items():
        for m in methods:
            assert f"`{m.upper()} {path}" in doc, f"{m.upper()} {path} is missing from SECURITY.md"


def test_file_is_sandboxed(ready):
    r = ready.get("/api/file", params={"path": "wiki.html"})
    assert "sandbox" in r.headers["content-security-policy"]


def test_cache_image_served_and_validated(ready):
    d = ready.get("/api/doc", params={"path": "onboarding.docx"}).json()
    url = d["markdown"].split("](/api/cache-image/")[1].split(")")[0]
    r = ready.get("/api/cache-image/" + url)
    assert r.status_code == 200 and r.content[:4] == b"\x89PNG"
    assert ready.get("/api/cache-image/..%2F..%2Fconfig.json").status_code in (400, 404)


def test_search_with_filters(ready):
    r = ready.get("/api/search", params={"q": "VLAN upgrade", "types": "pdf"}).json()
    assert {x["path"] for x in r["results"]} == {"k8s-upgrade.pdf"}
    r = ready.get("/api/search", params={"q": "router VLAN", "folder": "networking"}).json()
    assert {x["path"] for x in r["results"]} == {"networking/vlans.md", "networking/router.md"}


def test_ask_local_streams_sse(ready):
    r = ready.post("/api/ask", json={"question": "How do I upgrade kubernetes?", "mode": "summary"}, headers=H)
    assert r.headers["content-type"].startswith("text/event-stream")
    ev = sse(r.text)
    assert ev[0][0] == "sources" and ev[0][1][0]["path"] == "k8s-upgrade.pdf"
    assert ev[-1] == ("done", {})


def test_ask_with_filters(ready):
    r = ready.post("/api/ask", json={"question": "VLAN", "mode": "report", "types": ["markdown"]}, headers=H)
    ev = sse(r.text)
    assert ev[0][1] and all(s["ext"] == ".md" for s in ev[0][1])
    assert "### [1]" in "".join(d for e, d in ev if e == "delta")
    assert ev[-1][0] == "done"


def test_ask_unexpected_error_is_reported(ready, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("kaboom")

    monkeypatch.setattr("recall.api.ask.answer_events", boom)
    ev = sse(ready.post("/api/ask", json={"question": "x"}, headers=H).text)
    assert ev == [("error", {"message": "RuntimeError: kaboom"})]


def test_ask_empty_question(ready):
    assert ready.post("/api/ask", json={"question": "  "}, headers=H).status_code == 400


def test_pdf_preview_without_text_and_cached_extraction(ready, notes):
    d = ready.get("/api/doc", params={"path": "k8s-upgrade.pdf", "text": "false"}).json()
    assert d["kind"] == "pdf" and d["markdown"] is None and d["title"] == "K8s Upgrade"
    full = ready.get("/api/doc", params={"path": "k8s-upgrade.pdf"}).json()
    assert "Drain each node" in full["markdown"]
    idx = ready.app.state.recall.require_index()
    assert idx.extracts.get(notes / "k8s-upgrade.pdf", "k8s-upgrade.pdf") is not None  # stored while indexing
    (notes / "k8s-upgrade.pdf").unlink()
    ready.post("/api/index?wait=true", headers=H)
    assert not idx.extracts._file("k8s-upgrade.pdf").exists()


def test_doc_says_when_it_is_a_task_note(ready, notes):
    (notes / "plan.md").write_text("---\nrecall: project\nstatus: Active\n---\n\n# Plan\n\n## Phase 1\n\n- [ ] a\n")
    d = ready.get("/api/doc", params={"path": "plan.md"}).json()
    assert (d["task_note"], d["props"]) == ("project", {"status": "Active"})
    assert "recall:" not in d["markdown"]
    d = ready.get("/api/doc", params={"path": "backups.md"}).json()
    assert (d["task_note"], d["props"]) == (None, {})
