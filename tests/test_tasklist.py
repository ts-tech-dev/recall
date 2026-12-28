"""To-do lists and projects: the text logic (JavaScript, run with node) and what the server says about such notes."""

import shutil
import subprocess
from pathlib import Path

import pytest

from recall.extractors.markdown import parse_frontmatter, task_note

JS = Path(__file__).parents[1] / "recall" / "static" / "js"


@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_tasklist_js(tmp_path):
    for f in (JS / "tasks.js", JS / "tasklist.js", Path(__file__).parent / "js" / "tasklist.test.js"):
        shutil.copy(f, tmp_path)
    (tmp_path / "package.json").write_text('{"type": "module"}')
    r = subprocess.run(["node", "--test", "tasklist.test.js"], cwd=tmp_path, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout + r.stderr


@pytest.mark.parametrize("front, expected", [
    ("recall: todo", ("todo", {})),
    ("recall: To-Do", ("todo", {})),
    ("recall: project\nstatus: On hold\ntarget: 2027-03-31\nowner: x", ("project", {"status": "On hold", "target": "2027-03-31"})),
    ("recall: project\ntarget:", ("project", {})),
    ("recall: [todo]", (None, {})),
    ("type: todo\nstatus: Active", (None, {})),
])
def test_task_note(front, expected):
    assert task_note(parse_frontmatter(f"---\n{front}\n---\n\n# x\n")[0]) == expected
