# goldset: roadmap and hand-off

The build is split into short sessions so that total token cost stays low (R22). Each session:
- starts from this file;
- reads only the docs and source files its step names;
- ticks off its steps here as they finish;
- ends at a commit. Anton commits by hand, and the session suggests the message.

If a session dies mid-way, the next one resumes from the ticks.

Read first, in every session:
- this file;
- `docs/design.md`, the contract and the reuse map;
- `docs/requirements.md` when a decision is unclear.

The Synology-specific deploy facts and the reference copies of earlier deploy scripts are in `private/README.md` and `private/reference/`. git ignores both, and so does `credentials.env` (`SERVER_HOST`, `SERVER_ADMIN_USER`, `SERVER_ADMIN_PASSWORD`). Read those values line by line; never `source` the file, and never print the password.

## Decisions already taken

| Decision | Why |
|---|---|
| Name: **goldset**. The directory is renamed from `labeller` by Anton | Gold-standard labels, one set. Data-science flavour |
| Server: Python stdlib, one file. Web: plain JS/CSS, no build | It matches every earlier labeller, has nothing to install, and a page an agent writes is the page that runs |
| Labels: append-only JSONL per task, latest wins by device time `cts` | Proven in TCR. Survives offline flushes from several devices |
| A custom UI per task, written by the source project's session, plus a shared SDK | Tasks differ too much for a form builder |
| Hosting: Docker compose on the server, port on `127.0.0.1`, its own HTTPS hostname (Tailscale Service `svc:goldset`) | Isolation on a shared host. Never touch other apps' ports or Serve config |
| Docs say "server", not NAS. Synology details only in `private/` | The repo will be public, and goldset runs on any ssh host or locally |
| Public repo: no task data, labels, addresses, usernames or tailnet names in git | R20 |

## Session 1: requirements and design ✅ (2026-12-07)

- [x] Survey the five earlier repos for labellers, deploy scripts and PWA code
- [x] `docs/requirements.md`, `docs/design.md`, `docs/past-labelling-tasks.md`, this roadmap, `README.md`
- [x] `.gitignore`; private `credentials.env`, `private/README.md`, `private/reference/` (copies of the Acervo and agent-context-pipeline deploy scripts and docs)

## Session 2: the core, deployed ✅ (2026-12-07)

Goal: a working goldset on the server, installed on the iPad, with a demo task. Plus `AGENT-GUIDE.md` v1.

- [x] `server/app.py`, following `design.md` § API. Start from `task-concept-retrieval/labeller/server.py` (Handler, Store, labelling_order) and add:
  - Range serving (from spoken-usage-retrieval `label_server.py` `_audio`);
  - task rescanning;
  - batches;
  - `cts` ordering;
  - `status.json`;
  - state override;
  - the plugin loader.
- [x] `tests/`: stdlib `unittest` for the store (latest wins, out-of-order `cts`, cleared), path safety, Range, and the plugin call. Run with `python3 -m unittest`.
- [x] `web/lib/goldset.js` + `theme.css`: open, save with the pending queue, header, navigation, keys, shuffle, prefetch, `el`.
- [x] `web/` shell: task list, `manifest.webmanifest`, `sw.js`, and a new app icon. The icon must be original or under a licence that allows reuse; note it.
- [x] `templates/choice/`: the simplest task (text item, 3 options, note). It is also the demo task, `goldset-demo`.
- [x] `bin/goldset`: `new`, `push`, `pull`, `status`, `state`, `serve`, `deploy`, `logs`. Add `.goldset-deploy.example` (tracked) and `.goldset-deploy` (private, from `private/README.md`).
- [x] Local check: `goldset serve`, label the demo in a desktop browser, kill the network mid-save, restore it, and see the queue flush.
- [x] `deploy/Dockerfile` and `compose.yaml`. Adapt from `private/reference/agent-context-pipeline/`.
- [x] One-time server setup, written as a short checklist in `private/README.md` for Anton. These need sudo or the admin console, so ask Anton before each:
  - `ROOT` directories;
  - the sudo helper `deploy-goldset` and its sudoers rule;
  - the Tailscale Service `goldset` in the admin console, its policy grant, and host approval;
  - `tailscale serve --service=svc:goldset`.

  Model it on `private/reference/acervo/deploy.sh --configure-https`.
