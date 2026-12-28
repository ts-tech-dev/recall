// To-do lists and projects on the page: due dates and priorities as badges, the folded archive, the bar above the
// note (add a task; a project's status, target and progress) and each task's menu. What happens to the text is in
// tasklist.js; `edit(change)` (viewer.js) applies such a change to the file.

import { $, $$, esc, toast } from "./util.js";
import { renderMarkdown } from "./markdown.js";
import { taskBoxes } from "./tasks.js";
import { formatDate } from "./templates.js";
import { PRIORITIES, addTask, archiveFinished, changeTask, finished, parseNote, progress, sectionNames, sectionPriority,
  setProperty, tickTask, withoutDetails } from "./tasklist.js";

const STATUSES = ["Planning", "Active", "On hold", "Done"];
const ISO = /^\d{4}-\d\d-\d\d$/;
const openArchives = new Set();  // paths of the notes whose archive is unfolded

const today = () => formatDate(new Date(), "YYYY-MM-DD");
const capital = s => s[0].toUpperCase() + s.slice(1);

/** "Jan 5", with the year if it isn't this one. */
function shortDate(iso) {
  const d = new Date(iso + "T00:00");
  if (isNaN(d)) return iso;
  const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...year });
}

function badge(cls, text, title = "") {
  const b = document.createElement("span");
  b.className = "task-badge " + cls;
  b.textContent = text;
  if (title) b.title = title;
  return b;
}

function badges(t) {
  const out = [];
  if (t.priority && t.priority !== "normal") out.push(badge("prio-" + t.priority, capital(t.priority)));
  if (t.done) out.push(badge("done", `done ${t.done}${t.from ? " · " + t.from : ""}`, t.due ? `Was due ${t.due}` : ""));
  else if (t.due && t.checked) out.push(badge("due", `due ${shortDate(t.due)}`));
  else if (t.due) {
    const now = today();
    out.push(t.due < now ? badge("due overdue", `overdue · ${shortDate(t.due)}`, t.due)
      : t.due === now ? badge("due today", "due today", t.due) : badge("due", `due ${shortDate(t.due)}`, t.due));
  }
  return out;
}

/**
 * Render a to-do list or project (`md`: its text without front matter) into `el`.
 * `onTask` as in renderMarkdown; `onMenu(button, note, index)` adds a menu button to open tasks; `path` remembers
 * whether its archive is unfolded; `light` is for the PDF export. Resolves once diagrams are drawn.
 */
export function renderTaskNote(el, md, type, { onTask = null, onMenu = null, path = "", light = false } = {}) {
  const note = parseNote(md, type);
  const drawn = renderMarkdown(el, withoutDetails(note), { onTask, light });
  const boxes = taskBoxes(el);
  if (boxes.length === note.tasks.length) boxes.forEach((box, i) => showTask(box, note, i, { onTask, onMenu }));
  showSections(el, note, { path, light });
  return drawn;
}

function showTask(box, note, i, { onTask, onMenu }) {
  const t = note.tasks[i];
  if (t.quoted) return;
  // After the task's own first line: before its notes and subtasks.
  let end = box.nextSibling;
  while (end && !/^(BR|UL|OL|P|DIV|PRE|BLOCKQUOTE|TABLE|DETAILS)$/.test(end.nodeName)) end = end.nextSibling;
  const add = node => box.parentElement.insertBefore(node, end);
  for (const b of badges(t)) add(b);
  if (onMenu && !t.archived) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "task-menu"; b.textContent = "⋯";
    b.title = "Priority and due date"; b.setAttribute("aria-label", `Change “${t.text}”`);
    b.onclick = () => onMenu(b, note, i);
    add(b);
  }
  if (onTask && t.parent < 0) {
    box.title = !t.archived ? "Tick to finish it and move it to the archive"
      : `Untick to put it back${t.from ? " in " + t.from : ""}`;
  }
}

