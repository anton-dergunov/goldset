#!/usr/bin/env python3
"""goldset server: one file, Python 3.9+ standard library only.

Serves the shell PWA (web/), the shared SDK (web/lib/), each task's own page and
data ($ROOT/tasks/<id>/), and a small JSON API over append-only label logs
($ROOT/labels/<id>.jsonl, latest event per item by device time `cts` wins).

Run:  python3 server/app.py --root ./var [--host 127.0.0.1] [--port 27710] [--token SECRET]
See docs/design.md for the contract.
"""

import argparse
import hashlib
import json
import mimetypes
import os
import re
import sys
import threading
import time
import traceback
import types
from datetime import datetime, timezone
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlparse

HERE = Path(__file__).resolve().parent
DEFAULT_WEB = HERE.parent / "web"
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
FN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
STATUSES = ("done", "skip", "flag", "cleared")
STATES = ("active", "paused", "done", "archived")
MAX_BODY = 1 << 20
MAX_BATCH = 5000
COOKIE = "gt"
RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")
PUBLIC = {"/manifest.webmanifest", "/sw.js", "/health"}

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("audio/ogg", ".opus")


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def parse_time(s) -> Optional[float]:
    """Seconds since the epoch for an ISO-8601 time (with Z or an offset), else None."""
    if not isinstance(s, str) or not s:
        return None
    t = s.strip()
    if t.endswith("Z"):
        t = t[:-1] + "+00:00"
    if re.search(r"[+-]\d{4}$", t):            # +0100 -> +01:00
        t = t[:-2] + ":" + t[-2:]
    try:
        d = datetime.fromisoformat(t)
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.timestamp()