- [x] `goldset deploy`, then `goldset push` the demo; open `GOLDSET_URL` on the iPad, Add to Home Screen, label, and check the progress on the home screen.
- [x] `AGENT-GUIDE.md` v1 (≤ about 150 lines). See § "What AGENT-GUIDE.md must say" below.
- [x] `CHANGELOG.md` started. Commit.

Gotchas:
- **iOS home-screen apps have their own cookie jar, separate from Safari.** If the token is on, the `?token=` link must be opened inside the installed app, or the app can show a token prompt. The tailnet is the real gate, so the token is optional and off by default. Decide and document.
- `start_url` and `scope` should be `/`, and the manifest `id` stable (`/goldset`). Each PWA needs its own hostname.
- On Synology, compose `cpus:` does not work; use `mem_limit` only. Docker may need the full path; see `private/README.md`.
- Keep the TCR labeller (port 8766) running and untouched until session 4. Its Serve listeners are listed in `private/README.md`.

## Session 3: Acervo character pictures (T1) ✅ built (2026-12-07); labelling is Anton's

Run from the Acervo repo (`acervo-llm-dictionary`), pointing at this repo, so it doubles as the first real test of `AGENT-GUIDE.md`.

- [x] Build script in Acervo, `experiments/character-pictures/goldset_task.py` (`build` / `push` / `pull`), that writes the task folder:
  - `items.jsonl`, one item per character with pictures (745): index, character, group, takes, definition, hint, object, and the data paths. The stroke script and outlines are not in the item: with them items.jsonl was 1.8 MB, too big for the device's offline copy. They are `data/<index>/detail-<digest>.json`, named by content so a revised script is a new file; items.jsonl is 609 KB;
  - `data/<index>/` with symlinks to the 4,470 WebP pictures (`<model>-<take>.webp`) and the stroke reference PNG.
