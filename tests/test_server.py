"""Tests for server/app.py. Run from the repo root: python3 -m unittest"""

import json
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
import app  # noqa: E402


def make_task(root: Path, tid: str, items, meta=None, plugin=None, data=None):
    d = root / "tasks" / tid
    (d / "ui").mkdir(parents=True, exist_ok=True)
    (d / "task.json").write_text(json.dumps({"id": tid, "title": tid.title(), **(meta or {})}))
    (d / "items.jsonl").write_text("".join(json.dumps(i) + "\n" for i in items))
    (d / "ui" / "index.html").write_text("<!doctype html><title>%s</title>" % tid)
    if plugin:
        (d / "plugin.py").write_text(plugin)
    for rel, body in (data or {}).items():
        p = d / "data" / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(body)
    return d


class ServerCase(unittest.TestCase):
    token = None

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="goldset-test-"))
        self.root = self.tmp / "root"
        self.web = self.tmp / "web"
        (self.web / "lib").mkdir(parents=True)
        (self.web / "icons").mkdir()
        (self.web / "index.html").write_text("<!doctype html><title>shell</title>")
        (self.web / "lib" / "goldset.js").write_text("export const x = 1;")
        (self.web / "manifest.webmanifest").write_text("{}")
        (self.tmp / "secret.txt").write_text("secret")
        self.srv = app.make_server(self.root, "127.0.0.1", 0, self.token, self.web)
        self.base = "http://127.0.0.1:%d" % self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        shutil.rmtree(self.tmp)

    def req(self, path, body=None, headers=None, raw=False):
        data = None if body is None else json.dumps(body).encode()
        r = urllib.request.Request(self.base + path, data=data, headers=headers or {},
                                   method="POST" if body is not None else "GET")
        if body is not None:
            r.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(r) as resp:
                b = resp.read()
                return resp.status, (b if raw else json.loads(b or b"null")), resp.headers
        except urllib.error.HTTPError as e:
            b = e.read()
            e.close()
            try:
                return e.code, (b if raw else json.loads(b)), e.headers
            except ValueError:
                return e.code, b, e.headers


