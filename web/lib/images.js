// goldset images widget: pictures in a grid with a ★ on each, a column toggle, an optional SVG
// overlay laid over every picture, and a full-screen zoom with ‹ › ★ (keys ←/→, S, Esc; swipe).
//
//   import { imageGrid, columnsButton, overlayToggle } from "/lib/images.js";
//   toolbar.append(columnsButton(), overlayToggle({ label: "Strokes" }));
//   const grid = imageGrid(tiles, { overlay: () => svgNode, starred: key, onStar: (key) => … });
//   page.append(grid.node);  grid.setStarred(newKey);
//
// A tile is {key, src, alt, badge, fresh, label}: `badge` is the small label in its corner ("3"),
// `fresh` colours it (e.g. a picture added since the item was last answered), and `label` titles
// it in the zoom (default: alt).

import { el } from "./goldset.js";

const CSS = `
:root { --gs-star: #c98a00; }
@media (prefers-color-scheme: dark) { :root { --gs-star: #f0c040; } }
.gs-images { display: grid; grid-template-columns: repeat(var(--gs-columns, 2), minmax(0, 1fr)); gap: var(--gap); }
.gs-tile { margin: 0; }
.gs-frame { position: relative; border-radius: 10px; overflow: hidden; background: var(--line); }
.gs-frame img { display: block; width: 100%; aspect-ratio: 1; object-fit: contain; cursor: zoom-in; }
.gs-frame svg.gs-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; display: none; }
body.gs-overlay-on .gs-frame svg.gs-overlay { display: block; }
.gs-badge { position: absolute; left: 6px; top: 6px; background: rgb(0 0 0 / .62); color: #fff; font-size: 13px;
  font-weight: 700; border-radius: 999px; padding: 1px 9px; pointer-events: none; }
.gs-badge.fresh { background: var(--accent); color: var(--accent-fg); }
.gs-star { position: absolute; right: 6px; top: 6px; width: var(--tap); padding: 0; font-size: 22px; line-height: 1;
  background: rgb(255 255 255 / .86); color: #8a8275; border: 0; }
.gs-star[aria-pressed=true] { color: var(--gs-star); background: rgb(255 255 255 / .96); }
.gs-tile.starred .gs-frame { outline: 3px solid var(--gs-star); outline-offset: 2px; }
button.gs-toggle[aria-pressed=true] { background: var(--accent-soft); border-color: var(--accent); }
.gs-zoom { position: fixed; inset: 0; z-index: 50; background: rgb(0 0 0 / .96); display: none; place-items: center; }
.gs-zoom.open { display: grid; }
.gs-zoom .gs-holder { width: min(100vw, 100dvh - 76px); }
.gs-zoom .gs-frame { border-radius: 0; background: #fff; }
.gs-zoom .gs-frame img { cursor: zoom-out; }
.gs-zoom .gs-top { position: absolute; top: calc(env(safe-area-inset-top) + 10px); left: 16px; right: 16px;
  display: flex; gap: 8px; align-items: center; color: #ddd; z-index: 1; }
.gs-zoom .gs-top .gs-label { margin-right: auto; }
.gs-zoom .gs-top button { background: rgb(255 255 255 / .12); color: #fff; border-color: rgb(255 255 255 / .3); }
.gs-zoom .gs-top button[aria-pressed=true] { color: var(--gs-star); border-color: var(--gs-star); }
`;
if (!document.getElementById("gs-images-css")) {
  document.head.append(el("style", { id: "gs-images-css" }, CSS));
}

const recall = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const store = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };

/** A button that cycles the grid between 1 and `max` pictures a row; remembered per device. */
export function columnsButton({ key = "gs-columns", start = 2, max = 4 } = {}) {
  const b = el("button", { class: "gs-toggle", title: "Pictures per row" });
  const set = (n) => {
    document.documentElement.style.setProperty("--gs-columns", n);
    b.textContent = `▦ ${n}`;
    store(key, String(n));
  };
  let n = Number(recall(key)) || start;
  set(n);
  b.onclick = () => { n = n >= max ? 1 : n + 1; set(n); };
  return b;
}

export const overlayOn = () => document.body.classList.contains("gs-overlay-on");

/** A button that lays each tile's overlay over its picture; remembered per device. */
export function overlayToggle({ key = "gs-overlay", label = "Overlay" } = {}) {
  const b = el("button", { class: "gs-toggle", title: "Lay the overlay over every picture" }, label);
  const set = (on) => {
    document.body.classList.toggle("gs-overlay-on", on);
    b.setAttribute("aria-pressed", String(on));
    store(key, on ? "1" : null);
    if (zoomed) showZoom();
  };
  set(!!recall(key));
  b.onclick = () => set(!overlayOn());
  return b;
}