def read_jsonl(path: Path) -> List[dict]:
    out = []
    with open(str(path), encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass                          # a torn last line must not lose the rest
    return out


def write_atomic(path: Path, text: str) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(str(tmp), str(path))


def sig(path: Path) -> Optional[Tuple[int, int]]:
    try:
        st = path.stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def hashed_order(ids: List[str], salt: str, split_salt: Optional[str] = None) -> List[str]:
    """Fixed pseudo-random order: any labelled prefix is a uniform sample, and adding
    items later doesn't reshuffle the others. With split_salt, it alternates the
    test and dev halves (task-concept-retrieval's labelling_order)."""
    key = lambda i: hashlib.sha1((salt + i).encode("utf-8")).hexdigest()  # noqa: E731
    if not split_salt:
        return sorted(ids, key=key)

    def split(i: str) -> str:
        h = int(hashlib.sha1((split_salt + i).encode("utf-8")).hexdigest()[:8], 16)
        return "test" if h % 2 == 0 else "dev"
    test = sorted((i for i in ids if split(i) == "test"), key=key)
    dev = sorted((i for i in ids if split(i) == "dev"), key=key)
    out = []
    for n in range(max(len(test), len(dev))):
        out += [x[n] for x in (test, dev) if n < len(x)]
    return out


def safe_join(base: Path, rel: str) -> Optional[Path]:
    """The file `rel` under `base`, or None if it would leave `base` or isn't a file."""
    if "\x00" in rel or "\\" in rel:
        return None
    parts = [p for p in rel.split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        return None
    try:
        root = base.resolve()
        p = root.joinpath(*parts).resolve() if parts else root
        p.relative_to(root)
    except (ValueError, OSError):
        return None
    return p if p.is_file() else None


class Ctx:
    """What a plugin's handle() gets."""

    def __init__(self, task: "Task"):
        self.task_dir = task.dir
        self.items = task.items
        self.meta = task.meta
        self.latest = task.latest


class Task:
    def __init__(self, root: Path, tid: str):
        self.id = tid
        self.dir = root / "tasks" / tid
        self.labels_dir = root / "labels"
        self.log = self.labels_dir / (tid + ".jsonl")
        self.status_path = self.labels_dir / (tid + ".status.json")
        self.state_path = self.labels_dir / (tid + ".state")
        self.lock = threading.RLock()
        self.meta: dict = {}
        self.items: Dict[str, dict] = {}
        self.order: List[str] = []
        self.error: Optional[str] = None
        self._src_sig = None
        self._log_sig = None
        self._labels: Dict[str, dict] = {}
        self._keys: Dict[str, tuple] = {}
        self._seq = 0
        self._plugin = None
        self._plugin_sig = None

    # -- loading ---------------------------------------------------------
    def refresh(self) -> None:
        """Reload task.json / items.jsonl if they changed, and the log if something
        other than this server appended to it."""
        with self.lock:
            src = (sig(self.dir / "task.json"), sig(self.dir / "items.jsonl"))
            if src != self._src_sig:
                self._src_sig = src
                self._load_task()
            if sig(self.log) != self._log_sig:
                self._replay()

    def _load_task(self) -> None:
        try:
            meta = json.loads((self.dir / "task.json").read_text(encoding="utf-8"))
            if not isinstance(meta, dict):
                raise ValueError("task.json is not an object")
            items: Dict[str, dict] = {}
            ids: List[str] = []
            p = self.dir / "items.jsonl"
            for it in (read_jsonl(p) if p.exists() else []):
                iid = it.get("id") if isinstance(it, dict) else None
                if isinstance(iid, str) and iid and iid not in items:
                    items[iid] = it
                    ids.append(iid)
            if meta.get("order") == "hashed":
                ids = hashed_order(ids, str(meta.get("salt", "goldset-order-v1")), meta.get("split_salt"))
            self.meta, self.items, self.order, self.error = meta, items, ids, None
        except (OSError, ValueError) as e:
            self.meta, self.items, self.order = {"id": self.id, "title": self.id}, {}, []
            self.error = "cannot load task: %s" % e

    def _replay(self) -> None:
        self._labels, self._keys, self._seq = {}, {}, 0
        if self.log.exists():
            for ev in read_jsonl(self.log):
                if isinstance(ev, dict) and isinstance(ev.get("item"), str):
                    self._apply(ev)
        self._log_sig = sig(self.log)

    def _apply(self, ev: dict) -> None:
        self._seq += 1
        t = parse_time(ev.get("cts"))
        if t is None:
            t = parse_time(ev.get("ts")) or 0.0
        key = (t, self._seq)
        old = self._keys.get(ev["item"])
        if old is None or key > old:
            self._keys[ev["item"]] = key
            self._labels[ev["item"]] = ev

    # -- reading ---------------------------------------------------------
    def latest(self) -> Dict[str, dict]:
        with self.lock:
            return dict(self._labels)

    def state(self) -> str:
        try:
            s = self.state_path.read_text(encoding="utf-8").strip()
            if s in STATES:
                return s
        except OSError:
            pass
        s = self.meta.get("state", "active")
        return s if s in STATES else "active"

    def progress(self) -> dict:
        with self.lock:
            total = len(self.items)
            target = self.meta.get("target")
            target = target if isinstance(target, int) and target > 0 else total
            done = {i for i, ev in self._labels.items() if i in self.items and ev.get("status") == "done"}
            out = {"labelled": len(done), "target": target, "total": total}
            by = self.meta.get("progress_by")
            if by:
                targets = self.meta.get("targets") or {}
                groups: Dict[str, dict] = {}
                for iid, it in self.items.items():
                    g = groups.setdefault(str(it.get(by)), {"labelled": 0, "total": 0})
                    g["total"] += 1
                    g["labelled"] += iid in done
                for k, g in groups.items():
                    g["target"] = targets.get(k, g["total"])
                out["by"] = groups
            return out

    def summary(self) -> dict:
        prog = self.progress()
        state = self.state()
        out = {"id": self.id, "title": self.meta.get("title", self.id),
               "description": self.meta.get("description", ""),
               "state": state, "complete": prog["labelled"] >= prog["target"] > 0, **prog}
        if self.error:
            out["error"] = self.error
        return out

    # -- writing ---------------------------------------------------------
    def _write_status(self) -> None:
        s = self.progress()
        s["state"] = self.state()
        s["updated"] = now_iso()
        write_atomic(self.status_path, json.dumps(s, ensure_ascii=False) + "\n")

    def append(self, events: List[dict], client: str = "") -> dict:
        """Validate and append events. Malformed ones fail the whole batch (ValueError);
        events for items this task doesn't have are rejected one by one."""
        ts = now_iso()
        recs, rejected = [], []
        for e in events:
            if not isinstance(e, dict):
                raise ValueError("an event must be an object")
            item, status = e.get("item"), e.get("status")
            if not isinstance(item, str) or not item:
                raise ValueError("event without item")
            if status not in STATUSES:
                raise ValueError("bad status: %r" % (status,))
            cts = e.get("cts") or ts
            if parse_time(cts) is None:
                raise ValueError("bad cts: %r" % (cts,))
            if item not in self.items:
                rejected.append(item)
                continue
            rec = {"item": item, "status": status, "value": e.get("value"), "cts": cts, "ts": ts,
                   "client": str(e.get("client") or client)[:60]}
            if isinstance(e.get("ms"), (int, float)) and e["ms"] >= 0:
                rec["ms"] = int(e["ms"])
            recs.append(rec)
        with self.lock:
            self.refresh()
            if recs:
                self.labels_dir.mkdir(parents=True, exist_ok=True)
                with open(str(self.log), "a", encoding="utf-8") as f:
                    for rec in recs:
                        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                for rec in recs:
                    self._apply(rec)
                self._log_sig = sig(self.log)
                self._write_status()
        return {"accepted": len(recs), "rejected": rejected, "progress": self.progress()}

    def set_state(self, state: str) -> None:
        if state not in STATES:
            raise ValueError("bad state")
        with self.lock:
            self.labels_dir.mkdir(parents=True, exist_ok=True)
            write_atomic(self.state_path, state + "\n")
            self._write_status()

    # -- plugin ----------------------------------------------------------
    def call(self, fn: str, params: dict) -> dict:
        path = self.dir / "plugin.py"
        with self.lock:
            s = sig(path)
            if s is None:
                raise LookupError("this task has no plugin")
            if s != self._plugin_sig:
                name = "goldset_plugin_%s_%d" % (re.sub(r"\W", "_", self.id), s[0])
                # Compiled from source each time: a cached .pyc keys on whole seconds and
                # size, so a quick edit of the same length would be missed.
                mod = types.ModuleType(name)
                mod.__file__ = str(path)
                sys.modules[name] = mod       # dataclasses and pickling look a module up here
                exec(compile(path.read_text(encoding="utf-8"), str(path), "exec"), mod.__dict__)
                self._plugin, self._plugin_sig = mod, s
            mod = self._plugin
        return mod.handle(fn, params, Ctx(self))


class Registry:
    def __init__(self, root: Path):
        self.root = root
        self.lock = threading.Lock()
        self.tasks: Dict[str, Task] = {}

    def get(self, tid: str) -> Optional[Task]:
        if not ID_RE.match(tid) or not (self.root / "tasks" / tid / "task.json").is_file():
            return None
        with self.lock:
            t = self.tasks.get(tid)
            if t is None:
                t = self.tasks[tid] = Task(self.root, tid)
        t.refresh()
        return t

    def scan(self) -> List[Task]:
        d = self.root / "tasks"
        ids = sorted(p.name for p in d.iterdir() if p.is_dir()) if d.is_dir() else []
        found = [t for t in (self.get(i) for i in ids) if t]
        with self.lock:
            for gone in set(self.tasks) - {t.id for t in found}:
                del self.tasks[gone]
        return found


class Handler(BaseHTTPRequestHandler):
    registry: Registry = None  # type: ignore
    web: Path = DEFAULT_WEB
    token: Optional[str] = None
    quiet = True
    server_version = "goldset"

    def log_message(self, fmt, *args):
        if not self.quiet:
            sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    # -- responses -------------------------------------------------------
    def _send(self, code: int, body: bytes, ctype: str, extra: Optional[dict] = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, obj, code: int = 200):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8", {"Cache-Control": "no-store"})

    def _text(self, code: int, msg: str):
        self._send(code, msg.encode("utf-8"), "text/plain; charset=utf-8", {"Cache-Control": "no-store"})

    def _ctype(self, path: Path) -> str:
        ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/json", "application/manifest+json"):
            ctype += "; charset=utf-8"
        return ctype

    def _file(self, path: Optional[Path], cache: str, extra: Optional[dict] = None):
        """A whole file, with an ETag so `no-cache` costs a 304 rather than the body."""
        if path is None:
            return self._text(404, "not found")
        st = path.stat()
        etag = '"%x-%x"' % (st.st_mtime_ns, st.st_size)
        headers = {"Cache-Control": cache, "ETag": etag, **(extra or {})}
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            for k, v in headers.items():
                self.send_header(k, v)
            self.end_headers()
            return
        self._send(200, path.read_bytes(), self._ctype(path), headers)

    def _ranged(self, path: Optional[Path]):
        """A data file, honouring a single HTTP Range (Safari needs it for media)."""
        if path is None:
            return self._text(404, "not found")
        size = path.stat().st_size
        start, end = 0, size - 1
        m = RANGE_RE.match(self.headers.get("Range", "").strip())
        partial = bool(m and (m.group(1) or m.group(2)))
        if partial:
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            end = min(end, size - 1)
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        self.send_response(206 if partial else 200)
        if partial:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.send_header("Content-Type", self._ctype(path))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        self.end_headers()
        if self.command == "HEAD":
            return
        with path.open("rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                block = f.read(min(1 << 16, left))
                if not block:
                    break
                try:
                    self.wfile.write(block)
                except (BrokenPipeError, ConnectionResetError):
                    return
                left -= len(block)

    # -- auth ------------------------------------------------------------
    def _authorized(self, qs) -> bool:
        if not self.token:
            return True
        jar = cookies.SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except cookies.CookieError:
            pass
        return (COOKIE in jar and jar[COOKIE].value == self.token) or qs.get("token", [""])[0] == self.token

    def _cookie(self, qs) -> dict:
        if self.token and qs.get("token", [""])[0] == self.token:
            return {"Set-Cookie": "%s=%s; Max-Age=31536000; Path=/; HttpOnly; SameSite=Strict"
                    % (COOKIE, self.token)}
        return {}

    # -- routing ---------------------------------------------------------
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        url = urlparse(self.path)
        path, qs = unquote(url.path), parse_qs(url.query)
        try:
            if path == "/health":
                return self._json({"ok": True})
            if path in PUBLIC or path.startswith("/icons/"):
                cache = "no-cache" if path.endswith((".js", ".webmanifest")) else "public, max-age=86400"
                return self._file(safe_join(self.web, path), cache)
            if not self._authorized(qs):
                return self._text(403, "forbidden: open /?token=… once on this device")
            if path in ("/", "/index.html"):
                return self._file(self.web / "index.html", "no-cache", self._cookie(qs))
            if path.startswith("/lib/"):
                return self._file(safe_join(self.web / "lib", path[5:]), "no-cache")
            if path == "/api/tasks":
                return self._json([t.summary() for t in self.registry.scan()])
            parts = path.split("/")
            if len(parts) >= 3 and parts[1] == "t":
                return self._task_get(parts[2], "/".join(parts[3:]), path, qs)
            if len(parts) >= 5 and parts[1] == "api" and parts[2] == "t":
                return self._api_get(parts[3], "/".join(parts[4:]), qs)
            return self._text(404, "not found")
        except (BrokenPipeError, ConnectionResetError):
            pass
        except ValueError as e:
            return self._json({"error": str(e)}, 400)

    def _task_get(self, tid: str, rest: str, path: str, qs):
        task = self.registry.get(tid)
        if task is None:
            return self._text(404, "no such task")
        if rest == "" and not path.endswith("/"):
            self.send_response(301)
            self.send_header("Location", "/t/%s/%s" % (tid, ("?" + urlparse(self.path).query) if qs else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if rest in ("", "index.html"):
            return self._file(safe_join(task.dir / "ui", "index.html"), "no-cache", self._cookie(qs))
        if rest.startswith("ui/"):
            return self._file(safe_join(task.dir / "ui", rest[3:]), "no-cache")
        if rest.startswith("data/"):
            return self._ranged(safe_join(task.dir / "data", rest[5:]))
        return self._text(404, "not found")

    def _api_get(self, tid: str, rest: str, qs):
        task = self.registry.get(tid)
        if task is None:
            return self._json({"error": "no such task"}, 404)
        if rest == "items":
            order = task.order
            off = int(qs.get("offset", ["0"])[0] or 0)
            lim = qs.get("limit", [""])[0]
            ids = order[off:off + int(lim)] if lim else order[off:]
            meta = dict(task.meta, state=task.state())
            return self._json({"task": meta, "order": order, "offset": off,
                               "items": [task.items[i] for i in ids], "progress": task.progress(),
                               **({"error": task.error} if task.error else {})})
        if rest == "labels":
            return self._json(task.latest())
        return self._json({"error": "not found"}, 404)

    def do_POST(self):
        url = urlparse(self.path)
        path, qs = unquote(url.path), parse_qs(url.query)
        if not self._authorized(qs):
            return self._json({"error": "forbidden"}, 403)
        parts = path.split("/")
        if not (len(parts) >= 5 and parts[1] == "api" and parts[2] == "t"):
            return self._json({"error": "not found"}, 404)
        task = self.registry.get(parts[3])
        if task is None:
            return self._json({"error": "no such task"}, 404)
        rest = "/".join(parts[4:])
        try:
            n = int(self.headers.get("Content-Length", "0") or 0)
            if n > MAX_BODY:
                # Read what was sent (up to a bound) before answering, or the client gets a
                # broken pipe instead of the 413; then drop the connection.
                left = min(n, 16 * MAX_BODY)
                while left > 0:
                    chunk = self.rfile.read(min(1 << 16, left))
                    if not chunk:
                        break
                    left -= len(chunk)
                self.close_connection = True
                return self._json({"error": "body too large"}, 413)
            body = json.loads(self.rfile.read(n).decode("utf-8") or "{}") if n else {}
            if rest == "label":
                if isinstance(body, list):
                    events, client = body, ""
                elif isinstance(body, dict) and "events" in body:
                    events, client = body["events"], str(body.get("client", ""))
                else:
                    events, client = [body], ""
                if not isinstance(events, list) or len(events) > MAX_BATCH:
                    raise ValueError("events must be a list of at most %d" % MAX_BATCH)
                return self._json(task.append(events, client))
            if rest == "state":
                task.set_state(body.get("state") if isinstance(body, dict) else None)
                return self._json(task.summary())
            if rest.startswith("x/") and FN_RE.match(rest[2:]):
                params = body if isinstance(body, dict) else {"body": body}
                return self._json(task.call(rest[2:], params))
            return self._json({"error": "not found"}, 404)
        except LookupError as e:
            return self._json({"error": str(e)}, 404)
        except (ValueError, TypeError) as e:
            return self._json({"error": str(e)}, 400)
        except Exception as e:  # a plugin bug must not take the server down
            traceback.print_exc()
            return self._json({"error": "%s: %s" % (type(e).__name__, e)}, 500)


def make_server(root: Path, host: str, port: int, token: Optional[str] = None,
                web: Path = DEFAULT_WEB, quiet: bool = True) -> ThreadingHTTPServer:
    (root / "tasks").mkdir(parents=True, exist_ok=True)
    (root / "labels").mkdir(parents=True, exist_ok=True)
    handler = type("GoldsetHandler", (Handler,), {
        "registry": Registry(root), "web": web, "token": token or None, "quiet": quiet})
    srv = ThreadingHTTPServer((host, port), handler)
    srv.daemon_threads = True
    return srv


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", type=Path, default=Path(os.environ.get("GOLDSET_ROOT", "./var")),
                    help="holds tasks/ and labels/ (default ./var, or $GOLDSET_ROOT)")
    ap.add_argument("--host", default=os.environ.get("GOLDSET_HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("GOLDSET_PORT", "27710")))
    ap.add_argument("--web", type=Path, default=DEFAULT_WEB)
    ap.add_argument("--token", default=os.environ.get("GOLDSET_TOKEN") or None,
                    help="optional; require ?token=… once per device (or $GOLDSET_TOKEN)")
    ap.add_argument("--verbose", action="store_true", help="log every request")
    args = ap.parse_args()
    srv = make_server(args.root, args.host, args.port, args.token, args.web, quiet=not args.verbose)
    for t in srv.RequestHandlerClass.registry.scan():
        s = t.summary()
        print("  %-32s %5d / %-5d %s" % (t.id, s["labelled"], s["target"], s["state"]))
    print("goldset on http://%s:%d/  (root %s%s)" % (args.host, args.port, args.root,
                                                    ", token on" if args.token else ""), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
