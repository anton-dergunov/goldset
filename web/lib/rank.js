// goldset rank widget: a grid of small tiles (icons, thumbnails) to pick from and rank.
// Tap a tile to pick it: it moves to the front, after the earlier picks, and its badge shows
// its rank (1, 2, 3, …). Drag a pick (mouse or touch) to reorder; tap it again to unpick, and
// it returns to its place. A second list (search results) can be shown instead of the
// candidates: tapping there picks and unpicks too, without moving tiles.
//
//   import { rankGrid } from "/lib/rank.js";
//   const rg = rankGrid({ src: (key) => t.url(`data/icons/${key}.png`), glyphs: true,
//                         onChange: (ranking, how) => save(ranking) });   // how: pick, unpick, reorder
//   page.append(rg.node);
//   rg.set(candidates, ranking, { tail });  // fixed candidate order + current picks (+ a node after the grid)
//   rg.results(list);                       // show search results; rg.results(null) goes back
//   rg.ranking                              // the picks, best first
//
// Set --cell on the node or a parent for the tile size (icons ~56–76 px). `glyphs: true` draws
// black-on-white glyph images inverted in dark mode. The node is position: relative; let it or
// a parent scroll.

import { el } from "./goldset.js";

const CSS = `
.gs-rank { position: relative; display: grid; align-content: start; gap: var(--gap);
  grid-template-columns: repeat(auto-fill, minmax(var(--cell), 1fr)); }
.gs-rank > button.gs-rt { position: relative; aspect-ratio: 1; min-height: 0; padding: 0; border-radius: 12px;
  background: var(--card); border: 1px solid var(--line); display: flex; align-items: center; justify-content: center; }
.gs-rank > button.gs-rt:active { transform: none; }
.gs-rank > button.gs-rt img { width: 72%; height: 72%; pointer-events: none; user-select: none; -webkit-user-select: none;
  -webkit-touch-callout: none; }
/* Glyphs are drawn black on white: blend the white away, and invert them in dark mode. */
.gs-rank.gs-glyphs img { mix-blend-mode: multiply; }
@media (prefers-color-scheme: dark) { .gs-rank.gs-glyphs img { filter: invert(1); mix-blend-mode: screen; } }
.gs-rank > button.gs-rt.sel { border: 2px solid var(--accent); }
.gs-rank.cands > button.gs-rt.sel { touch-action: none; cursor: grab; }
.gs-rank > button.gs-rt.dragging { z-index: 5; cursor: grabbing; box-shadow: 0 8px 24px rgb(0 0 0 / .25); opacity: .95; }
.gs-rank .gs-rb { position: absolute; top: -6px; left: -6px; min-width: 22px; height: 22px; padding: 0 5px;
  border-radius: 11px; background: var(--accent); color: var(--accent-fg); font-size: 13px; font-weight: 700;
  display: none; align-items: center; justify-content: center; pointer-events: none; }
.gs-rank > button.gs-rt.sel .gs-rb { display: flex; }
.gs-rank > .gs-rank-wide { grid-column: 1 / -1; }
`;
if (!document.getElementById("gs-rank-css")) {
  document.head.append(el("style", { id: "gs-rank-css" }, CSS));
}

/** Slide each tile from where it was (`before`: key -> rect) to where it is now. */
function flip(node, before) {
  for (const b of node.children) {
    const r0 = before.get(b.dataset.key);
    if (!r0) continue;
    const r1 = b.getBoundingClientRect();
    const dx = r0.left - r1.left, dy = r0.top - r1.top;
    if (!dx && !dy) continue;
    b.style.transition = "none";
    b.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      b.style.transition = "transform .2s ease";
      b.style.transform = "";
      b.addEventListener("transitionend", () => { b.style.transition = ""; }, { once: true });
    }));
  }
}

