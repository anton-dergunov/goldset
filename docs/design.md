# Goldset: design

This doc is the plan the code follows. It cites requirements from `requirements.md` (R1–R22). Where a part is taken from an earlier labeller, the source is named in the reuse map at the end.

## Shape

```
laptop (source project)                      server (always on)                       devices
───────────────────────                      ──────────────────                       ───────
build task folder ── goldset push ──rsync──▶ $ROOT/tasks/<id>/   ┐                    iPad / phone / desktop
                                             $ROOT/labels/<id>.* ├─ goldset server ◀─HTTPS── PWA
labels for analysis ◀── goldset pull ─rsync─ (append-only logs)  ┘   (Docker)      (tailnet hostname)
```

There are three pieces, all small:

1. **Server**: `server/app.py`, one file, Python stdlib only. It serves the shell PWA, the shared web library, each task's own UI and data, and a tiny JSON API over the label logs.
2. **Web**: `web/`, plain HTML/CSS/JS with no build step. It holds the shell PWA (the task list) and `web/lib/`, the shared SDK, theme and widgets that each task's page uses.
3. **CLI**: `bin/goldset`, Python stdlib only, run on the laptop. It does `new`, `push`, `pull`, `status`, `state`, `serve`, `deploy` and `logs`.

Anything that belongs to one task lives in that task's folder, not in the core (R11).

## Server layout

```
$ROOT/
  tasks/<id>/            replaced by every push; never holds labels
    task.json
    items.jsonl
    ui/index.html (+ ui/*.js, ui/*.css)
    data/...             images, audio, video, json
    plugin.py            optional, stdlib only
  labels/<id>.jsonl      append-only event log; the source of truth; never written by push
  labels/<id>.status.json  {labelled, target, total, updated}; rewritten after each event
```

On the server `$ROOT` is a host directory mounted into the container (`tasks` read-only, `labels` read-write). Locally it is `./var/` (`goldset serve`).

The server rescans `tasks/` when `/api/tasks` is requested and reloads a task whose `task.json` or `items.jsonl` mtime changed. So a push needs no restart.

## Task contract

### `task.json`

```json
{
  "id": "acervo-character-pictures",
  "title": "Character pictures",
  "description": "Pick the best of six pictures per character, or ask for a redraw.",
  "source_repo": "acervo-llm-dictionary",
  "target": 745,
  "state": "active",
  "order": "file",
  "progress_by": null,
  "created": "2026-12-08"
}
```

| Field | Meaning |
|---|---|
| `id` | lowercase-dash. It is the folder name and the URL `/t/<id>/` |
| `target` | optional; defaults to the number of items. "Enough" labels may be fewer (R5) |
| `state` | `active`, `paused`, `done` or `archived`. `goldset state <id> done` overrides it on the server without a push, by writing `labels/<id>.state` |
| `order` | `file` (as listed) or `hashed`. `hashed` uses sha1(`salt`+id), so any labelled prefix is a uniform sample and adding items later doesn't reshuffle (TCR `labelling_order`) |
| `progress_by` | optional item field (e.g. `"dataset"`). When set, progress is also reported per value, with optional `targets: {value: n}`. TCR needs this for its five datasets |

### `items.jsonl`

`items.jsonl` has one JSON object per line: `{"id": "...", ...anything the UI needs}`.

- Ids are strings, unique within the task, and **stable across pushes**, because labels key on them. Never renumber.
- An item may refer to data files by path relative to the task (`"img": "data/人/2.webp"`).

### `ui/index.html`

The task's own page, served at `/t/<id>/`. It loads `/lib/theme.css` and `/lib/goldset.js` and builds its UI with them. It is a normal same-origin page, not an iframe, so the SDK works with the auth cookie. Its header always has a way back to the task list.

### `plugin.py` (optional)

Server-side help that a page can't reasonably do in the browser. Example: BM25 search over a 10 MB description index.

```python
def handle(fn: str, params: dict, ctx) -> dict: ...
# ctx.task_dir: Path, ctx.items: dict[id, item], ctx.latest(): dict[id, event]
```

It is called as `POST /api/t/<id>/x/<fn>`. The server imports the module and re-imports it when its mtime changes. It must use the stdlib only. It is trusted code, the same as the server's own.

## Labels

### Event

`POST /api/t/<id>/label` appends one line to `labels/<id>.jsonl`:

```json
{"item": "人", "status": "done", "value": {"best": "nano-banana-2.1/3"}, "cts": "2026-12-08T10:15:02.120Z",
 "ts": "2026-12-08T10:15:02.410Z", "client": "ipad-3f9c", "ms": 8400}
```