/** Colors for priorities, "5 of 6" on a project's phases, and the archive folded with its number of tasks. */
function showSections(el, note, { path, light }) {
  const shown = $$("h1,h2,h3,h4,h5,h6", el).filter(h => !h.closest("li, blockquote, .callout, .footnotes"));
  const inOrder = shown.length === note.headings.length;
  const find = h => inOrder ? shown[note.headings.indexOf(h)] : shown.find(e => e.textContent.trim() === h.text);
  const counts = progress(note).sections;
  for (const h of note.headings) {
    const e = find(h);
    if (!e || h.archived || h.level === 1) continue;
    const prio = note.type === "todo" && sectionPriority(h.text), c = counts.get(h.text);
    if (prio) e.classList.add("task-section", "prio-" + prio);
    else if (note.type === "project" && c) { e.classList.add("task-phase"); e.dataset.progress = `${c.done} of ${c.total}`; }
  }
  const head = note.archive && find(note.archive);
  if (head?.parentElement !== el) return;
  const box = document.createElement("details"), summary = document.createElement("summary");
  box.className = "task-archive";
  box.open = light || openArchives.has(path);
  box.ontoggle = () => { if (box.isConnected) box.open ? openArchives.add(path) : openArchives.delete(path); };
  head.before(box);
  for (let n = head.nextSibling; n && !(/^H[1-6]$/.test(n.nodeName) && +n.nodeName[1] <= note.archive.level);) {
    const next = n.nextSibling;
    box.append(n);
    n = next;
  }
  head.dataset.count = note.tasks.filter(t => t.archived && t.parent < 0 && !t.quoted).length;
  summary.append(head);
  box.prepend(summary);
}

/** A checkbox was clicked. */
export async function tick(edit, type, index, checked, count) {
  let was = "";
  const ok = await edit(src => {
    const t = parseNote(src, type).tasks[index];
    was = t && t.parent < 0 && !t.quoted ? checked && !t.archived ? "Moved to the archive"
      : !checked && t.archived ? `Put back${t.from ? " in " + t.from : ""}` : "" : "";
    return tickTask(src, type, index, checked, count, today());
  });
  if (ok && was) toast(was);
  return ok;
}

// ------------------------------------------------------------------ the bar above the note

const option = (value, label = value) => `<option value="${esc(value)}">${esc(label)}</option>`;

export function hideTaskBar(keep = null) {
  const bar = $("#task-bar");
  if (keep === null || bar.dataset.path !== keep) { bar.hidden = true; bar.innerHTML = ""; bar.dataset.path = ""; }
}

/** Show the bar for the note `d`. For the note already shown it is updated in place, so nothing typed in it is lost. */
export function showTaskBar(d, edit) {
  const bar = $("#task-bar"), type = d.task_note, project = type === "project";
  if (bar.dataset.path !== d.path || bar.dataset.type !== type) {
    bar.dataset.path = d.path; bar.dataset.type = type;
    bar.innerHTML = (project ? `<div class="task-project">
        <label>Status <select name="status"></select></label>
        <label>Target <input name="target" type="date"></label>
        <div class="task-progress" role="progressbar" aria-label="Progress" aria-valuemin="0"><div></div></div>
        <span class="muted small" id="task-count"></span>
      </div>` : "") + `<form class="task-add">
        <input name="text" autocomplete="off" placeholder="Add a task…" aria-label="New task">
        ${project ? `<select name="section" aria-label="Phase"></select>` : ""}
        <select name="priority" aria-label="Priority">${PRIORITIES.map(p => option(p, capital(p))).join("")}</select>
        <input name="due" type="date" aria-label="Due date" title="Due date (optional)">
        <button class="btn primary small">Add</button>
      </form>
      <button class="btn small" id="task-archive-finished" hidden></button>`;
    $("[name=priority]", bar).value = "normal";
  }
  bar.hidden = false;
  const note = parseNote(d.markdown, type);
  if (project) showProject(bar, d, note, edit);

  const form = $("form", bar), f = form.elements;
  form.onsubmit = async e => {
    e.preventDefault();
    const text = f.text.value.trim();
    if (!text) { f.text.focus(); return; }
    if (!form.reportValidity()) return;
    const task = { text, due: f.due.value || null, priority: f.priority.value,
      section: project ? f.section.value : capital(f.priority.value) };
    f.text.value = "";  // free for the next one while this one is saved
    if (await edit(src => addTask(src, type, task), { shown: false })) f.due.value = "";
    else if (!f.text.value) f.text.value = text;
  };

  const n = finished(note), btn = $("#task-archive-finished", bar);
  btn.hidden = !n;
  btn.textContent = `Archive ${n} completed`;
  btn.title = "Move the tasks ticked in the text to the archive";
  btn.onclick = () => edit(src => archiveFinished(src, type, today()), { shown: false });
}