export function rankGrid({ src, onChange = () => {}, glyphs = false, alt = () => "", empty = "Nothing matches" } = {}) {
  const node = el("div", { class: "gs-rank" + (glyphs ? " gs-glyphs" : "") });
  let base = [], ranking = [], shown = null, tail = null;
  let drag = null, suppressClickUntil = 0;

  function tile(key) {
    return el("button", { class: "gs-rt", dataset: { key }, "aria-label": alt(key) || key },
      el("img", { src: src(key), alt: "", draggable: false, decoding: "async" }),
      el("span", { class: "gs-rb" }));
  }
  function paint() {
    for (const b of node.children) {
      if (!b.dataset.key) continue;
      const k = ranking.indexOf(b.dataset.key);
      b.classList.toggle("sel", k >= 0);
      b.setAttribute("aria-pressed", String(k >= 0));
      b.lastElementChild.textContent = k >= 0 ? k + 1 : "";
    }
  }
  function render(animate = false) {
    // Candidates: the picks first, in rank order (picks from results included), then the rest
    // in their fixed order. Results keep their own order.
    const keys = shown !== null ? shown : ranking.concat(base.filter((k) => !ranking.includes(k)));
    node.classList.toggle("cands", shown === null);
    const before = new Map();
    if (animate) for (const b of node.children) if (b.dataset.key) before.set(b.dataset.key, b.getBoundingClientRect());
    node.replaceChildren(...keys.map(tile));
    if (!keys.length) node.append(el("div", { class: "gs-rank-wide muted", style: { textAlign: "center", padding: "24px 0" } },
      shown !== null ? empty : ""));
    if (shown === null && tail) { tail.classList.add("gs-rank-wide"); node.append(tail); }
    paint();
    if (animate) flip(node, before);
  }
  function toggle(key) {
    const k = ranking.indexOf(key);
    if (k >= 0) ranking.splice(k, 1); else ranking.push(key);
    if (shown === null) render(true); else paint();
    onChange(ranking.slice(), k >= 0 ? "unpick" : "pick", key);
  }

  node.addEventListener("click", (e) => {
    if (Date.now() < suppressClickUntil) return;      // the click that ends a drag
    const b = e.target.closest("button.gs-rt");
    if (b && node.contains(b)) toggle(b.dataset.key);
  });

  // Dragging a pick: it follows the pointer once it moves a few pixels; passing over another
  // pick swaps their places. Without movement it stays a tap.
  node.addEventListener("pointerdown", (e) => {
    if (shown !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
    const b = e.target.closest("button.gs-rt.sel");
    if (!b) return;
    drag = { el: b, id: e.pointerId, x0: e.clientX, y0: e.clientY, active: false, moved: false };
  });
  node.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const t = drag.el;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8) return;
      drag.active = true;
      try { t.setPointerCapture(e.pointerId); } catch (err) {}
      t.style.transition = "none";
      t.classList.add("dragging");
      const r = t.getBoundingClientRect();
      drag.grabX = drag.x0 - r.left; drag.grabY = drag.y0 - r.top;
    }
    e.preventDefault();
    // Slots come from layout (offsetLeft/Top), not the screen rect, so a tile still sliding
    // after a swap cannot trigger a swap back.
    const g0 = node.getBoundingClientRect();
    for (const s of node.querySelectorAll("button.gs-rt.sel:not(.dragging)")) {
      const left = g0.left - node.scrollLeft + s.offsetLeft, top = g0.top - node.scrollTop + s.offsetTop;
      const r = { left, top, right: left + s.offsetWidth, bottom: top + s.offsetHeight };
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) continue;
      const tiles = [...node.children];
      const before = new Map([[s.dataset.key, r]]);
      node.insertBefore(t, tiles.indexOf(t) < tiles.indexOf(s) ? s.nextSibling : s);
      flip(node, before);
      ranking = [...node.querySelectorAll("button.gs-rt.sel")].map((x) => x.dataset.key);
      paint();
      drag.moved = true;
      break;
    }
    // Keep the dragged tile under the pointer wherever its layout slot now is.
    const g = node.getBoundingClientRect();
    const x = e.clientX - g.left + node.scrollLeft - drag.grabX - t.offsetLeft;
    const y = e.clientY - g.top + node.scrollTop - drag.grabY - t.offsetTop;
    t.style.transform = `translate(${x}px, ${y}px)`;
  });
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const d = drag; drag = null;
    if (!d.active) return;                    // a plain tap: the click handler toggles
    suppressClickUntil = Date.now() + 400;
    d.el.classList.remove("dragging");
    d.el.style.transition = "transform .15s ease";
    d.el.style.transform = "";
    d.el.addEventListener("transitionend", () => { d.el.style.transition = ""; }, { once: true });
    if (d.moved) onChange(ranking.slice(), "reorder", d.el.dataset.key);
  }
  node.addEventListener("pointerup", endDrag);
  node.addEventListener("pointercancel", endDrag);

  return {
    node,
    get ranking() { return ranking.slice(); },
    /** New candidates and picks (e.g. on moving to another item). opts.tail: a node shown after the candidates. */
    set(candidates, picks = [], opts = {}) {
      base = candidates.slice(); ranking = picks.slice(); shown = null; tail = opts.tail || null; render();
    },
    /** Change the candidates or tail, keeping the picks (e.g. "More" was opened). */
    extend(candidates, opts = {}) { base = candidates.slice(); if ("tail" in opts) tail = opts.tail; if (shown === null) render(); },
    /** Replace the picks without notifying onChange. */
    setRanking(picks) { ranking = picks.slice(); if (shown === null) render(true); else paint(); },
    /** Show a list (search results) instead of the candidates; null goes back to them. */
    results(list) { shown = list ? list.slice() : null; render(); },
    get showingResults() { return shown !== null; },
  };
}
