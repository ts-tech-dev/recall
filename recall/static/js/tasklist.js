// Task notes: to-do lists and projects, whose finished tasks move to an "Archive" section with the date.
// Only the notes marked "recall: todo" or "recall: project" in their front matter work this way.
//
// Everything is plain text in the note, so it reads the same in any Markdown editor:
//
//   ## High                                       a section (to-do: a priority; project: a phase)
//   - [ ] Send the report (due 2027-01-05)        in a project also (high) or (high, due 2027-01-05)
//   ## Archive
//   - [x] Order a battery (done 2026-12-28, from High)
//
// This file only works on text (no page access). Functions that change a note take its source and return the new
// source, or null if it can't be done safely. Tasks are numbered as in tasks.js: the Nth checkbox shown is the Nth
// task line. `expected` is the number of checkboxes shown; if the source has another number, nothing is changed.

import { FENCE, FRONTMATTER, TASK } from "./tasks.js";

export const PRIORITIES = ["high", "normal", "low"];
const LABELS = { high: "High", normal: "Normal", low: "Low" };
const ARCHIVE = /^archived?(?: tasks)?$/i;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const ITEM = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const DONE = /^(.*\S)[ \t]+\(done (\d{4}-\d\d-\d\d)(?:, from (.+))?\)[ \t]*$/i;
const INFO = /^(.*\S)[ \t]+\((?:(high|normal|low)(?:,[ \t]*due (\d{4}-\d\d-\d\d))?|due (\d{4}-\d\d-\d\d)(?:,[ \t]*(high|normal|low))?)\)[ \t]*$/i;
// Lines that start a block of their own, so they don't continue the paragraph above.
const OWN_BLOCK = /^(?:#{1,6}[ \t]|>|`{3}|~{3}|%%|<|\||\[[ xX]\][ \t]|(?:[-*_][ \t]*){3,}$)/;
// Sections of a project that aren't phases, unless they have tasks.
const NOT_A_PHASE = /^(?:goals?|decisions?|notes?|links?|overview|background|summary)\b/i;

/** "todo", "project" or null, from the front matter of a note's source. */
export function noteType(src) {
  const fm = FRONTMATTER.exec(src);
  const m = fm && /^recall[ \t]*:[ \t]*["']?(to-?do|project)["']?[ \t]*$/im.exec(fm[0]);
  return m ? m[1].toLowerCase().replace("-", "") : null;
}

/** The priority a section stands for ("High", "Low priority", "🔴 High"), or null. */
export function sectionPriority(name) {
  const m = /^[^\p{L}\p{N}]*(high|normal|medium|low)(?: priority)?[^\p{L}\p{N}]*$/iu.exec(name);
  return m ? m[1].toLowerCase().replace("medium", "normal") : null;
}

/** Width of a line's indentation, a tab counting to the next multiple of 4. */
function indentOf(line) {
  let w = 0;
  for (const ch of line) {
    if (ch === "\t") w += 4 - (w % 4);
    else if (ch === " ") w++;
    else break;
  }
  return w;
}

/** The text of a task without its "(high, due …)" and "(done …)" groups, and what they say. */
function splitText(text, type) {
  const out = { text: text.trimEnd(), priority: null, due: null, done: null, from: null };
  const d = DONE.exec(out.text);
  if (d) { out.text = d[1]; out.done = d[2]; out.from = d[3] ?? null; }
  const i = INFO.exec(out.text);
  // In a to-do list the section is the priority, so a lone "(high)" there is just text.
  if (i && (type === "project" || i[3] || i[4])) {
    out.text = i[1];
    out.priority = (i[2] || i[5] || "").toLowerCase() || null;
    out.due = i[3] || i[4] || null;
  }
  return out;
}

function joinText({ text, priority, due, done, from }) {
  const info = [priority && priority !== "normal" && priority, due && `due ${due}`].filter(Boolean).join(", ");
  return text + (info ? ` (${info})` : "") + (done ? ` (done ${done}${from ? `, from ${from}` : ""})` : "");
}

/**
 * Where a task's lines end: its text, notes and subtasks (anything indented under it).
 * `bare` is a "[ ] task" outside a list, which takes a single line of text.
 */
function blockEnd(lines, start, indent, bare) {
  let end = start + 1, blank = false, fence = null;
  for (let j = start + 1; j < lines.length; j++) {
    const line = lines[j];
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      end = j + 1;
      continue;
    }
    if (!line.trim()) { blank = true; continue; }
    const w = indentOf(line);
    const inside = ITEM.test(line) ? w > indent + 1
      : w > indent || (!blank && !bare && !OWN_BLOCK.test(line.trimStart()));
    if (!inside) break;
    if (f) fence = f[1];
    end = j + 1;
    blank = false;
  }
  return end;
}

/**
 * The sections and tasks of a note (its source, or the text shown, which has no front matter).
 * tasks: {line, end, indent, prefix, checked, parent, quoted, bare, section, archived, text, priority, due, done, from}
 *   parent: the task it is a subtask of (-1: none); section: index in `headings` (-1: none).
 */
export function parseNote(src, type) {
  const fm = FRONTMATTER.exec(src);
  const head = fm ? fm[0].split("\n").length - 1 : 0;
  const lines = src.split("\n");
  const headings = [], tasks = [];
  let stack = [], fence = null, blank = false, archive = null;  // stack: open list items {indent, task}
  for (let i = head; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) { fence = f[1]; blank = false; continue; }
    if (!line.trim()) { blank = true; continue; }
    const w = indentOf(line);
    const h = HEADING.exec(line);
    if (h) {
      const heading = { line: i, level: h[1].length, text: h[2].replace(/\s*\{#[\w-]+\}$/, "").trim() };
      if (archive && !archive.closed && heading.level <= archive.level) archive.closed = true;
      if (!archive && heading.level > 1 && ARCHIVE.test(heading.text)) archive = Object.assign(heading, { closed: false });
      heading.archived = !!archive && !archive.closed;
      headings.push(heading);
      stack = [];
      blank = false;
      continue;
    }
    const m = TASK.exec(line), item = ITEM.test(line);
    const quoted = !!m && m[1].includes(">"), bare = !!m && !quoted && !item;
    if (item || bare) {
      while (stack.length && stack.at(-1).indent > w + 1) stack.pop();
      if (stack.length && w <= stack.at(-1).indent + 1) stack.pop();  // a sibling
    } else if (w === 0 && blank) stack = [];
    if (m) {
      const parent = quoted ? -1 : stack.findLast(s => s.task >= 0)?.task ?? -1;
      const at = m[0].length + 1;  // after the "]"
      const gap = /^[ \t]+/.exec(line.slice(at))[0].length;
      tasks.push({ line: i, end: quoted ? i + 1 : blockEnd(lines, i, w, bare), indent: w, prefix: line.slice(0, at + gap),
        checked: m[2] !== " ", parent, quoted, bare, section: headings.length - 1,
        archived: !!headings.at(-1)?.archived, ...splitText(line.slice(at + gap), type) });
    }
    if (item || bare) stack.push({ indent: w, task: m ? tasks.length - 1 : -1 });
    blank = false;
  }
  return { type, head, lines, headings, tasks, archive };
}

/** Tasks that count and move on their own: not subtasks, and not in a quote or callout. */
const main = t => t.parent < 0 && !t.quoted;

/** The name a task's section gets in "from …". The note's title (level 1) isn't a section to go back to. */
function sectionName(note, t) {
  const h = note.headings[t.section];
  return h && h.level > 1 ? h.text : null;
}

/** {done, total, sections: Map(name → {done, total})}. Archived tasks count for the section they came from. */
export function progress(note) {
  const out = { done: 0, total: 0, sections: new Map() };
  for (const t of note.tasks.filter(main)) {
    const name = t.archived ? t.from : sectionName(note, t);
    if (name && !out.sections.has(name)) out.sections.set(name, { done: 0, total: 0 });
    for (const c of [out, name && out.sections.get(name)]) if (c) { c.total++; if (t.checked) c.done++; }
  }
  return out;
}

/** Names of the sections a task can be added or moved to: the priorities (to-do) or phases (project). */
export function sectionNames(note) {
  if (note.type === "todo") return PRIORITIES.map(p => LABELS[p]);
  const counts = progress(note).sections;
  return [...new Set(note.headings.filter(h => h.level > 1 && !h.archived && h.text &&
    (!NOT_A_PHASE.test(h.text) || counts.has(h.text))).map(h => h.text))];
}

/** Tasks ticked by hand (typed "[x]") that haven't been archived. */
export const finished = note => note.tasks.filter(t => main(t) && t.checked && !t.archived).length;

/** The text to show: the note without the "(due …)" and "(done …)" groups, which are shown as badges. */
export function withoutDetails(note) {
  const lines = [...note.lines];
  for (const t of note.tasks) if (!t.quoted) lines[t.line] = t.prefix + t.text;
  return lines.join("\n");
}

// ------------------------------------------------------------------ changes

function load(src, type, expected) {
  const note = parseNote(src, type);
  return expected === undefined || note.tasks.length === expected ? note : null;
}

const withMark = (prefix, checked) => prefix.replace(/\[[ xX]\]([ \t]+)$/, `[${checked ? "x" : " "}]$1`);
const write = (note, t) => { note.lines[t.line] = withMark(t.prefix, t.checked) + joinText(t); };

/** Take a task's lines out of the note: moved to the left margin, as "- [ ] …". */
function cut(note, t) {
  const block = note.lines.slice(t.line, t.end);
  block[0] = `- [${t.checked ? "x" : " "}] ` + joinText(t);
  if (t.indent) {
    for (let i = 1; i < block.length; i++) {
      const w = indentOf(block[i]);
      if (block[i].trim()) block[i] = " ".repeat(Math.max(0, w - t.indent)) + block[i].trimStart();
    }
  }
  note.lines.splice(t.line, t.end - t.line);
  const blankAt = i => i >= note.lines.length || !note.lines[i].trim();
  if (t.line > note.head && blankAt(t.line - 1) && blankAt(t.line) && t.line < note.lines.length) note.lines.splice(t.line, 1);
  return block;
}

/** Put lines at `at`, with blank lines where they'd otherwise run into the text around them. */
function put(lines, at, block) {
  const before = lines[at - 1], after = lines[at];
  const lead = at > 0 && before.trim() && !ITEM.test(before) && !/^[ \t]/.test(before) ? [""] : [];
  const tail = after === undefined || (after.trim() && !ITEM.test(after)) ? [""] : [];
  lines.splice(at, 0, ...lead, ...block, ...tail);
}

/** Index in `headings` of the section named `name` outside the archive (added before the archive if missing). */
function ensureSection(lines, type, name) {
  const find = note => {
    const open = h => h.level > 1 && !h.archived;
    let i = note.headings.findIndex(h => open(h) && h.text === name);
    if (i < 0 && type === "todo" && sectionPriority(name))
      i = note.headings.findIndex(h => open(h) && sectionPriority(h.text) === sectionPriority(name));
    return i;
  };
  let note = parseNote(lines.join("\n"), type);
  const found = find(note);
  if (found >= 0) return { note, index: found };
  // A missing priority goes above the lower ones; anything else goes last, above the archive.
  const rank = h => PRIORITIES.indexOf(sectionPriority(h.text));
  const mine = type === "todo" ? PRIORITIES.indexOf(sectionPriority(name)) : -1;
  const next = (mine >= 0 && note.headings.find(h => !h.archived && rank(h) > mine)) || note.archive;
  let at = next ? next.line : lines.length;
  if (!next) {
    while (at > note.head && !lines[at - 1].trim()) at--;
    lines.length = at;
  }
  const lead = at > 0 && lines[at - 1].trim() ? [""] : [];
  lines.splice(at, 0, ...lead, `## ${name}`, "");
  note = parseNote(lines.join("\n"), type);
  return { note, index: find(note) };
}

/** Add lines after the last task of a section (or at its end, if it has none). */
function putInSection(lines, type, name, block) {
  const { note, index } = ensureSection(lines, type, name);
  const last = note.tasks.filter(t => main(t) && t.section === index).at(-1);
  let at;
  if (last && !last.indent) at = last.end;
  else {
    at = note.headings[index + 1]?.line ?? lines.length;
    while (at > note.headings[index].line + 1 && !lines[at - 1].trim()) at--;
  }
  put(lines, at, block);
}

/** Add lines at the top of the archive (made at the end of the note if there is none). */
function putInArchive(lines, type, block) {
  let note = parseNote(lines.join("\n"), type);
  if (!note.archive) {
    while (lines.length > note.head && !lines.at(-1).trim()) lines.pop();
    if (lines.length) lines.push("");
    lines.push("## Archive", "");
    note = parseNote(lines.join("\n"), type);
  }
  const first = note.tasks.find(t => t.archived && main(t) && !t.indent);
  if (first) { lines.splice(first.line, 0, ...block); return; }
  const next = note.headings.find(h => h.line > note.archive.line);
  let at = next?.line ?? lines.length;
  while (at > note.archive.line + 1 && !lines[at - 1].trim()) at--;
  put(lines, at, block);
}

/** The section for a task that doesn't say where it came from. */
function defaultSection(note) {
  return note.type === "todo" ? LABELS.normal : sectionNames(note)[0] ?? "Tasks";
}

function archiveTask(note, t, today) {
  Object.assign(t, { checked: true, done: t.done || today, from: sectionName(note, t) });
  const block = cut(note, t);
  putInArchive(note.lines, note.type, block);
}

/**
 * Tick or untick task `index`. Ticking moves it, with everything under it, to the top of the archive; unticking an
 * archived one puts it back at the end of the section it came from. Subtasks stay under their task.
 */
export function tickTask(src, type, index, checked, expected, today) {
  const note = load(src, type, expected), t = note?.tasks[index];
  if (!t) return null;
  if (t.quoted) { note.lines[t.line] = withMark(t.prefix, checked) + note.lines[t.line].slice(t.prefix.length); }
  else if (checked) {
    if (main(t) && !t.archived) archiveTask(note, t, today);
    else { t.checked = true; t.done = today; write(note, t); }
  } else {
    const from = t.from;
    Object.assign(t, { checked: false, done: null, from: null });
    if (main(t) && t.archived) {
      const home = from ?? defaultSection(note);
      const block = cut(note, t);
      putInSection(note.lines, type, home, block);
    } else write(note, t);
  }
  return note.lines.join("\n");
}

/** Archive every task ticked by hand, keeping their order. */
export function archiveFinished(src, type, today) {
  for (;;) {
    const note = parseNote(src, type);
    const t = note.tasks.filter(t => main(t) && t.checked && !t.archived).at(-1);
    if (!t) return src;
    archiveTask(note, t, today);
    src = note.lines.join("\n");
  }
}

/** A new task at the end of `section`. */
export function addTask(src, type, { text, section, priority = null, due = null }) {
  text = text.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const note = parseNote(src, type);
  const line = "- [ ] " + joinText({ text, priority: type === "todo" ? null : priority, due });
  putInSection(note.lines, type, section || defaultSection(note), [line]);
  return note.lines.join("\n");
}

/** Change a task's priority, due date or section. Subtasks and archived tasks keep their place. */
export function changeTask(src, type, index, expected, { priority, due, section }) {
  const note = load(src, type, expected), t = note?.tasks[index];
  if (!t || t.quoted) return null;
  if (due !== undefined) t.due = due || null;
  if (priority !== undefined && type === "project") t.priority = priority;
  const here = sectionName(note, t) ?? "";
  const same = here === section || (type === "todo" && sectionPriority(here) === sectionPriority(section ?? "") && sectionPriority(here));
  if (section && main(t) && !t.archived && !same) {
    const block = cut(note, t);
    putInSection(note.lines, type, section, block);
  } else write(note, t);
  return note.lines.join("\n");
}

/** Set a front matter value ("status", "target"); an empty one is kept as "key:". */
export function setProperty(src, key, value) {
  const fm = FRONTMATTER.exec(src);
  if (!fm) return null;
  const line = `${key}: ${value.replace(/\s+/g, " ").trim()}`.trimEnd();
  const re = new RegExp(`^${key}[ \\t]*:.*$`, "im");
  const head = re.test(fm[0]) ? fm[0].replace(re, () => line)
    : fm[0].replace(/\n(---|\.\.\.)([ \t]*\n)$/, (_, end, rest) => `\n${line}\n${end}${rest}`);
  return head + src.slice(fm[0].length);
}

// ------------------------------------------------------------------ built-in templates

/** The templates offered for a new note, filled in like any other (see templates.js). */
export const BUILT_IN = [
  { id: "todo", name: "To-do list", content: `---
recall: todo
---

# {{title}}

## High

## Normal

## Low

## Archive
` },
  { id: "project", name: "Project", content: `---
recall: project
status: Active
target:
---

# {{title}}

## Goal

*What does finished look like?*

## Phase 1: Planning

## Phase 2: Build

## Phase 3: Finish

## Decisions & notes

- {{date}}: Project started

## Links

## Archive
` },
];
