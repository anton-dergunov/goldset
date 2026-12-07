// goldset SDK: one ES module that every task page imports.
//
//   import * as goldset from "/lib/goldset.js";
//   const t = await goldset.open();
//   t.header();                       // back arrow, title, progress, save status, ⋯ menu
//   t.onItem((id, item, label) => render(item, label));
//   t.save(t.current, {choice: "b"}); // queued, kept on the device until the server confirms
//
// See AGENT-GUIDE.md for the cheat sheet.

const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};

// ---------- small helpers ----------------------------------------------------

/** el("button", {class: "primary", onclick: fn}, "Save") — the tiny DOM helper. */
export function el(tag, attrs, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") Object.assign(n.style, v);
    else if (k === "dataset") Object.assign(n.dataset, v);
    else if (k === "html") n.innerHTML = v;
    else if (k in n && typeof v !== "string") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    n.append(c instanceof Node ? c : String(c));
  }
  return n;
}

/** A short message at the bottom of the screen. */
export function toast(msg, ms = 2200) {
  let t = document.querySelector(".toast");
  if (!t) document.body.append(t = el("div", { class: "toast", role: "status" }));
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), ms);
}

function sha1ish(str) {           // 32-bit FNV-1a, enough to seed a shuffle
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable shuffle: the same seed always gives the same order (blind A/B/n letters). */
export function shuffle(seed, list) {
  const rnd = mulberry32(sha1ish(String(seed)));
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Warm the browser cache for the next items' media. */
export function prefetch(urls) {
  for (const u of urls || []) {
    if (!u || prefetch.seen.has(u)) continue;
    prefetch.seen.add(u);
    if (/\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(u)) { const i = new Image(); i.src = u; }
    else fetch(u, { credentials: "same-origin" }).catch(() => {});
  }
}
prefetch.seen = new Set();

/** goldset.keys({"1": fn, "ArrowRight": fn, "j": fn, " ": fn, "Escape": fn}).
 *  Ignored while typing in a field (except Escape, which also leaves the field).
 *  Returns a function that removes the bindings. */
export function keys(map) {
  const h = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (typing && e.key !== "Escape") return;
    if (typing) e.target.blur();
    const fn = map[e.key] || map[e.key.toLowerCase()] || (e.code === "Space" && map["Space"]);
    if (fn) { e.preventDefault(); fn(e); }
  };
  document.addEventListener("keydown", h);
  return () => document.removeEventListener("keydown", h);
}

/** The device, for the `client` field: iPad presents itself as MacIntel with touch. */
export function platform() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ipad";
  if (/iPhone/.test(ua)) return "iphone";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "android" : "android-tab";
  if (/Mac/.test(ua)) return "mac";
  if (/Win/.test(ua)) return "win";
  return "linux";
}
export const client = (() => {
  let id = LS.get("goldset:client");
  if (!id) { id = platform() + "-" + Math.random().toString(16).slice(2, 6); LS.set("goldset:client", id); }
  return id;
})();

export const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

