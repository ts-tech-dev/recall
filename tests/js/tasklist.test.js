// The text logic of to-do lists and projects (recall/static/js/tasklist.js). Run by tests/test_tasklist.py.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTask, taskOffsets } from "./tasks.js";
import { BUILT_IN, addTask, archiveFinished, changeTask, finished, noteType, parseNote, progress, sectionNames,
  sectionPriority, setProperty, tickTask, withoutDetails } from "./tasklist.js";

const DAY = "2026-12-28";
const TODO = `---
recall: todo
---

# Tasks

## High

- [ ] Renew the certificate (due 2026-12-20)
- [ ] Send the report

## Normal

- [ ] Update the script
  a note about it
  - [ ] subtask one
  - [x] subtask two

  \`\`\`
# not a heading
- [ ] not a task
  \`\`\`
- [ ] After

## Low

## Archive

- [x] Old one (done 2026-12-01, from Low)
`;
const at = (src, text) => { const i = parseNote(src, noteType(src)).tasks.findIndex(t => t.text === text); assert.ok(i >= 0, text); return i; };
const tick = (src, text, on = true) => {
  const type = noteType(src);
  return tickTask(src, type, at(src, text), on, taskOffsets(src).length, DAY);
};
const section = (src, name) => src.split(new RegExp(`^## ${name}$`, "m"))[1].split(/^## /m)[0].trim();

test("only marked notes are task notes", () => {
  assert.equal(noteType(TODO), "todo");
  assert.equal(noteType("---\nrecall: Project\n---\n"), "project");
  assert.equal(noteType('---\ntitle: x\nrecall: "to-do"\n---\n'), "todo");
  for (const s of ["# Tasks\n- [ ] a\n", "---\ntype: todo\n---\n", "---\nrecall: other\n---\n", "text\n\n---\nrecall: todo\n---\n"])
    assert.equal(noteType(s), null);
});

test("ticking moves a task to the top of the archive with the date and where it was", () => {
  const out = tick(TODO, "Send the report");
  assert.equal(section(out, "High"), "- [ ] Renew the certificate (due 2026-12-20)");
  assert.equal(section(out, "Archive"), "- [x] Send the report (done 2026-12-28, from High)\n- [x] Old one (done 2026-12-01, from Low)");
});

test("everything under a task moves with it, and comes back", () => {
  const out = tick(TODO, "Update the script");
  assert.equal(section(out, "Normal"), "- [ ] After");
  assert.match(section(out, "Archive"), /^- \[x\] Update the script \(done 2026-12-28, from Normal\)\n  a note about it\n  - \[ \] subtask one\n  - \[x\] subtask two\n\n  ```\n# not a heading\n- \[ \] not a task\n  ```\n- \[x\] Old one/);
  const back = tick(out, "Update the script", false);
  assert.match(section(back, "Normal"), /^- \[ \] After\n- \[ \] Update the script\n  a note about it\n  - \[ \] subtask one/);
  assert.equal(section(back, "Archive"), "- [x] Old one (done 2026-12-01, from Low)");
});

test("the due date survives archiving and restoring", () => {
  const out = tick(TODO, "Renew the certificate");
  assert.match(out, /- \[x\] Renew the certificate \(due 2026-12-20\) \(done 2026-12-28, from High\)/);
  assert.equal(section(tick(out, "Renew the certificate", false), "High"),
    "- [ ] Send the report\n- [ ] Renew the certificate (due 2026-12-20)");
});

test("a subtask is ticked where it is", () => {
  const out = tick(TODO, "subtask one");
  assert.match(out, /  - \[x\] subtask one \(done 2026-12-28\)\n  - \[x\] subtask two\n/);
  assert.equal(out.split("\n").length, TODO.split("\n").length);
  assert.equal(tick(out, "subtask one", false), TODO);
});

test("restoring into an empty section, and one that is gone", () => {
  const out = tick(TODO, "Old one", false);
  assert.match(out, /## Low\n\n- \[ \] Old one\n\n## Archive\n/);
  const gone = tick(TODO.replace("## Low\n\n", ""), "Old one", false);
  assert.match(gone, /## Low\n\n- \[ \] Old one\n\n## Archive\n/);
  const noHigh = tick(tick(TODO, "Send the report").replace(/## High\n\n.*\n\n/, ""), "Send the report", false);
  assert.match(noHigh, /# Tasks\n\n## High\n\n- \[ \] Send the report\n\n## Normal\n/);
});

test("the archive is made when missing", () => {
  const out = tick("---\nrecall: todo\n---\n## High\n- [ ] a\n\n\n", "a");
  assert.equal(out, "---\nrecall: todo\n---\n## High\n\n## Archive\n\n- [x] a (done 2026-12-28, from High)\n");
  assert.equal(tick("---\nrecall: todo\n---\n- [ ] a", "a"), "---\nrecall: todo\n---\n\n## Archive\n\n- [x] a (done 2026-12-28)\n");
});

test("a note called Archive isn't all archived", () => {
  const src = "---\nrecall: todo\n---\n# Archive\n\n- [ ] a\n";
  assert.equal(parseNote(src, "todo").tasks[0].archived, false);
});

test("sections after the archive aren't part of it", () => {
  const src = "---\nrecall: todo\n---\n## Archive\n\n### 2025\n\n- [x] old\n\n## High\n\n- [ ] new\n";
  assert.deepEqual(parseNote(src, "todo").tasks.map(t => t.archived), [true, false]);
  assert.match(tick(src, "new"), /### 2025\n\n- \[x\] new \(done 2026-12-28, from High\)\n- \[x\] old\n/);
});

test("other kinds of task lines", () => {
  const src = "---\nrecall: todo\n---\n## High\n\n1. [ ] numbered\n   more\n2. [ ] second\n\n[ ] bare\n\n* Group\n  * [ ] in a group\n    detail\n\n> - [ ] quoted\n\n## Archive\n";
  let out = tick(src, "numbered");
  assert.equal(section(out, "Archive"), "- [x] numbered (done 2026-12-28, from High)\n   more");
  out = tick(out, "bare");
  assert.match(section(out, "Archive"), /^- \[x\] bare \(done/);
  out = tick(out, "in a group");
  assert.match(section(out, "Archive"), /^- \[x\] in a group \(done 2026-12-28, from High\)\n  detail\n/);
  assert.match(section(out, "High"), /\* Group/);
  assert.equal(tick(src, "quoted"), src.replace("> - [ ]", "> - [x]"));  // stays in its quote
});

test("lines that only look like details are left alone", () => {
  const src = "---\nrecall: todo\n---\n## High\n- [ ] Check the water (high)\n- [ ] Ask (Dana)\n- [ ] (due 2027-01-01)\n";
  const t = parseNote(src, "todo").tasks;
  assert.deepEqual(t.map(x => x.text), ["Check the water (high)", "Ask (Dana)", "(due 2027-01-01)"]);
  assert.equal(taskOffsets(withoutDetails(parseNote(src, "todo"))).length, 3);
});

test("section names with brackets and a repeated done group", () => {
  const src = "---\nrecall: project\n---\n## Phase 1 (planning), part A\n- [ ] x (done 2020-01-01, from y)\n\n## Archive\n";
  const t = parseNote(src, "project").tasks[0];
  assert.equal(t.text, "x");
  const out = tick("---\nrecall: project\n---\n## Phase 1 (planning), part A {#p1}\n- [ ] x\n\n## Archive\n", "x");
  assert.match(out, /- \[x\] x \(done 2026-12-28, from Phase 1 \(planning\), part A\)/);
  assert.match(tick(out, "x", false), /part A \{#p1\}\n\n- \[ \] x\n/);
});

test("nothing changes when the checkboxes shown don't match the text", () => {
  assert.equal(tickTask(TODO, "todo", 0, true, 99, DAY), null);
  assert.equal(tickTask(TODO, "todo", 50, true, taskOffsets(TODO).length, DAY), null);
  assert.equal(changeTask(TODO, "todo", 0, 99, { due: DAY }), null);
});

test("archiving tasks ticked by hand keeps their order and dates", () => {
  const src = "---\nrecall: todo\n---\n## High\n- [x] a\n- [ ] b\n- [x] c (done 2026-12-02)\n\n## Archive\n\n- [x] z\n";
  assert.equal(finished(parseNote(src, "todo")), 2);
  const out = archiveFinished(src, "todo", DAY);
  assert.equal(section(out, "Archive"), "- [x] a (done 2026-12-28, from High)\n- [x] c (done 2026-12-02, from High)\n- [x] z");
  assert.equal(section(out, "High"), "- [ ] b");
  assert.equal(archiveFinished(out, "todo", DAY), out);
});

test("adding tasks", () => {
  let s = addTask(TODO, "todo", { text: "  New\nthing ", section: "High", priority: "high", due: "2027-01-05" });
  assert.match(section(s, "High"), /- \[ \] Send the report\n- \[ \] New thing \(due 2027-01-05\)$/);
  s = addTask(s, "todo", { text: "First low", section: "Low" });
  assert.match(s, /## Low\n\n- \[ \] First low\n\n## Archive/);
  assert.equal(addTask(TODO, "todo", { text: "  " }), null);
  const emoji = "---\nrecall: todo\n---\n## 🔴 High priority\n\n## Archive\n";
  assert.match(addTask(emoji, "todo", { text: "x", section: "High" }), /## 🔴 High priority\n\n- \[ \] x\n\n## Archive/);
  assert.match(addTask(emoji, "todo", { text: "x", section: "Normal" }), /## 🔴 High priority\n\n## Normal\n\n- \[ \] x\n\n## Archive/);
  assert.equal(addTask("---\nrecall: todo\n---\n", "todo", { text: "x" }), "---\nrecall: todo\n---\n\n## Normal\n\n- [ ] x\n");
});

test("adding below text that isn't a list", () => {
  const src = "---\nrecall: project\n---\n## Phase 1\nAbout this phase.\n## Phase 2\n";
  assert.equal(addTask(src, "project", { text: "x", section: "Phase 1", priority: "high" }),
    "---\nrecall: project\n---\n## Phase 1\nAbout this phase.\n\n- [ ] x (high)\n\n## Phase 2\n");
});

test("changing priority, due date and phase", () => {
  const n = taskOffsets(TODO).length;
  const moved = changeTask(TODO, "todo", at(TODO, "Update the script"), n, { section: "High" });
  assert.match(section(moved, "High"), /Send the report\n- \[ \] Update the script\n  a note about it\n  - \[ \] subtask one/);
  assert.equal(changeTask(TODO, "todo", 0, n, { section: "High" }), TODO);  // already there
  assert.match(changeTask(TODO, "todo", 0, n, { due: "2027-02-01" }), /certificate \(due 2027-02-01\)\n/);
  assert.match(changeTask(TODO, "todo", 0, n, { due: "" }), /certificate\n/);
  const p = "---\nrecall: project\n---\n## A\n- [ ] x (high, due 2027-01-05)\n## B\n";
  assert.match(changeTask(p, "project", 0, 1, { priority: "normal" }), /- \[ \] x \(due 2027-01-05\)\n/);
  assert.match(changeTask(p, "project", 0, 1, { priority: "low", due: "" }), /- \[ \] x \(low\)\n/);
  assert.match(changeTask(p, "project", 0, 1, { section: "B" }), /## A\n\n?## B\n\n- \[ \] x \(high, due 2027-01-05\)\n$/);
});

test("progress counts archived tasks for the phase they came from, not subtasks", () => {
  let p = BUILT_IN.find(t => t.id === "project").content;
  assert.deepEqual(sectionNames(parseNote(p, "project")), ["Phase 1: Planning", "Phase 2: Build", "Phase 3: Finish"]);
  for (const text of ["a", "b", "c"]) p = addTask(p, "project", { text, section: "Phase 1: Planning" });
  p = p.replace("- [ ] b\n", "- [ ] b\n  - [ ] b1\n  - [x] b2\n");
  p = tick(tick(p, "a"), "b");
  const g = progress(parseNote(p, "project"));
  assert.deepEqual([g.done, g.total, g.sections.get("Phase 1: Planning")], [2, 3, { done: 2, total: 3 }]);
});

test("front matter values", () => {
  const p = BUILT_IN.find(t => t.id === "project").content;
  let s = setProperty(p, "target", "2027-03-31");
  s = setProperty(s, "status", "On $& hold");
  assert.match(s, /^---\nrecall: project\nstatus: On \$& hold\ntarget: 2027-03-31\n---\n\n# /);
  assert.match(setProperty(s, "target", ""), /\ntarget:\n---\n/);
  assert.match(setProperty("---\nrecall: project\n---\nx", "status", "Done"), /^---\nrecall: project\nstatus: Done\n---\nx$/);
  assert.equal(setProperty("no front matter", "status", "Done"), null);
});

test("priority sections", () => {
  const got = ["High", "low", "🟡 Medium", "Normal priority", "High-level goals", "Someday"].map(sectionPriority);
  assert.deepEqual(got, ["high", "low", "normal", "normal", null, null]);
});

// Random notes: whatever is ticked, no line is lost, tasks keep their count, and the page and the text agree.
test("random edits never lose anything", () => {
  let seed = 7;
  const rnd = n => { seed = Number((BigInt(seed) * 1103515245n + 12345n) % 2147483648n); return (seed >>> 9) % n; };
  const pick = a => a[rnd(a.length)];
  const words = src => src.replace(/ \(done [^\n]*\)$/gm, "").replace(/\[[ xX]\]/g, "").match(/w\d+/g).sort().join();
  for (let round = 0; round < 1500; round++) {
    const lines = ["---", "recall: " + pick(["todo", "project"]), "---"];
    for (let i = 0, n = 3 + rnd(16); i < n; i++) {
      const w = `w${i}`;
      lines.push(pick([`## ${w}`, "## Archive", "## High", "", "", w, `  ${w}`, `- ${w}`, `- [ ] ${w}`, `- [x] ${w}`, `  - [ ] ${w}`,
        `    - [ ] ${w}`, `\t- [x] ${w}`, `1. [ ] ${w}`, `[ ] ${w}`, `> - [ ] ${w}`, `- [ ] ${w} (due 2027-01-01)`, `> ${w}`, `* [ ] ${w}`]));
    }
    let src = lines.join("\n") + pick(["", "\n"]);
    if (!/w\d/.test(src)) continue;
    const type = noteType(src), before = words(src), count = taskOffsets(src).length;
    for (let k = 0; k < 6; k++) {
      const note = parseNote(src, type);
      assert.deepEqual(note.tasks.map(t => t.line), taskOffsets(src).map(o => src.slice(0, o).split("\n").length - 1));
      assert.equal(taskOffsets(withoutDetails(note)).length, count);
      if (!count) break;
      const i = rnd(count), t = note.tasks[i];
      const next = k === 5 ? archiveFinished(src, type, DAY) : tickTask(src, type, i, !t.checked, count, DAY);
      assert.equal(words(next), before, src + "\n=====\n" + next);
      assert.equal(taskOffsets(next).length, count, src + "\n=====\n" + next);
      if (k < 5) {
        const moved = parseNote(next, type).tasks.find(x => x.text === t.text);
        assert.equal(moved.checked, !t.checked);
        if (t.parent < 0 && !t.quoted) assert.equal(moved.archived, !t.checked, src + "\n=====\n" + next);
      }
      src = next;
    }
  }
});

test("ordinary notes keep plain checkboxes", () => {
  assert.equal(setTask("# x\n\n- [ ] a\n- [ ] b\n", 1, true, 2), "# x\n\n- [ ] a\n- [x] b\n");
});
