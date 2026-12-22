# Changelog

## Unreleased

- The app is now called Goldset, with a capital G.
- Publishing a task that needs something the server doesn't have yet now stops and says to deploy first, instead of putting up a page that opens blank.
- Listening tasks get a large play button that plays an item's recording again on every tap, shows while it plays, can start by itself when an item opens, and plays on iPad and iPhone without a tap once the first one has started.
- Picture tasks get a grid with a ★ on each picture, a switch between one and four pictures a row, an overlay switch (e.g. a character's strokes over every picture), and a full-screen view that steps through the pictures by arrows, swipe or keys.
- A task can say which items are still to do, so "Next unlabelled" passes over items that wait on something, such as pictures not drawn yet.
- Publishing to a Goldset on this machine prints this machine's address, not the server's.
- Ranking tasks get a grid of small tiles to pick from in order of preference: each pick moves to the front with its rank on it, picks can be dragged into a new order, and search results can be shown in place of the grid.
- Sending more than the server accepts in one request now always gets a clear "too large" answer instead of a dropped connection.
- The server no longer has a fixed memory limit, so tasks with large search indexes or data can't run into it.

## 0.1.0 — 2026-12-07

First version.

- A task list that installs to the home screen on iPad, iPhone and Android, and works in a desktop browser. Each task shows its progress (labelled / target) and its state; archived tasks are hidden behind a toggle.
- Every label is saved on the server the moment it is made. Without a connection, labels are kept on the device and sent when it reconnects, and the header always says which is the case.
- Any item can be revisited and its label changed, skipped, flagged or withdrawn; earlier decisions are kept.
- Opening a task continues at the next item without a label. After the last item, it goes back to any earlier item left without an answer and says so, or says that all items have one. Every item has its own link.
- Keyboard shortcuts on desktop, large touch targets, warm light and dark themes.
- A demo task (positive / neutral / negative sentences) to try it with.
- Commands to publish a task, check progress, set a task's state, pull its labels back, run Goldset locally, and deploy it to a server.