async function api(path, body) {
  const opt = body === undefined ? { credentials: "same-origin" } : {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
  const r = await fetch(path, opt);
  if (!r.ok) {
    let msg = String(r.status);
    try { msg = (await r.json()).error || msg; } catch (e) {}
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return r.json();
}

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}

// ---------- the task -----------------------------------------------------------

/** Load the task this page belongs to (from the URL /t/<id>/): items, current labels,
 *  and labels still queued on this device. Falls back to the last copy when offline.
 *  open({isOpen: (id, label, item) => bool}) says which items are still to do, when "not done and not
 *  skipped" is not right for the task (e.g. a flag that waits for new data is not open yet). It
 *  decides the start position, "Next unlabelled" and N. */
export async function open(arg) {
  const opts = arg && typeof arg === "object" ? arg : {};
  let id = typeof arg === "string" ? arg : opts.id;
  id = id || decodeURIComponent((location.pathname.match(/^\/t\/([^/]+)/) || [])[1] || "");
  if (!id) throw new Error("not a task page");
  let data, labels, offline = false;
  try {
    [data, labels] = await Promise.all([api(`/api/t/${id}/items`), api(`/api/t/${id}/labels`)]);
    LS.set(`goldset:${id}:snap`, { data, labels });       // best effort; big tasks may not fit
  } catch (e) {
    if (e.status) throw e;
    const snap = LS.get(`goldset:${id}:snap`);
    if (!snap) throw new Error("offline, and this task was never opened on this device");
    ({ data, labels } = snap); offline = true;
  }
  const t = new Task(id, data, labels);
  if (typeof opts.isOpen === "function") t._isOpen = opts.isOpen;
  if (offline) t._failed = true;
  t._start();
  return t;
}

class Task {
  constructor(id, data, labels) {
    this.id = id;
    this.meta = data.task;
    this.title = data.task.title || id;
    this.order = data.order;
    this.items = {};
    for (const it of data.items) this.items[it.id] = it;
    this.index = new Map(this.order.map((x, i) => [x, i]));
    this._labels = labels || {};
    this._pending = LS.get(`goldset:${id}:pending`, []).filter((e) => this.items[e.item]);
    for (const e of this._pending) this._apply(e);
    this._sending = false;
    this._failed = false;
    this._itemFns = [];
    this._changeFns = [];
    this.current = null;
    this._shownAt = Date.now();
  }

  // --- labels ---
  _apply(e) {
    const old = this._labels[e.item];
    if (!old || !old.cts || e.cts >= old.cts) this._labels[e.item] = e;
  }
  /** The current label event of an item ({status, value, cts, …}) or null. */
  label(id) { return this._labels[id] || null; }
  /** The current value, but only when the status is done. */
  value(id) { const l = this._labels[id]; return l && l.status === "done" ? l.value : null; }
  status(id) { const l = this._labels[id]; return l ? l.status : null; }
  isDone(id) { return this.status(id) === "done"; }
  /** Still to do: not done and not skipped, unless the task passed its own isOpen to open(). */
  isOpen(id) {
    return this._isOpen ? !!this._isOpen(id, this.label(id), this.items[id]) : !this.isDone(id) && this.status(id) !== "skip";
  }
  labels() { return { ...this._labels }; }

  progress() {
    let labelled = 0;
    for (const x of this.order) if (this.isDone(x)) labelled++;
    const total = this.order.length;
    const target = this.meta.target > 0 ? this.meta.target : total;
    return { labelled, target, total, left: Math.max(0, target - labelled) };
  }

  /** The next item without an answer after `from` (wrapping around), or null. */
  nextUnlabelled(from) {
    const n = this.order.length;
    const start = from != null && this.index.has(from) ? this.index.get(from) + 1 : 0;
    for (let k = 0; k < n; k++) {
      const x = this.order[(start + k) % n];
      if (this.isOpen(x)) return x;
    }
    if (this._isOpen) return null;
    for (let k = 0; k < n; k++) {               // only skipped ones left
      const x = this.order[(start + k) % n];
      if (!this.isDone(x)) return x;
    }
    return null;
  }

  /** Save a decision. status: "done" (default), "skip", "flag" or "cleared".
   *  Local state changes at once; the event is queued and sent in the background.
   *  When a label changes rapidly (dragging, typing), debounce the call yourself. */
  save(id, value, { status = "done", ms } = {}) {
    if (!this.items[id]) throw new Error("unknown item " + id);
    const e = { item: id, status, value: value === undefined ? null : value,
                cts: new Date().toISOString(), client };
    const spent = ms !== undefined ? ms : (id === this.current ? Date.now() - this._shownAt : undefined);
    if (spent !== undefined) e.ms = Math.round(spent);
    this._apply(e);
    this._pending.push(e);
    this._persist();
    this._emitChange(id);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 250);
    return e;
  }
  clear(id) { return this.save(id, null, { status: "cleared" }); }
  skip(id, value) { return this.save(id, value ?? null, { status: "skip" }); }
  flag(id, value) { return this.save(id, value ?? null, { status: "flag" }); }

  _persist() {
    if (!LS.set(`goldset:${this.id}:pending`, this._pending)) this._storageFull = true;
  }

  /** Send queued events. Runs by itself; call it to force a retry. */
  async flush() {
    if (this._sending || !this._pending.length) { this._render(); return; }
    this._sending = true;
    this._render();
    const batch = this._pending.slice(0, 500);
    try {
      const out = await api(`/api/t/${this.id}/label`, { client, events: batch });
      this._pending = this._pending.slice(batch.length);
      this._failed = false;
      if (out.rejected && out.rejected.length) toast(`Not saved (unknown items): ${out.rejected.slice(0, 3).join(", ")}`);
    } catch (e) {
      this._failed = true;
      if (e.status === 400) {                   // rejected, not a connection problem: retrying cannot help
        this._pending = this._pending.slice(batch.length);
        toast("Not saved: " + e.message, 5000);
      } else if (e.status === 403) {
        toast("Not signed in: open the goldset link with its token once, in this app", 6000);
      }
    }
    this._persist();
    this._sending = false;
    this._render();
    if (this._pending.length) {
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this.flush(), this._failed ? 5000 : 0);
    }
  }

  /** {pending, failed, text}: what the header shows. */
  saveState() {
    const n = this._pending.length;
    if (!n) return { pending: 0, failed: false, text: "✓ saved" };
    if (this._failed || !navigator.onLine) return { pending: n, failed: true, text: `offline: ${n} kept on this device` };
    return { pending: n, failed: false, text: "saving…" };
  }

  // --- navigation ---
  /** Called with (id, item, label) whenever the current item changes. */
  onItem(fn) { this._itemFns.push(fn); if (this.current) fn(this.current, this.items[this.current], this.label(this.current)); }
  /** Called with (id, label) after every save, here or for a revisited item. */
  onChange(fn) { this._changeFns.push(fn); }
  _emitChange(id) { for (const f of this._changeFns) f(id, this.label(id)); this._render(); }

  go(id, { replace = false } = {}) {
    if (!this.items[id]) return;
    this.current = id;
    this._shownAt = Date.now();
    LS.set(`goldset:${this.id}:pos`, id);
    const hash = "#item=" + encodeURIComponent(id);
    if (location.hash !== hash) {
      if (replace) history.replaceState(null, "", hash); else history.pushState(null, "", hash);
    }
    for (const f of this._itemFns) f(id, this.items[id], this.label(id));
    this._render();
  }
  next() { const i = this.index.get(this.current); if (i < this.order.length - 1) this.go(this.order[i + 1]); }
  prev() { const i = this.index.get(this.current); if (i > 0) this.go(this.order[i - 1]); }
  /** Go to the next item without an answer; returns false when all are labelled. */
  nextOpen() {
    const x = this.nextUnlabelled(this.current);
    if (x === null || (x === this.current && (this._isOpen ? !this.isOpen(x) : this.isDone(x)))) {
      const p = this.progress();
      toast(this._isOpen ? "Nothing left to do here. ‹ goes back to the task list"
                         : `All ${p.total} items have an answer. ‹ goes back to the task list`, 4000);
      return false;
    }
    // Wrapping past the end back to an earlier gap is easy to miss, so say so.
    const from = this.index.get(this.current) ?? -1, to = this.index.get(x);
    if (to <= from) {
      const st = this.status(x);
      toast(`Back to #${to + 1}: ${st === "skip" ? "skipped earlier" : st === "flag" ? "flagged earlier" : "no answer yet"}`, 3500);
    }
    this.go(x); return true;
  }
  /** The URL of a task data file: t.url("data/a.webp"). */
  url(rel) { return `/t/${encodeURIComponent(this.id)}/${rel.replace(/^\/+/, "")}`; }
  /** The item ids that come after the current one (for prefetching). */
  upcoming(n = 3) { const i = this.index.get(this.current) ?? -1; return this.order.slice(i + 1, i + 1 + n); }

  /** Call the task's plugin.py: await t.call("search", {q}). */
  call(fn, params = {}) { return api(`/api/t/${this.id}/x/${fn}`, params); }
  /** Set the task's state on the server: active, paused, done or archived. */
  async setState(state) { const s = await api(`/api/t/${this.id}/state`, { state }); this.meta.state = s.state; this._render(); return s; }

  _fromHash() {
    const m = location.hash.match(/item=([^&]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  }
  _start() {
    const fromHash = this._fromHash();
    const last = LS.get(`goldset:${this.id}:pos`);
    let first = fromHash && this.items[fromHash] ? fromHash : null;
    if (!first) {
      const before = last && this.items[last] ? this.order[this.index.get(last) - 1] : null;
      first = this.nextUnlabelled(before ?? null) || (last && this.items[last] ? last : this.order[0]);
    }
    window.addEventListener("hashchange", () => { const x = this._fromHash(); if (x && x !== this.current) this.go(x, { replace: true }); });
    window.addEventListener("popstate", () => { const x = this._fromHash(); if (x && x !== this.current) this.go(x, { replace: true }); });
    window.addEventListener("online", () => this.flush());
    window.addEventListener("offline", () => this._render());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.flush(); else this._render(); });
    window.addEventListener("pagehide", () => this.flush());
    if (first) this.current = first;
    // onItem handlers registered after open() get the current item at once.
    if (first) history.replaceState(null, "", "#item=" + encodeURIComponent(first));
    this.flush();
  }

  // --- header ---
  /** Render the standard header at the top of <body> (or into `into`).
   *  menu: extra [{label, run}] entries for the ⋯ menu. subtitle: fn(t) → string. */
  header({ title, menu = [], into, subtitle } = {}) {
    const save = el("span", { class: "save", "aria-live": "polite" });
    const sub = el("span");
    const bar = el("progress", { max: 1, value: 0 });
    const more = el("button", { class: "more", "aria-label": "More", onclick: (e) => { e.stopPropagation(); this._menu(menu); } }, "⋯");
    const h = el("header", { class: "gs-header" },
      el("div", { class: "bar" },
        el("a", { class: "back", href: "/", "aria-label": "All tasks" }, "‹"),
        el("div", { class: "title" }, el("b", {}, title || this.title), sub),
        save, more),
      bar);
    (into || document.body).prepend(h);
    this._hdr = { save, sub, bar, subtitle };
    this._render();
    return h;
  }
  _render() {
    if (!this._hdr) return;
    const p = this.progress();
    const pos = this.current ? this.index.get(this.current) + 1 : 0;
    this._hdr.sub.textContent = this._hdr.subtitle ? this._hdr.subtitle(this) :
      `${pos} of ${p.total} · ${p.left ? p.left + " left" : "target reached"}`;
    this._hdr.bar.max = p.target || 1;
    this._hdr.bar.value = Math.min(p.labelled, p.target);
    const s = this.saveState();
    this._hdr.save.textContent = s.text;
    this._hdr.save.className = "save " + (s.failed ? "bad" : s.pending ? "" : "ok");
  }
  _menu(extra) {
    document.querySelector(".gs-menu")?.remove();
    const close = () => { m.remove(); document.removeEventListener("click", close); };
    const item = (label, run) => el("button", { onclick: () => { close(); run(); } }, label);
    const state = this.meta.state || "active";
    const m = el("div", { class: "gs-menu", role: "menu" },
      item("Next unlabelled", () => this.nextOpen()),
      item("Go to #…", () => {
        const n = prompt(`Item number (1–${this.order.length}) or id`);
        if (!n) return;
        const id = this.items[n] ? n : this.order[parseInt(n, 10) - 1];
        if (id) this.go(id); else toast("No such item");
      }),
      ...extra.map((x) => item(x.label, x.run)),
      state === "done"
        ? item("Mark task active again", () => this.setState("active").then(() => toast("Task is active")))
        : item("Mark task done", () => this.setState("done").then(() => toast("Task marked done"))),
      item("All tasks", () => { location.href = "/"; }));
    document.body.append(m);
    setTimeout(() => document.addEventListener("click", close), 0);
  }

  /** Bind the standard navigation keys: ←/→ and J/K move, N = next unlabelled. */
  navKeys(extra = {}) {
    return keys({ ArrowLeft: () => this.prev(), ArrowRight: () => this.next(),
                  k: () => this.prev(), j: () => this.next(), n: () => this.nextOpen(), ...extra });
  }
}
