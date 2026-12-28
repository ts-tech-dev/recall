# Recall — a local knowledge base for your notes

Point Recall at a folder of notes (Markdown with images, PDF, Word, PowerPoint, Excel/CSV, HTML, text),
then ask questions and get the most relevant passages, with their sources and images.
It also lets you browse, preview and edit every note.

Everything is parsed, indexed and searched **on your machine**. Recall makes no calls to AI services
(no Anthropic, OpenAI or other language models). Search by meaning and re-ranking use small local models
that run on your CPU.

## Quick start

```bash
cd /srv/projects/recall
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m recall.fetch_models     # once: puts the search models in ./models (~300 MB)
.venv/bin/python -m recall --notes ~/notes # then open the address it prints (http://localhost:9999/?key=…)
```

**Access key.** Recall only answers browsers that have its key, so other people signed in to the same computer
(and other websites) can't reach your notes. It's made on first run and kept in the data folder. The Windows app
opens the browser with it, and the command line and Docker print the address with `?key=…`. Open that once: the
browser keeps the key in a cookie, and plain `http://localhost:9999` and bookmarks work from then on. Scripts can
send it in an `X-Recall-Key` header. `RECALL_KEY` sets your own key. To change it, delete `key` in the data folder.

If OpenCV fails to import with a `libGL.so.1` error (headless servers), run
`.venv/bin/pip uninstall -y opencv-python && .venv/bin/pip install opencv-python-headless`.

Options: `--port 9999` (or `RECALL_PORT`), `--host 127.0.0.1`. You can also set or change the notes folder later in **Settings**.
App data (settings, index, extracted images) lives in `~/.recall` (override with `RECALL_DATA_DIR`).
The settings file is written with `0600` permissions.

## Docker

```bash
cp .env.example .env   # set NOTES_DIR, and RECALL_BIND / RECALL_ALLOWED_HOSTS to reach it from other machines
docker compose up -d --build   # then open the address in `docker logs recall` (http://localhost:9999/?key=…)
```

Notes are mounted at `/notes` and edited as uid 1000. Settings and the index are kept in the `recall-data`
volume. The search models are built into the image, so the container needs no internet. Recall has no user accounts (everyone with the key has full access) and no HTTPS, so publish it only on an address you trust (localhost or a
Tailscale IP), not `0.0.0.0` on a shared network.

## Windows app

