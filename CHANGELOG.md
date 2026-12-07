# Changelog

## 0.1.0 — 2026-12-07

First version.

- A task list that installs to the home screen on iPad, iPhone and Android, and works in a desktop browser. Each task shows its progress (labelled / target) and its state; archived tasks are hidden behind a toggle.
- Every label is saved on the server the moment it is made. Without a connection, labels are kept on the device and sent when it reconnects, and the header always says which is the case.
- Any item can be revisited and its label changed, skipped, flagged or withdrawn; earlier decisions are kept.
- Opening a task continues at the next item without a label. After the last item, it goes back to any earlier item left without an answer and says so, or says that all items have one. Every item has its own link.
- Keyboard shortcuts on desktop, large touch targets, warm light and dark themes.
- A demo task (positive / neutral / negative sentences) to try it with.
- Commands to publish a task, check progress, set a task's state, pull its labels back, run goldset locally, and deploy it to a server.