function frame(tile, overlay) {
  const svg = overlay ? overlay(tile) : null;
  if (svg) svg.classList.add("gs-overlay");
  return el("div", { class: "gs-frame" }, el("img", { src: tile.src, alt: tile.alt || "", decoding: "async" }), svg);
}

/** The grid. opts: overlay(tile) → an SVG element or null; starred: the starred key;
 *  onStar(key): a ★ was tapped (here or in the zoom) — the page decides and calls setStarred. */
export function imageGrid(tiles, { overlay, starred = null, onStar, starLabel = "Best" } = {}) {
  let current = starred;
  const figures = new Map();
  const node = el("div", { class: "gs-images" });
  tiles.forEach((tile, i) => {
    const f = frame(tile, overlay);
    f.querySelector("img").addEventListener("click", () => zoom(tiles, i, { overlay, onStar, starred: () => current }));
    if (tile.badge !== undefined && tile.badge !== null)
      f.append(el("span", { class: "gs-badge" + (tile.fresh ? " fresh" : "") }, tile.badge));
    if (onStar) f.append(el("button", { class: "gs-star", "aria-label": `${starLabel}: ${tile.alt || tile.badge || i + 1}`,
      onclick: () => onStar(tile.key) }, "★"));
    const fig = el("figure", { class: "gs-tile" }, f);
    figures.set(tile.key, fig);
    node.append(fig);
  });
  const setStarred = (key) => {
    current = key;
    for (const [k, fig] of figures) {
      fig.classList.toggle("starred", k === key);
      fig.querySelector(".gs-star")?.setAttribute("aria-pressed", String(k === key));
    }
    if (zoomed) showZoom();
  };
  setStarred(current);
  return { node, setStarred };
}

// ── the full-screen zoom: one per page ──
let zoomed = null;   // {tiles, at, overlay, onStar, starred}
let box = null;

function build() {
  const step = (d) => { const n = zoomed.tiles.length; zoomed.at = (zoomed.at + d + n) % n; showZoom(); };
  const star = () => { if (zoomed.onStar) zoomed.onStar(zoomed.tiles[zoomed.at].key); showZoom(); };
  box = el("div", { class: "gs-zoom", role: "dialog", "aria-label": "Picture" },
    el("div", { class: "gs-top" }, el("span", { class: "gs-label" }),
      el("button", { "data-star": "", onclick: (e) => { e.stopPropagation(); star(); } }, "★ Best"),
      el("button", { "aria-label": "Previous picture", onclick: (e) => { e.stopPropagation(); step(-1); } }, "‹"),
      el("button", { "aria-label": "Next picture", onclick: (e) => { e.stopPropagation(); step(1); } }, "›"),
      el("button", { "aria-label": "Close", onclick: closeZoom }, "✕")),
    el("div", { class: "gs-holder" }));
  document.body.append(box);
  // Capture phase, so the page's own keys (item navigation) do not fire while a picture is open.
  window.addEventListener("keydown", (e) => {
    if (!zoomed || e.metaKey || e.ctrlKey || e.altKey) return;
    const act = { ArrowLeft: () => step(-1), ArrowRight: () => step(1), Escape: closeZoom, s: star, " ": star }[e.key];
    if (act) { e.preventDefault(); e.stopImmediatePropagation(); act(); }
  }, true);
  let x0 = null;
  box.addEventListener("touchstart", (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  box.addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 60) step(dx < 0 ? 1 : -1);
  });
}

function showZoom() {
  if (!zoomed || !box) return;
  const tile = zoomed.tiles[zoomed.at];
  const f = frame(tile, overlayOn() ? zoomed.overlay : null);
  f.querySelector("img").addEventListener("click", closeZoom);
  box.querySelector(".gs-holder").replaceChildren(f);
  const name = tile.label ?? tile.alt ?? "";
  box.querySelector(".gs-label").textContent = `${name ? name + " · " : ""}${zoomed.at + 1} of ${zoomed.tiles.length}`;
  const s = box.querySelector("[data-star]");
  s.classList.toggle("hidden", !zoomed.onStar);
  s.setAttribute("aria-pressed", String(zoomed.starred && zoomed.starred() === tile.key));
}

/** Open the full-screen view at tiles[at]. Usually called by a grid tile. */
export function zoom(tiles, at = 0, { overlay, onStar, starred } = {}) {
  if (!box) build();
  zoomed = { tiles, at, overlay, onStar, starred };
  showZoom();
  box.classList.add("open");
}

export function closeZoom() {
  zoomed = null;
  box?.classList.remove("open");
}
