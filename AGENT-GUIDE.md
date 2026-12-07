# goldset: guide for agents

You are in another project and need human labels. This file is all you need to read to add a labelling task to goldset. The details behind it are in `docs/design.md` (the contract) and `docs/requirements.md` (R1–R22).

## 1. What goldset is

goldset is one always-on server that holds every labelling task and every label, plus an installed web app (PWA) on Anton's iPad, phone and desktop. The home screen lists the tasks with progress. A task is a folder that your project builds and publishes with `goldset push`. Each push replaces the task's files and never touches its labels. Labels are an append-only log on the server. The latest decision per item wins, and every earlier one is kept. Anton can go back and change any label, and switching devices continues where he left off.

## 2. What every task page must do, without being told

- **Touch first, iPad layout** (R9): large tap targets (the theme's buttons are ≥ 44 px), no hover-only controls, and it works in portrait and landscape at about 820–1366 px wide, and on a phone.
- **Keyboard on desktop**: digits pick choices, ←/→ or J/K move, Space plays media, Esc leaves a field. Show `<kbd>` hints; the theme hides them on touch devices.
- **Calm and good-looking**: use `/lib/theme.css` and its variables. No new colour schemes. Dark mode must work.
- **Media at the right size**: icons small in a dense grid (`--cell: 56px`), photos large (`--cell: 240px` or one per row), and a zoom for anything detailed. Prefetch the next items' media.
- **Save on every change** with `t.save()`. Never use a "submit" button that can lose work. Debounce only when a value changes rapidly (dragging, typing), for about 0.5–1 s.
- **Offline**: the SDK queues saves and shows their state in the header. Don't build your own saving.
- **Revisable**: show the current label when an item is revisited, and let it be changed or withdrawn (`t.clear(id)`).
- **Header**: call `t.header()`. It gives the back arrow to the task list, progress, save state and the ⋯ menu.

## 3. The task folder

```
labelling/<id>/                    (in your project, usually git-ignored; or under the experiment's out/)
  task.json      {"id", "title", "description", "source_repo", "target", "state", "order", "progress_by", "created"}
  items.jsonl    one JSON object per line: {"id": "...", ...whatever your page needs}
  ui/index.html  your page (+ ui/*.js, ui/*.css)
  data/...       images, audio, video, json; refer to them from items as "data/…" paths
  plugin.py      optional server-side helper, stdlib only
```

- `id`: lowercase letters, digits and dashes. It is the folder name on the server and the URL `/t/<id>/`.
- **Item ids are strings, unique, and stable across pushes.** Labels key on them, so never renumber. To add items, append them; to drop items, their old labels stay in the log but stop counting.
- `target`: how many labels are "enough" (default: all items). `state`: `active`, `paused`, `done` or `archived`.
- `order`: `"file"` (as listed) or `"hashed"` (a stable pseudo-random order, so any labelled prefix is a uniform sample; optional `"salt"`, and `"split_salt"` to alternate test and dev halves).
- `progress_by`: an item field (e.g. `"dataset"`) whose values get their own progress, with optional `"targets": {value: n}`.
- **Data files are cached forever under their name.** To change a file's content, give it a new name (e.g. `take-2.webp`). `push` copies what symlinks point at, so `data/` may be symlinks into your project.
- `plugin.py`: `def handle(fn, params, ctx) -> dict`, called by `t.call(fn, params)` as `POST /api/t/<id>/x/<fn>`. `ctx.task_dir`, `ctx.items` (`{id: item}`), `ctx.meta`, `ctx.latest()` (`{id: event}`). Raise `ValueError` for a bad request. It is re-imported when it changes.

## 4. Where the build script lives

Write it in **your** project (for example `experiments/<x>/goldset_task.py`). It writes the task folder from your data. Re-run it and push again whenever the items change. Keep the output git-ignored if it is large or private. Start from a template:

```sh
<goldset>/bin/goldset new my-task --template choice     # → ./labelling/my-task/
```

Templates in `<goldset>/templates/`: `choice` (a text item, three options, a note). Copy the closest one and change `OPTIONS` and `show()`.

## 5. The SDK cheat sheet (`/lib/goldset.js`)

```html
<link rel="stylesheet" href="/lib/theme.css">
<script type="module">
import * as goldset from "/lib/goldset.js";
const t = await goldset.open();          // items, current labels, queued saves, start position
t.header();                              // or t.header({menu: [{label: "Filter…", run: fn}]})
t.onItem((id, item, label) => render(item, label));   // fires now and on every move
t.navKeys({"1": () => pick("a"), " ": play});         // ←/→ J/K N(ext unlabelled) + yours
</script>
```

| Call | Does |
|---|---|
| `t.items[id]`, `t.order`, `t.current` | the items, ids in labelling order, the item on screen |
| `t.label(id)` / `t.value(id)` / `t.status(id)` | the current event / its value if done / its status |
| `t.save(id, value)` | record an answer (status `done`); `value` is any JSON you choose |
| `t.skip(id)`, `t.flag(id, value)`, `t.clear(id)` | seen without answer / come back to it / withdraw |
| `t.go(id)`, `t.next()`, `t.prev()`, `t.nextOpen()` | move; `#item=<id>` deep links work |
| `t.nextUnlabelled(from)`, `t.progress()`, `t.upcoming(n)` | navigation and progress helpers |
| `t.url("data/x.webp")` | the URL of a task file |
| `t.call(fn, params)` | the plugin |
| `t.onChange((id, label) => …)` | after every save |
| `goldset.el(tag, attrs, ...kids)` | DOM helper (`onclick`, `class`, `dataset`, `style` objects) |
| `goldset.keys(map)`, `goldset.toast(msg)`, `goldset.prefetch(urls)` | keyboard, message, warm cache |
| `goldset.shuffle(seed, list)` | stable shuffle (blinding) |

Theme classes: `.card`, `.row`, `.spacer`, `.seg` (single choice; set `aria-pressed`), `.scale` (1–5), `.chips` (tags), `.grid` (with `--cell`), `button.primary`, `.muted`, `.st-done/.st-skip/.st-flag`.

The time spent on an item (`ms`) is recorded automatically. Log anything else you need for analysis inside `value`, for example what was shown and in which order.

## 6. Commands

```sh
G=<path to goldset>/bin/goldset
$G push labelling/my-task          # checks ids and data references, then publishes; prints the URL
$G status                          # labelled / target / state for every task
$G pull my-task --to labels/       # my-task.jsonl (full log), .status.json, .latest.json ({item: event})
$G state my-task done              # or active / paused / archived
$G serve                           # a local server on ./var for trying a page (GOLDSET_TARGET=local)
```

After pushing, **give Anton the URL** that `push` prints. To integrate the labels, `pull` them and read `<id>.latest.json`. Only events with `status: "done"` are answers. Whether your project commits the pulled labels follows Anton's global rules: results are committed when they contain no private data and are of a manageable size.

## 7. Blinding and anti-anchoring

- When comparing systems, models or takes, **hide their names**. Show A/B/C letters in an order from `goldset.shuffle(itemId, candidates)`, so it is stable per item and differs between items. Record the mapping inside `value` (e.g. `{best: "model-x/3", shown: ["model-y/1", …]}`).
- Don't show model scores, earlier answers by others, or "the reference" before the human has answered. Reveal them only after the first answer, if at all.
- Prefer `order: "hashed"` when only part of the set will be labelled, so the labelled part is a fair sample.

## 8. Improving the core is welcome

If your task needs something generic (a widget, an SDK helper, a theme class, a server feature), add it to goldset: widgets go in `web/lib/` (e.g. `images.js`, `audio.js`, `rank.js`), loaded only by the pages that use them. Rules:

- **Never break existing tasks.** Add things rather than change their meaning. Run `python3 -m unittest` in the goldset repo.
- Add a line to `CHANGELOG.md` describing the change from the user's side.
- Tick or add the step in `docs/roadmap.md` if a session plan covers it, and mention the change to Anton. `goldset deploy` ships it.

## 9. Don'ts

- No secrets, private data, task data, labels, addresses or usernames in goldset's git. The repo is public. Task folders live in your project and on the server only.
- Don't touch other apps on the server: no other ports, containers, proxies or Tailscale Serve settings. Never run `tailscale serve reset`.
- Don't write to `labels/` on the server by hand, except to append converted events (one JSON object per line, with `item`, `status`, `value` and `cts`).
- Don't rename item ids once labels exist.

## Auth

The private network (the tailnet) is the gate, so there is no login. An optional token can be turned on with `GOLDSET_TOKEN` in the deploy profile. Then each device must open `<url>?token=…` once. On iPhone and iPad, open it **inside the installed home-screen app**: it has its own cookie jar, separate from Safari's.
