# goldset: requirements

goldset is one small place where all of Anton's human-labelling tasks live. It is a server that holds every task and every label, plus a PWA that he opens on an iPad, a phone or a desktop browser to pick a task and label. Each research project that needs labels adds a task to it. Later, that project pulls the labels back.

These requirements come from the brief Anton gave on 2026-12-07. Each one has an id, so the design and later sessions can cite it.

## Why it exists

- **R1. Label where it is comfortable.** Labelling happens mostly on an iPad (a desk hurts his back), and also on phones and other tablets. It is a low-effort activity that fills spare moments and low-energy hours. So it must be ready at any time, from any device, with nothing to start on the laptop first.
- **R2. No laptop server to babysit.** Today each project starts its own little server on the laptop. Someone has to remember to keep it running, and it dies when the laptop sleeps or switches tasks. goldset runs all the time on an always-on server, so the laptop can be closed.
- **R3. One registry.** Every labelling task Anton has to do appears in one list: what it is, how far along it is, and whether it is finished.

## Using it

- **R4. Installable PWA.** It installs to the home screen on iPadOS, iOS and Android, and works in a desktop browser. It is served over HTTPS (service workers require it) and reached privately over the tailnet.
- **R5. Task list with progress.** The home screen lists the tasks. Each shows a title, a short description, labelled / target, and a state (active, done, paused).
  - The target is usually the total number of items, but it can be smaller: some tasks only need *enough* labels, and Anton may decide to stop early.
  - A task counts as done when labelled ≥ target, or when Anton marks it done.
- **R6. State is kept on the server.** Every decision is persisted on the server the moment it is made. Switching devices continues where he left off.
- **R7. Revisable.** He can go back to any item, during labelling or later, see the label he gave, and change it. A change never loses history: the log keeps every earlier decision.
- **R8. Survives bad connections.** If the network drops mid-session, labels are kept on the device and sent when it reconnects. The UI always says whether the last label was saved.
- **R9. Nice to use.** UI quality matters to Anton.
  - It is touch-first, with large tap targets and an iPad layout.
  - Keyboard shortcuts work on a desktop.
  - It is calm and good-looking, with dark mode.
  - Media is shown at a size that suits it: small icons in a dense grid, photographs large, with a zoom.

## Kinds of task

- **R10. Tasks differ, and that is expected.** The data may be text, images, audio, video, or a link to open elsewhere (for example a YouTube video, labelled after coming back).
  - The ways of answering vary too: single choice, a number or 1–5 scale, a multi-criterion rubric, tags, a free-text note, A/B or A/B/C comparison (often blind), ranking, or "pick the best of N, or none".
  - Some tasks need extra machinery, such as a search box over a candidate pool (task-concept-retrieval).
  - `past-labelling-tasks.md` lists the about 20 earlier tasks this has to cover.
- **R11. Each task brings its own UI.** goldset is not a general annotation framework. For each new task, the Claude Code session in the source project writes a custom page (and, if needed, a little server-side code) for that task. goldset supplies the shell: the registry, storage, sync, progress, shared styles and reusable widgets.
- **R12. Reuse what is generic.** Whatever recurs across tasks lives once in goldset and is improved there: the label log, the save queue, navigation, the progress header, the theme, the audio player, the image grid and zoom, and blind shuffling.

## Working with other projects

- **R13. One guide for agents.** A single, reasonably short markdown file (`AGENT-GUIDE.md`) is all a session in another project needs to read to create a task correctly. It covers every requirement here without Anton repeating them.
- **R14. Simple publish.** One command on the laptop sends a task (its manifest, items, UI and data) to the server. Sending it again updates the task and never touches its labels.
- **R15. Simple pull-back.** One command copies a task's labels back to the laptop, both the full log and the latest label per item. Then a session in the source project integrates them.
- **R16. Simple status.** Each task's progress is also kept as a tiny file (labelled, target, total), so a script or agent can read it without the UI.
- **R17. Agents may improve the core.** A session building a task may change goldset itself when something it needs is generic. It ships a new version and notes the change, and must not break existing tasks.

## Hosting

- **R18. Any server.** The code runs on any host reachable over ssh, or on the laptop for development. Anton's setup is a Synology NAS on his tailnet. Synology-specific details stay out of the public repo (`private/`, which git ignores).
- **R19. Good neighbour.** The server already runs other apps. goldset takes its own port and its own HTTPS hostname, and never changes other apps' ports, proxies or Tailscale Serve settings.
- **R20. Public repo.** The repo will be public. It holds infrastructure only. Task data, labels and machine details (addresses, usernames, credentials) never go into git.

## How the work is done

- **R21. Small and pragmatic.** The smallest thing that meets the above: the Python standard library on the server, plain HTML/CSS/JS, no build step, no database. This matches every labeller Anton has written before.
- **R22. Token economy.** Building it is split into short sessions, each starting from a hand-off file (`docs/roadmap.md`). Total cost matters more than speed.

## The first two tasks

- **T1. Acervo character pictures.** For each of 745 Chinese characters, choose the best of 6 generated pictures, or mark "none good, redraw" with a note. Expected to take about half an hour.
- **T2. task-concept-retrieval icon ranking.** For a to-do task, pick and rank the icons that suit it, or say none does, searching the full icon set when needed. The current target is about 200 dev labels, and it takes hours. Its 61 existing labels must be carried over.