On a Windows 10/11 machine with Python 3.11+ installed, run from the project folder:

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build-windows.ps1
```

This creates `dist\Recall\Recall.exe` (copy the whole `dist\Recall` folder, or `dist\Recall-windows.zip`).
It starts Recall and opens it in your default browser (Edge, Chrome…) at http://localhost:9999, with its access
key. After that, a bookmark to http://localhost:9999 works. In a new browser, use *Open Recall* on the tray icon. The first time, Settings opens so you can pick the notes folder and the **port** Recall runs on. You can
change the port later in Settings (*App*). Recall then restarts at the new address and the page follows it.
Questions, the theme and other choices saved in the browser are kept per address. The **⏻** button in the top bar
(or *Shut down Recall* in Settings) closes the app. A tray icon (bottom-right, near the clock) has *Open Recall* and
*Quit*. Starting `Recall.exe` again while it is running just opens the browser. If the port is taken when Recall
starts, it uses the next free one, so two copies (an installed one and a portable one, say) can run side by side. Starting
a newer version while an older one is running on the same data shuts the older one down first. *Settings* shows which version is open. The `RECALL_PORT` environment variable overrides the setting. Data is stored
in `%LOCALAPPDATA%\Recall`, and logs go to `recall.log` there (cut back to its last 200 KB at start-up once it passes 1 MB).
When you switch to another notes folder, the old folder's index, caches and history are deleted. Set the notes folder in **Settings**, for example `C:\Users\you\Notes`.
To run the same launcher from source on any OS, use `python -m recall.desktop`.

**Offline.** Recall never connects to the internet. The smart search and re-ranking models are packed into the
app (in `models\` inside `dist\Recall`, about 300 MB), the Docker image and, after `python -m recall.fetch_models`, a
source checkout, and they are only ever read from there. Notes, searches and questions stay on the machine.
Settings only offers the models Recall came with. To use another one, add it with
`python -m recall.fetch_models <model name>` before building. `RECALL_MODEL_DIR` points at a different models folder.
To let Recall download models it doesn't have (the old behavior), set `RECALL_ALLOW_DOWNLOADS=1`. It then uses
the certificates Windows trusts and `HTTPS_PROXY`, so it works behind company proxies.

## Portable version

To carry Recall on a USB stick, or run it on a computer where you can't install anything, use the portable
version: `Recall-portable-windows.zip` (made by `build-windows.ps1` next to the other zip) or
`Recall-portable-linux.tar.gz` (made by `bash packaging/build-linux.sh`). Unpack it anywhere and start
`Recall.exe` (on Linux, `Recall/Recall`). It is the same app with a `portable.txt` file beside it, which makes Recall
keep its settings, access key, index, caches, history and log in the `data` folder next to it, and nothing on the
computer. The `Notes` folder next to it is used as the notes folder unless you pick another one in Settings. A notes
folder on the same drive as Recall is remembered relative to it, so it still works, index included, when the stick
gets another drive letter. Each computer's browser still keeps a cookie with the key, recent questions and the
theme. Delete `portable.txt` to make it a normal install. `RECALL_PORTABLE_DIR=<folder>` does the same from source.
The Linux build runs on distributions with the same or a newer glibc than the machine it was built on.
The data on the stick is as sensitive as the notes, so encrypt the stick (BitLocker To Go, for example).

## Features

- **Ask**: type a question and get the passages from your notes that answer it best, as *Key passages*
  (short excerpts) or *Full passages* (longer ones, more of them). Filter by file type (Markdown, PDF, Word…),
  by folder, by tag (choosing `#project` also finds notes tagged `#project/alpha`), by when files last changed
  (today, past week, month or year), or limit the question to one note with *Ask about this note*. Each `[n]` links to its source,
  and images from those passages are shown. Results can be copied, downloaded as `.md`, or saved as a note (*Save as note…*): the passages with a
  *Sources* list linking to the notes they came from. Its links and images are ordinary relative ones (images taken
  from PDFs and Office files are copied next to it), so the note works in any Markdown editor. Recent questions
  are saved in the browser. *Passages retrieved for Ask* in Settings sets how many are fetched.
- **File list**: folders have a folder icon and the number of files inside, and a line runs down the side of each
  folder's contents, so it's clear what is in what. While you scroll, the folders you're in stay pinned at the top of
  the list. The folders holding the open note are highlighted (even when collapsed), and opening a note from search,
  Ctrl+K or a link opens its folders and scrolls to it. Above the list: *Show the open note*, *Expand all* and
  *Collapse all*. Above each note, its folders are shown as a path. Click one to show that folder in the list.
- **Browse**: file tree with name filter, keyword search with highlighted snippets, and previews:
  rendered Markdown (relative images, Obsidian `![[embeds]]` and `[[wikilinks]]`), the browser's own PDF
  viewer (or a text view), converted Word/PowerPoint/Excel/CSV/HTML, and an outline for longer notes.
- **Markdown**: GitHub-flavored Markdown (tables, task lists, ~~strikethrough~~, autolinks, raw HTML such as
  `<details>` and `<kbd>`), plus footnotes (`[^1]`), math (`$…$`, `$$…$$`, ```` ```math ````), Mermaid diagrams
  (```` ```mermaid ````), Obsidian callouts and GitHub alerts (`> [!note] Title`, foldable with `[!tip]-`),
  `==highlights==`, `%%comments%%`, `#tags` (click to search), `:emoji:` shortcodes, definition lists
  (`Term` then `: definition`), image sizes (`![alt|300](pic.png)`, `![[pic.png|300]]`) and heading ids
  (`## Title {#id}`). As in Obsidian, a single Enter starts a new line, and a list item indented further than the
  one above is nested under it, however far it's indented.
- **Export PDF**: the *Export PDF* button on a note (Markdown, or a converted Word/PowerPoint/Excel/HTML file) lays
  it out for paper, always in light colors, with its images, tables, math, code and diagrams, page numbers, and
  folded callouts opened. Your browser's print dialog then opens: choose *Save as PDF* as the printer. Turn off the
  browser's *Headers and footers* option for a cleaner page. Web links stay clickable in the PDF.
  To put several notes in one PDF, use the **▾** next to *Export PDF*, or the **PDF** button that appears when you point
  at a folder in the file list. Pick the folder (or the whole notes folder), untick the notes you want to leave out,
  and give it a title. The PDF starts with a title page and a clickable table of contents, each note starts on a new
  page, and links between the exported notes jump to each other.