function showProject(bar, d, note, edit) {
  const sections = $("[name=section]", bar), names = sectionNames(note), was = sections.value;
  sections.innerHTML = (names.length ? names : ["Tasks"]).map(n => option(n)).join("");
  // The phase picked last; at first, the first one with something left to do.
  const counts = progress(note).sections, left = names.find(n => { const c = counts.get(n); return c && c.done < c.total; });
  sections.value = names.includes(was) ? was : left ?? names[0] ?? "Tasks";

  const status = $("[name=status]", bar), target = $("[name=target]", bar);
  const now = STATUSES.find(s => s.toLowerCase() === d.props.status?.toLowerCase()) ?? d.props.status ?? "";
  if (document.activeElement !== status || status.value !== now) {
    status.innerHTML = [...(STATUSES.includes(now) ? [] : [now]), ...STATUSES].map(s => option(s, s || "Not set")).join("");
    status.value = now;
  }
  status.onchange = () => edit(src => setProperty(src, "status", status.value), { shown: false });

  let saved = d.props.target ?? "";
  if (document.activeElement !== target) {
    target.type = !saved || ISO.test(saved) ? "date" : "text";  // "target: spring" is kept as it is
    target.value = saved;
  }
  // Typing a date passes through other valid dates, so it's saved when done: on Enter or on leaving the field.
  const save = () => {
    if (target.value === saved || !target.validity.valid) return;
    saved = target.value;
    edit(src => setProperty(src, "target", target.value), { shown: false });
  };
  target.onblur = save;
  target.onkeydown = e => { if (e.key === "Enter") save(); };

  const p = progress(note), pct = p.total ? Math.round(100 * p.done / p.total) : 0, meter = $(".task-progress", bar);
  meter.setAttribute("aria-valuenow", p.done); meter.setAttribute("aria-valuemax", p.total);
  meter.firstElementChild.style.width = pct + "%";
  $("#task-count", bar).textContent = p.total ? `${p.done} of ${p.total} done` : "No tasks yet";
}

/** One line about a project, for the PDF export. */
export function projectSummary(d) {
  const p = progress(parseNote(d.markdown, "project"));
  return [d.props.status && `Status: ${d.props.status}`,
    d.props.target && `Target: ${ISO.test(d.props.target) ? shortDate(d.props.target) : d.props.target}`,
    p.total && `${p.done} of ${p.total} tasks done`].filter(Boolean).join(" · ");
}

// ------------------------------------------------------------------ a task's menu

/** Priority, due date and (project) phase of task `index`, in a small menu under its button. */
export function taskMenu(button, note, index, edit) {
  $("#task-popup")?.remove();
  const t = note.tasks[index], project = note.type === "project", sub = t.parent >= 0;
  const section = note.headings[t.section]?.text ?? "";
  const prio = project ? t.priority || "normal" : sectionPriority(section);
  const names = project && !sub ? sectionNames(note) : [];
  const pop = document.createElement("div");
  pop.id = "task-popup"; pop.className = "task-popup"; pop.setAttribute("popover", "auto");
  pop.innerHTML = (project || !sub ? `<div class="task-prios" role="group" aria-label="Priority">${PRIORITIES.map(p =>
      `<button type="button" class="btn small prio-${p}" data-prio="${p}" aria-pressed="${p === prio}">${capital(p)}</button>`).join("")}</div>` : "") +
    (names.length > 1 ? `<label>Phase <select name="section">${names.map(n => option(n)).join("")}</select></label>` : "") +
    `<form><label>Due <input type="date" name="due" value="${esc(t.due || "")}"></label>
      <button class="btn small">Set</button>${t.due ? ` <button type="button" class="btn ghost small" id="task-due-clear">Clear</button>` : ""}</form>`;
  document.body.append(pop);
  pop.addEventListener("toggle", e => { if (e.newState === "closed") pop.remove(); });

  const change = async what => {
    pop.hidePopover();
    await edit(src => changeTask(src, note.type, index, note.tasks.length, what));
  };
  for (const b of $$("[data-prio]", pop)) {
    b.onclick = () => b.dataset.prio === prio ? pop.hidePopover()
      : change(project ? { priority: b.dataset.prio } : { section: capital(b.dataset.prio) });
  }
  const sel = $("select", pop);
  if (sel) { sel.value = section; sel.onchange = () => change({ section: sel.value }); }
  $("form", pop).onsubmit = e => { e.preventDefault(); change({ due: $("[name=due]", pop).value }); };
  const clear = $("#task-due-clear", pop);
  if (clear) clear.onclick = () => change({ due: "" });

  pop.showPopover();
  const at = button.getBoundingClientRect(), size = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(at.left, innerWidth - size.width - 8)) + "px";
  pop.style.top = (at.bottom + size.height + 8 > innerHeight ? Math.max(8, at.top - size.height - 4) : at.bottom + 4) + "px";
  (pop.querySelector("[aria-pressed=true]") || pop.querySelector("input")).focus();
}