class StoreTest(ServerCase):
    def setUp(self):
        super().setUp()
        make_task(self.root, "demo", [{"id": "a"}, {"id": "b"}, {"id": "c"}], {"target": 2})

    def label(self, item, status="done", cts=None, value=None):
        ev = {"item": item, "status": status, "value": value}
        if cts:
            ev["cts"] = cts
        return self.req("/api/t/demo/label", ev)

    def test_latest_wins_and_progress(self):
        self.label("a", value=1, cts="2026-12-08T10:00:00.000Z")
        self.label("a", value=2, cts="2026-12-08T10:00:01.000Z")
        code, labels, _ = self.req("/api/t/demo/labels")
        self.assertEqual(labels["a"]["value"], 2)
        code, tasks, _ = self.req("/api/tasks")
        t = tasks[0]
        self.assertEqual((t["labelled"], t["target"], t["total"]), (1, 2, 3))
        self.assertFalse(t["complete"])
        self.label("b")
        status = json.loads((self.root / "labels" / "demo.status.json").read_text())
        self.assertEqual((status["labelled"], status["target"], status["total"]), (2, 2, 3))
        self.assertTrue(self.req("/api/tasks")[1][0]["complete"])

    def test_out_of_order_cts(self):
        # An offline device flushes an older decision after a newer one arrived.
        self.label("a", value="new", cts="2026-12-08T10:05:00Z")
        self.label("a", value="old", cts="2026-12-08T10:00:00Z")
        self.assertEqual(self.req("/api/t/demo/labels")[1]["a"]["value"], "new")
        # Both are in the log: nothing is ever rewritten.
        lines = (self.root / "labels" / "demo.jsonl").read_text().splitlines()
        self.assertEqual(len(lines), 2)

    def test_offsets_compare_as_times(self):
        self.label("a", value="later", cts="2026-12-08T10:30:00+01:00")   # 09:30Z
        self.label("a", value="earlier", cts="2026-12-08T09:00:00Z")
        self.assertEqual(self.req("/api/t/demo/labels")[1]["a"]["value"], "later")

    def test_cleared(self):
        self.label("a", cts="2026-12-08T10:00:00Z")
        self.label("a", status="cleared", cts="2026-12-08T10:01:00Z")
        self.assertEqual(self.req("/api/t/demo/labels")[1]["a"]["status"], "cleared")
        self.assertEqual(self.req("/api/tasks")[1][0]["labelled"], 0)

    def test_batch_and_rejects(self):
        code, out, _ = self.req("/api/t/demo/label", {"client": "ipad-1", "events": [
            {"item": "a", "status": "done", "value": 1, "cts": "2026-12-08T10:00:00Z", "ms": 1200},
            {"item": "zzz", "status": "done", "cts": "2026-12-08T10:00:00Z"},
            {"item": "b", "status": "skip", "cts": "2026-12-08T10:00:01Z"}]})
        self.assertEqual(code, 200)
        self.assertEqual((out["accepted"], out["rejected"]), (2, ["zzz"]))
        ev = self.req("/api/t/demo/labels")[1]["a"]
        self.assertEqual((ev["client"], ev["ms"]), ("ipad-1", 1200))
        self.assertIn("ts", ev)

    def test_bad_events(self):
        self.assertEqual(self.label("a", status="maybe")[0], 400)
        self.assertEqual(self.label("a", cts="yesterday")[0], 400)
        self.assertEqual(self.req("/api/t/demo/label", {"events": [{"status": "done"}]})[0], 400)
        self.assertFalse((self.root / "labels" / "demo.jsonl").exists())

    def test_replay_on_restart_and_external_append(self):
        self.label("a", value=1, cts="2026-12-08T10:00:00Z")
        # Something else (a converter) appends to the log; the server picks it up.
        with open(self.root / "labels" / "demo.jsonl", "a") as f:
            f.write(json.dumps({"item": "b", "status": "done", "value": 9,
                                "cts": "2026-12-08T09:00:00Z", "ts": "x"}) + "\n")
            f.write("{torn line\n")
        labels = self.req("/api/t/demo/labels")[1]
        self.assertEqual(labels["b"]["value"], 9)
        fresh = app.Task(self.root, "demo")
        fresh.refresh()
        self.assertEqual(set(fresh.latest()), {"a", "b"})

    def test_items_order_and_paging(self):
        make_task(self.root, "h", [{"id": str(i)} for i in range(20)], {"order": "hashed"})
        code, out, _ = self.req("/api/t/h/items")
        self.assertEqual(sorted(out["order"], key=int), [str(i) for i in range(20)])
        self.assertNotEqual(out["order"], [str(i) for i in range(20)])
        code, page, _ = self.req("/api/t/h/items?offset=5&limit=3")
        self.assertEqual([i["id"] for i in page["items"]], out["order"][5:8])
        # Adding items doesn't reorder the existing ones.
        make_task(self.root, "h", [{"id": str(i)} for i in range(25)], {"order": "hashed"})
        time.sleep(0.01)
        order2 = self.req("/api/t/h/items")[1]["order"]
        self.assertEqual([i for i in order2 if int(i) < 20], out["order"])

    def test_tcr_split_order(self):
        ids = ["t%d" % i for i in range(10)]
        a = app.hashed_order(ids, "labeller-order-v1", "split-v1")
        self.assertEqual(sorted(a), sorted(ids))

    def test_state_override(self):
        code, out, _ = self.req("/api/t/demo/state", {"state": "done"})
        self.assertEqual(out["state"], "done")
        self.assertEqual((self.root / "labels" / "demo.state").read_text().strip(), "done")
        self.assertEqual(self.req("/api/tasks")[1][0]["state"], "done")
        self.assertEqual(self.req("/api/t/demo/state", {"state": "gone"})[0], 400)

    def test_progress_by(self):
        make_task(self.root, "p", [{"id": "1", "ds": "x"}, {"id": "2", "ds": "x"}, {"id": "3", "ds": "y"}],
                  {"progress_by": "ds", "targets": {"x": 1}})
        self.req("/api/t/p/label", {"item": "1", "status": "done"})
        by = self.req("/api/tasks")[1][1]["by"]
        self.assertEqual(by["x"], {"labelled": 1, "total": 2, "target": 1})
        self.assertEqual(by["y"], {"labelled": 0, "total": 1, "target": 1})

    def test_task_rescan(self):
        self.assertEqual(len(self.req("/api/tasks")[1]), 1)
        make_task(self.root, "second", [{"id": "x"}])
        self.assertEqual([t["id"] for t in self.req("/api/tasks")[1]], ["demo", "second"])
        shutil.rmtree(self.root / "tasks" / "second")
        self.assertEqual(len(self.req("/api/tasks")[1]), 1)

    def test_body_cap(self):
        code, _, _ = self.req("/api/t/demo/label", {"item": "a", "status": "done", "value": "x" * (1 << 20)})
        self.assertEqual(code, 413)