- [x] `ui/index.html` (Acervo `goldset_ui/`), ported from `review.py` `CHOOSE_PAGE`:
  - the grid with its column toggle;
  - the strokes overlay;
  - zoom;
  - ★ best, and ✎ touch up by hand (Anton's addition: keep the chosen picture, edit it by hand);
  - redraw with a note;
  - the group and filter buttons.

  `images.js` is written in `web/lib/`. Value: `{best, touchUp, redraw, redrawFrom?, note, shown}`; the status comes from it (`flag` while a redraw is asked for, `done` with a ★, `skip` for a note alone). Takes are shown in a per-character shuffle, with new ones after the old.
- [x] `goldset push`. **Anton labels.**
- [x] A converter from `goldset pull` output to `out/full/choices.json` (same shape plus `touchUp`), so `run.py batch --redraw` and `run.py report` keep working unchanged: `goldset_task.py pull`.
- [x] The redraw loop: new takes go into `items.jsonl` and `data/`, and are pushed again. Characters marked redraw show their new takes as "new" and count as not done (`open({isOpen})` in the SDK). Tested locally with a simulated redraw; the first real one follows Anton's labels.
- [x] Note in `AGENT-GUIDE.md` whatever was missing or unclear: items size, `isOpen`, `images.js`, status from value, local trial runs. Anton commits in both repos.

## Session 4: task-concept-retrieval icon ranking (T2)

- [ ] **First**, pull the live labels from the old NAS labeller. The NAS copy may be newer than the local one, which dates from about Nov 13: `rsync -a nas:~/labeller/labels/ …`. Back them up.
- [ ] Build script in TCR. It reuses `scripts/build_label_bundle.py` output as the task's `data/`:
  - icons;
  - `search_index.json`;
  - items from `tasks/<dataset>.jsonl`, with the `dataset` field and `progress_by: "dataset"`;
  - `order: "hashed"`, which keeps `labelling_order` (`labeller-order-v1` salt, dev/test alternation).

  The personal dataset is private data. It goes to the server only, never into goldset's git.
- [ ] `plugin.py`: the BM25 search, moved from `labeller/server.py` `class Search`.
- [ ] `ui/index.html`, ported from `labeller/index.html`: task panel with org markup, search, grid, rank and drag, flag, "no good icon". Use `rank.js` and add it to `web/lib/` here.
- [ ] Convert the old logs to goldset events:
  - `labelled` → `done`;
  - `none` → `done` with `value.none: true`;
  - `skip` → `skip`, `flagged` → `flag`, `cleared` → `cleared`;
  - `cts` = old `ts`;
  - everything else goes into `value`.

  Check that 51 + 10 labelled carry over, then append the result to the server log.
- [ ] Point `scripts/import_labels.py` at `goldset pull` (personal stays in `data/private/labels/`).
- [ ] Optionally the icon review (`curate.html`) as a second task, only if Anton still wants it. It is done.
- [ ] **With Anton's OK only:**
  - stop the old server on 8766;
  - remove its boot task;
  - turn off only the TCR labeller's own Serve listeners, which `private/README.md` lists (checked in session 2: the host's 443 and 8766, **not** 8443, which belongs to another app), touching nothing else;
  - update TCR `labeller/README.md` to point at goldset.
- [ ] Refine `AGENT-GUIDE.md`. Commit in both repos.

## Session 5 (only if needed): polish

Lessons from sessions 3 and 4 go into the guide and the SDK, followed by a cleanup pass and a README for the public repo.

## What AGENT-GUIDE.md must say

Written in session 2. It is what a session in another project reads instead of Anton explaining it again:

1. **What goldset is.** The task list, the server, the PWA on iPad, and labels that persist and can be revised.
2. **Requirements to honour without being told:** R4–R10 (touch-first, iPad layout, keyboard on desktop, nice look, the right media size, save on every change, offline queue, going back).
3. **The task folder contract:** `task.json`, `items.jsonl`, `ui/`, `data/`, `plugin.py`. Ids must be stable.
4. **Where the build script lives:** in the source project. It writes the task folder, usually git-ignored, under `labelling/<id>/` or the experiment's `out/`.
5. **The SDK**, in a cheat sheet, and the templates.
6. **Commands:** `goldset push`, then give Anton the URL; `goldset status`; `goldset pull` and integrate. Which label files the source project commits follows Anton's global rules (results are committed when they contain no private data).
7. **Blinding and anti-anchoring** conventions.
8. **Improving the core is welcome:** put generic parts in `web/lib/`, never break existing tasks, and add a `CHANGELOG.md` line.
9. **Don'ts:** no secrets or private data in goldset's git; don't touch other apps on the server.

## Prompts to start the next sessions

**Session 2** (in this repo):
> Read `docs/roadmap.md` and do session 2. Follow `docs/design.md`. Tick the steps in the roadmap as you go. Ask me before any sudo or admin-console step on the server.

**Session 3** (in `acervo-llm-dictionary`):
> I want to label the character pictures (choose the best per character, or ask for a redraw) in goldset at `<path to goldset>`. Read its `AGENT-GUIDE.md` and session 3 in its `docs/roadmap.md`, and do that session. Tick the steps in goldset's roadmap.

**Session 4** (in `task-concept-retrieval`):
> Move the icon labeller to goldset at `<path to goldset>`. Read its `AGENT-GUIDE.md` and session 4 in its `docs/roadmap.md`, and do that session. Pull the NAS labels first. Ask me before retiring the old server.