| Field | Meaning |
|---|---|
| `status` | `done` (an answer; this includes negative answers such as "none fits"), `skip` (seen, no answer), `flag` (come back to it) or `cleared` (answer withdrawn) |
| `value` | task-defined JSON. The server never interprets it |
| `cts` | when the decision was made on the device |
| `ts` | when the server received it |
| `client` | a random per-device id the SDK keeps in localStorage, plus a short platform name |
| `ms` | optional time spent on the item |

Tasks may log extra fields for bias analysis, such as what was shown and in which order (TCR logs `shown` and `prov`). They go inside `value`.

### Latest wins

The current label of an item is its event with the greatest `cts`; ties go to the later line. Using the device time rather than the arrival time matters when an offline iPad flushes old decisions after the phone made newer ones (R8, R6).

The log is never rewritten. Going back and relabelling just appends (R7).

### Progress

`labelled` is the number of items whose current status is `done`. `target` and `total` come from the task. Progress is returned by `/api/tasks` and mirrored to `<id>.status.json` (R16).

## API

| Method | Path | |
|---|---|---|
| GET | `/` , `/manifest.webmanifest`, `/sw.js`, `/icons/*` | the shell PWA (no auth for manifest and icons) |
| GET | `/lib/*` | the shared SDK, theme and widgets (`no-cache` with ETag) |
| GET | `/api/tasks` | the task list with progress |
| GET | `/t/<id>/` , `/t/<id>/ui/*` | the task's page (`no-cache`) |
| GET | `/t/<id>/data/*` | data files, with HTTP Range (Safari needs it for audio and video), `immutable` caching |
| GET | `/api/t/<id>/items` | `{task, order, items, progress}`: task.json with the effective state, all ids in labelling order, and the item objects (paged with `?offset=&limit=` when large) |
| GET | `/api/t/<id>/labels` | the current event per item |
| POST | `/api/t/<id>/label` | append one event, a list, or `{client, events: [...]}` (the offline queue sends batches). A malformed event fails the batch with 400; events for unknown items are left out and listed in `rejected` |
| POST | `/api/t/<id>/state` | `{state}`: the same override as `goldset state` (the ⋯ menu's "Mark task done") |
| POST | `/api/t/<id>/x/<fn>` | the plugin call |
| GET | `/health` | liveness for the container healthcheck |

**Auth** is an optional token (`GOLDSET_TOKEN`), **off by default**: the tailnet is the gate. When on, `?token=` is accepted once and set as an HttpOnly, SameSite=Strict cookie `gt` for a year (TCR). iOS home-screen apps have their own cookie jar, so the token link must be opened inside the installed app. The manifest, `sw.js`, icons and `/health` stay public.

**Safety:**
- Every path is resolved inside its root, and `..` is rejected.
- The request body is capped (1 MB).
- Writes go under one lock.

## Web library (`web/lib/`)

`goldset.js` is one ES module. Each task page uses what it needs:

- `const t = await goldset.open()` reads the task from the URL, then loads its items, current labels and the last position. `open({isOpen})` lets a task say which items are still to do.
- `t.items`, `t.label(id)`, `t.order`, `t.nextUnlabelled(from)`
- `t.save(id, value, {status})`:
  - updates local state at once;
  - adds the event to the pending queue, mirrored to localStorage;
  - flushes it in batches on `online`, on `visibilitychange`, and on a retry timer (TCR `curate.html`);
  - is debounced by the caller when a label changes rapidly, as with drag-reordering.
- `t.header({...})` renders the standard header:
  - a back arrow to the list;
  - the title and "N of M · K left";
  - the save status (`✓ saved` / `saving…` / `offline: 3 kept on this device`);
  - a ⋯ menu (jump to the next unlabelled item, go to #, filter, mark the task done).
- Navigation: `t.go(id)`, prev/next, the `#item=<id>` deep link, and the last position kept per task.
- `goldset.keys({...})` is a small keyboard map: digits for choices, ←/→ and J/K to move, Space to play, Esc.
- `goldset.shuffle(seed, list)` is a stable shuffle for blind A/B/n letters (Acervo `character-pictures/review.py` `build()`).
- `goldset.prefetch(urls)` warms the cache for the next items' media.
- `goldset.el(tag, attrs, ...children)` is the tiny DOM helper every earlier tool had.

`theme.css`:
- CSS variables (`--bg --card --fg --muted --line --accent --good --warn --bad`) in warm paper tones, with `prefers-color-scheme: dark`;
- safe-area insets for standalone iOS;
- the system font;
- pill buttons at least 44 px tall;
- classes `.seg` (segmented choice), `.scale` (1–5), `.chips` (multi-select tags), `.card`, `.grid` (with `--cell` size), `.toast`.

Widgets, each a separate file loaded only when used:
- `audio.js`: one shared `Audio`; plays a segment between start and end with optional context; A/B switching keeps the position; one clip at a time (lexibeat `page.html`, spoken `language_review_app.py`).
- `images.js`: a tile grid with a column toggle (1–4), a full-screen zoom with prev/next, and an optional SVG overlay (Acervo choose page).
- `rank.js`: tap to pick with rank badges, FLIP animation, and drag to reorder (TCR `index.html`).
- `rubric.js`: renders a declared rubric (questions with options and anchor text, optional "unlock after the first answer") and returns a value object. This covers most of the spoken and Acervo review pages.

A widget earns its place when a second task needs it (R12, R17).

## Shell PWA (`web/`)

- `index.html` is the task list. Cards show the title, description, a progress bar, labelled / target and state.
  - Active tasks come first, then paused, then done.
  - Archived tasks are hidden behind a toggle.
  - Tapping a card opens `/t/<id>/` at the next unlabelled item.
- `manifest.webmanifest` uses `display: standalone`, a stable `id`, and Goldset's own icon (192, 512 maskable, apple-touch).
- `sw.js`:
  - the shell and `/lib/` are network-first with a cache fallback;
  - `/t/*/data/` is cache-first;
  - `/api/` is never cached (TCR `labeller/pwa/sw.js`).

  So the app opens offline and shows what it last knew. Labelling offline works for items whose data is already cached, and their labels queue.

## CLI (`bin/goldset`)

It reads `.goldset-deploy` (ignored by git) for the target. There is a tracked `.goldset-deploy.example`.

```
GOLDSET_TARGET=server          # ssh alias, or "local" for ./var
GOLDSET_ROOT=/srv/goldset      # on the server
GOLDSET_PORT=27710             # bound to 127.0.0.1 on the server
GOLDSET_URL=https://goldset.<tailnet>.ts.net/
```

| Command | Does |
|---|---|
| `goldset new <id> [--template choice\|images\|audio-ab\|rubric]` | scaffold a task folder in the current project from `templates/` |
| `goldset push <dir>` | check `task.json` and `items.jsonl` (ids unique, files referenced exist, the server has the `/lib/` files the page uses), then `rsync -a --delete <dir>/ target:ROOT/tasks/<id>/`. Never touches `labels/` |
| `goldset pull <id> [--to dir]` | copy `labels/<id>.jsonl` and `.status.json`, and write `<id>.latest.json` (`{item: event}`). The server copy replaces the local one |
| `goldset pull --all --to dir` | the same for every task, as a backup |
| `goldset status` | a table of tasks with labelled / target / state (from `/api/tasks`, at `GOLDSET_URL` or through ssh to `127.0.0.1`) |
| `goldset state <id> active\|paused\|done\|archived` | set the state on the server (`POST /api/t/<id>/state`) |
| `goldset url [<id>]` | print the app's or a task's URL |
| `goldset serve [--root ./var]` | run the server locally (development, or labelling without a server) |
| `goldset deploy` | ship the server code and restart the container |
| `goldset logs` | tail the container logs |

## Deploy (`deploy/`)

- `Dockerfile`: `python:3.12-slim`, no pip installs, `USER ${UID}:${GID}` set from build args, `HEALTHCHECK` on `/health`.
- `compose.yaml`: one service, `127.0.0.1:${GOLDSET_PORT}:8000`, volumes `${ROOT}/tasks:/data/tasks:ro` and `${ROOT}/labels:/data/labels`, `restart: unless-stopped`. No memory cap: a plugin may hold a large index, and an arbitrary limit would be a strange thing to hit.
- `goldset deploy`:
  1. rsync `server/`, `web/` and `deploy/` to `ROOT/app/`;
  2. write `ROOT/goldset.env` (port, UID/GID, root, token) from the profile;
  3. run the container rebuild on the server. Where Docker needs root, that goes through one narrow sudo-able helper script, installed once by hand (the pattern Acervo and agent-context-pipeline use): `deploy/deploy-goldset`, with operations `check`, `up`, `down`, `status`, `logs`, `configure-https`. Its setup is in `deploy/README.md`;
  4. poll `/health`.
- **HTTPS:** Goldset gets its own hostname. On a tailnet that is a Tailscale Service (`svc:goldset`, 443 on its own virtual IP) pointing at `127.0.0.1:${GOLDSET_PORT}`. It never claims the host's 80/443 and never resets another app's Serve config (R19). One PWA per hostname also keeps Android's install from colliding with other PWAs on the same host.

## Reuse map

| Need | Take from | Notes |
|---|---|---|
| server skeleton, token→cookie auth, public PWA assets | `task-concept-retrieval/labeller/server.py` (`Handler`, `main`) | stdlib `ThreadingHTTPServer` |
| append-only log, latest wins, replay on start | same file, `class Store` | add `cts`-based ordering and batches |
| hashed uniform order | same file, `labelling_order`, `split_of` | |
| HTTP Range for audio/video | `spoken-usage-retrieval/experiments/target-language-speech-spans/label_server.py` (`_audio`); `lexibeat/scripts/listening/serve.py` | Safari will not seek without it |
| offline pending queue | `task-concept-retrieval/labeller/curate.html` (`pending`, `flush`) | generalise to every task |
| localStorage draft + `updatedAt` merge, "kept on this tablet" status | `lexibeat/scripts/listening/page.html` | replaced by the queue, but the status wording is good |
| service worker split | `task-concept-retrieval/labeller/pwa/sw.js` | |
| PWA install details, iPad detection | `acervo-llm-dictionary/web/src/pwa.ts` | iPad presents as `MacIntel` with touch |
| theme, header, safe areas, dark mode | `task-concept-retrieval/labeller/index.html`; `acervo-llm-dictionary/experiments/character-pictures/review.py` (`STYLE`) | both use CSS variables in the same spirit |
| image grid, zoom, column toggle, SVG overlay, preloading the next item | `acervo-llm-dictionary/experiments/character-pictures/review.py` (`CHOOSE_PAGE`) | |
| ranking with FLIP and drag | `task-concept-retrieval/labeller/index.html` | |
| blind shuffle key | `acervo-llm-dictionary/experiments/character-pictures/review.py` (`build`) | seeded `random.Random(f"{SEED}:{item}")` |
| A/B audio keeping the position, per-part rubric with reason chips | `lexibeat/scripts/listening/page.html` | |
| rubric with anchors, gated questions, hidden reference until answered | `spoken-usage-retrieval/experiments/audio-caption-reliability/review_app.py` | |
| keyboard scheme (digits label and advance, Space, J/K) | `spoken-usage-retrieval/experiments/target-language-speech-spans/language_review_app.py` | the fullest earlier set |
| Docker on a small server, UID/GID, healthcheck, rsync deploy | `agent-context-pipeline/Dockerfile`, `compose.yaml`, `deploy.sh`, `docs/operations/synology.md` | |
| Tailscale HTTPS, own hostname, shared-host rules | `acervo-llm-dictionary/deploy.sh --configure-https`, `docs/operations/deployment.md`; `agent-context-pipeline/docs/operations/tailscale-https.md` | |
| labelling-plan requirements (judgement record, blind mode, label source) | `spoken-usage-retrieval/docs/plans/11-evaluation-labeling-and-llm-judge.md` | check the event schema against it |

These are references to copy from and adapt. Goldset has no runtime dependency on those repos.

## Related tools, and why Goldset doesn't build on them

These were surveyed briefly in December 2026. None of them fits the workflow in `requirements.md`: a server that is always on, a hand-made page per task, labels that can be revised, an offline queue, and labelling on an iPad.

| Tool | What it is | Why not the base |
|---|---|---|
| [Label Studio](https://labelstud.io/) | The best-known open-source labelling platform: many data types, XML templates, Docker | Heavy for a small home server (Django + a database). Custom React interfaces and JS plugins are only in the paid editions, and its touch layout isn't a focus |
| [Prodigy](https://prodi.gy/) | One item at a time, Python scripts that drive each task, custom HTML/JS | Closest in spirit, but commercial |
| [Argilla](https://github.com/argilla-io/argilla) | LLM-feedback datasets (rating, ranking, text) tied to the Hugging Face Hub | Its repo says the original authors have moved on and asks for maintainers; text-centric |
| [Potato](https://github.com/davidjurgens/potato) | Academic tool: a YAML config plus Jinja HTML templates | Mostly text, with fixed annotation layouts. Goldset's own server is about as small |
| [Doccano](https://github.com/doccano/doccano), [CVAT](https://www.cvat.ai/) | Specialists for text spans and for computer-vision geometry | Not the shape of these tasks |
| [Langfuse annotation queues](https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues) | Human scoring of LLM traces through an API | Built for LLM traces, not arbitrary items and media |

The field is moving the same way: Label Studio's "Interfaces", Langfuse's guide to vibe-coding an annotation UI on its API, and Prodigy's Ellf all have a coding agent write a custom page for each task. Goldset takes that idea without the platform around it. What it keeps from these tools is their method: blind comparisons, rubrics with anchor text, inter-annotator agreement (Cohen's κ), and calibrating an LLM judge against human labels.

## Decisions and why

- **JSONL event log, not SQLite.** It can be appended from any language, read with `jq`, diffed and committed by the source project, and replayed in milliseconds at these sizes (thousands of events). TCR proved it works.
- **A custom page per task, not a config-driven form builder.** The past tasks differ too much (R10). The SDK makes a custom page cheap to write instead.
- **Data is pushed precomputed.** Heavy work (ML, rendering) stays on the laptop. The server only serves files, plus optional stdlib plugins.
- **Docker** keeps Goldset isolated on a shared server, and restarts it after a reboot.
- **No build step.** A page an agent writes is the page that runs.