class FilesTest(ServerCase):
    def setUp(self):
        super().setUp()
        self.blob = bytes(range(256)) * 4
        make_task(self.root, "media", [{"id": "1"}], data={"clip.m4a": self.blob, "a/b.txt": b"hi"})

    def test_pages(self):
        self.assertEqual(self.req("/", raw=True)[0], 200)
        code, body, h = self.req("/t/media/", raw=True)
        self.assertEqual(code, 200)
        self.assertIn(b"<title>media", body)
        self.assertEqual(h["Cache-Control"], "no-cache")
        self.assertEqual(self.req("/t/nope/", raw=True)[0], 404)
        code, _, h = self.req("/lib/goldset.js", raw=True)
        self.assertTrue(h["Content-Type"].startswith("text/javascript"))
        code, _, _ = self.req("/lib/goldset.js", headers={"If-None-Match": h["ETag"]}, raw=True)
        self.assertEqual(code, 304)
        self.assertEqual(self.req("/health")[1], {"ok": True})

    def test_path_safety(self):
        for p in ["/t/media/data/../task.json", "/t/media/data/%2e%2e/task.json",
                  "/t/media/data/..%2f..%2f..%2fsecret.txt", "/lib/../../secret.txt",
                  "/lib/%2e%2e/%2e%2e/secret.txt", "/t/media/ui/../../../secret.txt",
                  "/t/..%2f..%2fsecret.txt/", "/icons/../../secret.txt"]:
            code, body, _ = self.req(p, raw=True)
            self.assertIn(code, (403, 404), p)
            self.assertNotIn(b"secret", body, p)
        (self.root / "tasks" / "media" / "data" / "link").symlink_to(self.tmp / "secret.txt")
        self.assertEqual(self.req("/t/media/data/link", raw=True)[0], 404)
        self.assertEqual(self.req("/t/media/data/a/b.txt", raw=True)[1], b"hi")

    def test_range(self):
        code, body, h = self.req("/t/media/data/clip.m4a", raw=True)
        self.assertEqual((code, body, h["Accept-Ranges"]), (200, self.blob, "bytes"))
        self.assertIn("immutable", h["Cache-Control"])
        code, body, h = self.req("/t/media/data/clip.m4a", headers={"Range": "bytes=10-19"}, raw=True)
        self.assertEqual((code, body, h["Content-Range"]), (206, self.blob[10:20], "bytes 10-19/1024"))
        code, body, h = self.req("/t/media/data/clip.m4a", headers={"Range": "bytes=1000-"}, raw=True)
        self.assertEqual(body, self.blob[1000:])
        code, body, h = self.req("/t/media/data/clip.m4a", headers={"Range": "bytes=-4"}, raw=True)
        self.assertEqual((code, body), (206, self.blob[-4:]))
        code, _, h = self.req("/t/media/data/clip.m4a", headers={"Range": "bytes=5000-"}, raw=True)
        self.assertEqual((code, h["Content-Range"]), (416, "bytes */1024"))


PLUGIN = '''
def handle(fn, params, ctx):
    if fn == "echo":
        return {"v": VERSION, "n": len(ctx.items), "q": params.get("q"), "labelled": len(ctx.latest())}
    if fn == "boom":
        raise RuntimeError("kaput")
    raise ValueError("unknown fn")
'''


class PluginTest(ServerCase):
    def test_call_and_reload(self):
        d = make_task(self.root, "plug", [{"id": "1"}, {"id": "2"}], plugin="VERSION = 1\n" + PLUGIN)
        code, out, _ = self.req("/api/t/plug/x/echo", {"q": "hi"})
        self.assertEqual((code, out), (200, {"v": 1, "n": 2, "q": "hi", "labelled": 0}))
        time.sleep(0.01)
        (d / "plugin.py").write_text("VERSION = 2\n" + PLUGIN)
        self.assertEqual(self.req("/api/t/plug/x/echo", {})[1]["v"], 2)
        self.assertEqual(self.req("/api/t/plug/x/other", {})[0], 400)
        self.assertEqual(self.req("/api/t/plug/x/boom", {})[0], 500)
        self.assertEqual(self.req("/api/t/plug/x/bad-name", {})[0], 404)

    def test_no_plugin(self):
        make_task(self.root, "plain", [{"id": "1"}])
        self.assertEqual(self.req("/api/t/plain/x/echo", {})[0], 404)


class TokenTest(ServerCase):
    token = "s3cret"

    def test_token_cookie(self):
        make_task(self.root, "demo", [{"id": "a"}])
        self.assertEqual(self.req("/api/tasks")[0], 403)
        self.assertEqual(self.req("/api/t/demo/label", {"item": "a", "status": "done"})[0], 403)
        # The manifest and health stay public (the manifest is fetched without cookies).
        self.assertEqual(self.req("/manifest.webmanifest", raw=True)[0], 200)
        code, _, h = self.req("/?token=s3cret", raw=True)
        cookie = h["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Strict", cookie)
        jar = cookie.split(";")[0]
        self.assertEqual(self.req("/api/tasks", headers={"Cookie": jar})[0], 200)
        self.assertEqual(self.req("/api/tasks", headers={"Cookie": "gt=wrong"})[0], 403)


if __name__ == "__main__":
    unittest.main()