- **Go to note (Ctrl+K)**: press Ctrl+K (⌘K on a Mac), or *Go to note…* in the top bar, and type part of a file's
  name or folder. Several words narrow it down, and letters in order also match (`prjpln` finds *project-plan*).
  ↑/↓ and Enter open it. With nothing typed, it lists the notes you opened recently.
- **Templates**: Markdown notes in a `templates` folder at the top of your notes folder are offered when you create
  a note (*+ Note*, or **+** on a folder). The new note gets the template's text, with `{{title}}` (the note's name),
  `{{date}}` (2026-10-21) and `{{time}}` (14:05) filled in. Dates can be formatted as in Obsidian, for example
  `{{date:dddd D MMMM YYYY}}` gives *Wednesday 21 October 2026* (`YYYY YY MMMM MMM MM M DD D dddd ddd HH H mm ss`;
  text in `[brackets]` is kept as it is).
- **To-do lists and projects**: two templates that come with Recall, in the *Template* list of *+ Note*.
  - *To-do list* has the sections High, Normal and Low. Add tasks in the box above the note, with a priority and an
    optional due date (overdue and due today stand out). The **⋯** next to a task changes its priority or due date.
  - Ticking a task moves it, with the notes and subtasks under it, to the top of the note's folded *Archive*, with the
    date. Unticking it there puts it back in its section. A ticked subtask stays under its task. Archived tasks still
    turn up in search and Ask. A task ticked by typing `[x]` stays where it is until you press *Archive … completed*.
  - *Project* groups tasks by phase (any `##` heading you add), with a status, a target date and progress for the project
    and each phase. There, the priority is a mark on the task.
  - It all stays plain Markdown: `- [ ] Send the report (high, due 2027-01-05)`, and in the archive
    `- [x] Order a battery (done 2026-12-28, from High)`. If you rename a phase, change its name in the archived tasks
    too: otherwise they only count in the project's total, and unticking one adds the old phase back.
  - Only notes with `recall: todo` or `recall: project` in their front matter (the lines between `---` at the top) work
    this way. Add that to an existing note, or to a template of your own, to turn it on; remove it to turn it off.
