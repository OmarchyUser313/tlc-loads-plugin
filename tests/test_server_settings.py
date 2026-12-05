import json
import os
import sys
import stat
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "plugin" / "lib"))
import dispatch_core as core  # noqa: E402
import server_settings as ss  # noqa: E402


class ServerSettingsTests(unittest.TestCase):
    def test_origin_matrix_and_ipv6(self):
        self.assertEqual(ss.normalize("https://tlcloads.com"), "https://tlcloads.com")
        self.assertEqual(ss.normalize("https://EXAMPLE.test/"), "https://example.test")
        self.assertEqual(ss.normalize("https://example.test:443"), "https://example.test")
        self.assertEqual(ss.normalize("https://example.test:8443"), "https://example.test:8443")
        self.assertEqual(ss.normalize("https://[::1]:8443"), "https://[::1]:8443")
        self.assertEqual(ss.normalize("https://[2001:db8::1]"), "https://[2001:db8::1]")
        for raw in [
            "http://localhost", "http://127.0.0.1", "http://10.0.2.2",
            "https://user:pass@example.test", "https://example.test/x",
            "https://example.test?x=1", "https://example.test#x",
            "https://example.test:0", "https://example.test:99999",
            "https://example.test:0443", "https://example.test.", "https://.example.test",
            "https://example..test", "https://", "javascript:alert(1)",
            "file:///tmp/x", "data:text/plain,x", "",
        ]:
            self.assertEqual(ss.normalize(raw), "", raw)

    def test_debug_cleartext_only_loopback(self):
        self.assertEqual(ss.normalize("http://localhost", True), "http://localhost")
        self.assertEqual(ss.normalize("http://127.0.0.1", True), "http://127.0.0.1")
        self.assertEqual(ss.normalize("http://[::1]", True), "http://[::1]")
        self.assertEqual(ss.normalize("http://192.168.1.2", True), "")
        self.assertEqual(ss.normalize("http://example.test", True), "")

    def test_server_json_atomic_0600_and_reset(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "trackwell" / "server.json"
            self.assertEqual(ss.load_server_url(path), ss.DEFAULT_SERVER_URL)
            self.assertTrue(ss.save_server_url("https://custom.example/", path))
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            self.assertEqual(json.loads(path.read_text())["baseUrl"], "https://custom.example")
            self.assertEqual(ss.load_server_url(path), "https://custom.example")
            self.assertEqual(ss.reset_server_url(path), ss.DEFAULT_SERVER_URL)
            self.assertFalse(path.exists())
            self.assertFalse(ss.save_server_url("http://example.test", path))

    def test_version_url_is_selected_origin_only(self):
        self.assertEqual(ss.version_url("https://custom.example"),
                         "https://custom.example/app/version.json")
        self.assertEqual(ss.version_url("http://localhost"), "")

    def test_redirect_handler_blocks_3xx(self):
        handler = core._NoRedirect()
        self.assertIsNone(handler.redirect_request(None, None, 302, "Found", {}, "https://evil.test/"))

    def test_clear_cache_removes_board_and_route_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "posts.json").write_text("{}")
            (root / "route-cache.json").write_text("{}")
            core.clear_server_cache(root)
            self.assertFalse((root / "posts.json").exists())
            self.assertFalse((root / "route-cache.json").exists())

    def test_escrow_exact_tuple(self):
        self.assertTrue(core.escrow_is_live("btc_live", True, False))
        for state, live, mock in [
            ("not_live", True, False), ("btc_live", None, False),
            ("btc_live", True, None), ("btc_live", True, True),
            ("BTC_LIVE", True, False), ("btc_live", "true", False),
        ]:
            self.assertFalse(core.escrow_is_live(state, live, mock))

    def test_custom_origin_is_used_for_posts_config_and_empty_board(self):
        seen = []

        class Response:
            def __init__(self, payload):
                self.payload = payload

            def read(self, limit=-1):
                return self.payload[:limit]

        def opener(request, timeout=0):
            seen.append(request.full_url)
            if "/api/posts" in request.full_url:
                return Response(json.dumps({"ok": True, "posts": []}).encode())
            return Response(json.dumps({"ok": True}).encode())

        with tempfile.TemporaryDirectory() as tmp:
            result = core.load_board(cache_dir=tmp, opener=opener,
                                     server_url="https://custom.example")
        self.assertTrue(result["ok"])
        self.assertEqual(result["posts"], [])
        self.assertTrue(seen)
        self.assertTrue(all(url.startswith("https://custom.example/api/") for url in seen))
        self.assertFalse(any("tlcloads.com" in url for url in seen))