- **Link check**: *Check links…* in the Graph view lists the links in your Markdown notes that lead nowhere (a
  `[[note]]` or image that doesn't exist, a relative link to a moved file), with their line. Click one to open the
  editor right on it. It also lists the notes nothing links to. Code and the `templates` folder are left out.
- **Themes**: pick *Auto* (follows your system), *Light*, *Grey* or *Dark* from the menu in the top bar. The choice is
  remembered by the browser.
- **Checkboxes**: tick a task (`- [ ] item`, or `[ ] item` on its own line) in a note's preview and it is saved to
  the file straight away (with version history, and only if the file hasn't changed on disk since it was shown).
  In the editor's preview, ticking a box changes the text, which you then save. Only in to-do lists and projects
  (above) does ticking a task also move it.
- **Smart search (by meaning)**: a local embedding model (`BAAI/bge-base-en-v1.5`, about 210 MB, comes
  with Recall, CPU only) finds passages that mean the same thing even without shared words. For example, "power outage
  protection" finds a note about a UPS battery. Results are merged with keyword ranking, then a local re-ranking
  model (`ms-marco-MiniLM-L-6-v2`, about 80 MB) reads the question with each top passage and puts the best
  answers first (about half a second per search; it can be turned off in Settings). The sidebar search has
  *Smart*, *Exact* and *Meaning* modes. *Exact* skips re-ranking. Ask uses the same search.
- **PDF structure**: PDFs are split into their own sections (from the bookmarks, or from headings set in a larger
  font), so section titles help search and results say "4.2 Installing the agent" instead of "Page 37". Each
  result still opens the PDF at its page. Running headers and footers are dropped, and ruled tables become tables.
- **Text in images**: OCR (local RapidOCR) reads screenshots, diagrams and scanned PDF pages. That text becomes
  searchable as part of the passage the image belongs to. Images that sit loose in the folder become searchable
  on their own.
- **Live folder watching**: adding, editing, renaming or deleting files outside the app triggers an incremental
  re-index within about 2 seconds. The open note and the file tree refresh on their own.
- **Graph**: every note is a node. Solid lines are links (`[[wikilinks]]`, relative Markdown links) and dashed
  lines are similar-topic connections from the embeddings. You can highlight, focus on the current note,
  hide unconnected notes and click to open. Under each note, short lines show *Linked from*, *Links to* and *Similar notes*. The note uses the full width;
  the *Outline* button shows its headings beside it (remembered by the browser).
- **Editing**: edit Markdown and text notes with a live preview. Paste, drop or pick images and they are saved in an
  `images` folder next to the note (created if it doesn't exist yet), named after the note (`dicom_1.png`,
  `dicom_2.png`…) and linked as `images/dicom_1.png` at no more than 600px wide; drag an image's bottom-right corner
  in the preview to resize it. In a list, Enter starts the next item (Enter on an empty one ends the list) and
  Tab / Shift+Tab indent and outdent. *Table…* inserts a table of the size you pick; in a table, Tab and Enter
  move between cells and keep the columns lined up. Cells copied from a spreadsheet paste as a table. Ctrl+S saves. If the file changed on disk since you opened it, you're
  asked before anything is overwritten. Versions saved in the last 4 hours are kept, up to 30 per note (*History…*); older ones are deleted. *+ Note*
  creates a new note: pick the folder from a list, or make a new one. The **+** next to a folder in the file
  list creates the note in that folder.
- **Moving files**: drag a file onto a folder in the file list, or onto empty space for the top level, or use
  *Move…* on the open note. Images the note shows from its `images` folder, or from right next to it, move with
  it into the `images` folder next to its new place (an image another note also uses is copied instead, and a
  folder left empty is removed). Other relative links inside the note are updated, and so are relative links to it from other
  notes. `[[Wiki links]]` and `![[embeds]]` find files by name, so they keep working.
- **Renaming files**: *Rename…* on the open note gives it a new name in the same folder (the extension stays).
  Relative links to it and `[[wiki links]]` / `![[embeds]]` that find it by name are updated in every note, keeping
  any `#heading` or `|alias`. If the note's title heading is still its old file name (as new notes start), it is renamed too.
  Images pasted into the note (`old-name_1.png`… in its `images` folder) get the new name as well, keeping their
  numbers where they're free, and links to them are updated in every note. Images you named yourself keep their names.
- **Incremental indexing**: only new or changed files are re-read, OCR'd and embedded, and when a note changes
  only the passages that changed are embedded again. Unreadable files are listed in the status bar.
- **Fast with big files**: text is indexed first, so new notes are searchable within seconds; the text in images is
  read (OCR) afterwards and added when ready. Long PDFs are read by several processes at once
  (`RECALL_PDF_WORKERS` sets how many). The extracted text of PDFs and Office files is kept, so opening them in Browse
  is instant, and a PDF opens straight in the browser's viewer (its text is only loaded for *Text view*).

## How it works

```
file ─► extractors/ ─► Markdown (+ images saved to cache) ─► chunker.py ─► heading-scoped chunks
                                                                            │ (each remembers its images)
question ─► index/ (SQLite FTS5 + local embeddings, filters) ─► top chunks ─► answer.py ─► passages + images
```

Every format is normalized to Markdown, so one chunker and one previewer cover every type.
Each chunk carries the images that appear in it, so a passage is shown with its images. The browser
removes any image in an Ask result that isn't served by Recall.

## Project layout

Each piece lives in its own file, so it can be changed without touching the rest.

| Path | What it does |
| --- | --- |
| `recall/__main__.py` | Command line: `python -m recall` |
| `recall/desktop.py` | Windows app launcher: server + browser + tray icon, port changes and shut down |
| `recall/app.py` | Builds the FastAPI app: request guard, routers, static files |
| `recall/state.py` | Settings, the open index and the folder watcher, shared by the routes |
| `recall/api/` | HTTP API, one router per area: `status`, `files`, `search`, `edit`, `ask`, `control` (app port, shut down), `about` (security document) |
| `recall/docs/SECURITY.md` | Security and data-handling document (downloadable in Settings) |
| `recall/extractors/` | One module per file format (`markdown`, `pdf`, `docx`, `pptx`, `sheets`, `html`); register new ones in `__init__.py` |
| `recall/index/` | The index: `core` (database, files), `build` (indexing), `search`, `graph`, `query` (filters), `schema` |
| `recall/chunker.py` | Splits Markdown into heading-scoped chunks |
| `recall/editing.py` | Saving, versions, new notes, moving files, uploads |
| `recall/answer.py` | Ask: retrieves and formats the best passages for a question |
| `recall/embeddings.py`, `recall/rerank.py` | Local models for search by meaning and re-ranking |
| `recall/images.py`, `recall/watcher.py` | OCR, folder watching |
| `recall/static/index.html` | The page layout |
| `recall/static/js/` | Browser code as ES modules, one per area (`main.js` lists them); no build step |
| `recall/static/js/md/` | Markdown syntax extensions (`extensions.js`) and rendering touches (`enhance.js`) |
| `recall/static/css/` | Styles, one file per area |
| `recall/static/vendor/` | Third-party browser libraries (see the README there) |

## Security notes

The full security and data-handling document for IT reviews is [`recall/docs/SECURITY.md`](recall/docs/SECURITY.md).
It covers every place data is stored, network behavior, Windows integration, the API and known limits. It can be
downloaded from **Settings → Security & data**, with this installation's version and folders filled in. In short:

- The server binds to `127.0.0.1` and has no user accounts, but answers only requests that carry its access key
  (a cookie the app sets in the browser), so other users of the same computer get nothing. Requests with a foreign
  `Host` header are refused (DNS-rebinding protection). Write requests need an `X-Recall`
  header, so other websites can't drive the API, and other sites can't frame or embed Recall's pages and files.
- Files are served only from inside the notes folder (path traversal is blocked, hidden files aren't served), with a
  sandboxing CSP.
- Note content is sanitized with DOMPurify before rendering. The page's Content-Security-Policy allows scripts only
  from Recall's own files and stops notes from loading images from the internet (a setting allows them).
- The server makes no network connections: no AI services, telemetry or update checks, and the models ship with it.

## Tests

```bash
.venv/bin/python -m pytest -q
```

The fixtures generate a sample notes folder covering every file type, with images. Coverage:

| File | What it tests |
|---|---|
| `test_extractors.py` | Each file type, Obsidian syntax, traversal safety, PDF sections, tables and running headers |
| `test_chunker.py` | Sections, code fences, images per chunk, splitting long text and tables |
| `test_index.py` | Incremental and full builds, search for each type, every filter and combinations, FTS-injection safety |
| `test_answer.py` | Retrieval, passage formatting, images, filters, result limits |
| `test_config.py` | File permissions, validation, old AI settings dropped |
| `test_api.py` | Every endpoint, previews for each type, SSE streaming, security guards |
| `test_semantic.py` | Real embedding model: meaning-only matches, hybrid fusion, filters, no re-embedding, model change, failure fallback |
| `test_rerank.py` | Re-ranking order, *Exact* mode untouched, fallback when the model fails, Settings switch |
| `test_images.py` | OCR (images, scanned PDFs, cache), loose versus embedded images, text folded into passages |
| `test_watcher.py` | Create, modify and delete picked up live; bursts debounced; hidden files ignored |
| `test_graph.py` | Links and backlinks, updates after edits, dangling links, graph nodes and edges, similarity edges |
| `test_access.py` | Access key: made once and private, required everywhere but `/static` and `/healthz`, cookie flow; the page's CSP |
| `test_desktop.py` | App port setting, moving to another port, shutting down, the API for both |
| `test_portable.py` | Portable mode: data next to the app, notes folder saved relative and found after a drive-letter change, index kept, drives without permissions |
| `test_tasklist.py` | To-do lists and projects: `tests/js/tasklist.test.js`, run with Node.js (skipped if it isn't installed) |
| `test_editing.py` | Save, conflict and force, versions, unsafe paths, new notes, moves and link updates, folders, image uploads, timestamp precision, API flow |

See `PLAN.md` for the design and roadmap.
