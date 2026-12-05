#!/usr/bin/env python3
"""Automated checks for the TLC Loads dispatch plugin."""

from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from urllib.error import URLError

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "plugin" / "lib"))
import dispatch_core as core  # noqa: E402


BASE_LOAD = {
    "id": 333,
    "origin": "Chicago, IL",
    "dest": "Laredo, TX",
    "pickup": "2026-12-02",
    "equip": "Power Only",
    "weight": 42000,
    "rate": 0,
    "rateNote": "Rate not shown",
    "company": "One Way Trailers",
    "boardPoster": "One Way Trailers",
    "notes": "Power Only, 53 ft",
    "brokerPhone": "555-0100",
    "brokerEmail": "ops@example.com",
    "sourceRef": "123LB 12/01 pull",
}


class PacketTests(unittest.TestCase):
    def test_non_chr_packet_contract_and_permissions(self):
        with tempfile.TemporaryDirectory() as tmp:
            request = {
                "action": "dispatch_initiate",
                "load": BASE_LOAD,
                "operatorChrConfirmed": False,
                "operatorReviewConfirmed": True,
                "operatorNotes": "reviewed on the board",
            }
            packet, path = core.write_packet(request, queue_dir=tmp)
            required = {
                "schemaVersion", "packetId", "createdAtUtc", "action", "status",
                "loadId", "origin", "destination", "pickupDate", "equipment",
                "rateDisplay", "ratePromised", "outboundSent", "brokerCompany",
                "boardPoster", "sourceRef", "chrDetected", "chrMatches",
                "operatorChrConfirmed", "requiredApprover", "operatorNotes",
            }
            self.assertTrue(required.issubset(packet.keys()))
            self.assertEqual(packet["requiredApprover"], "burnie")
            self.assertEqual(packet["status"], "ready_for_review")
            self.assertFalse(packet["ratePromised"])
            self.assertFalse(packet["outboundSent"])
            self.assertEqual(stat.S_IMODE(os.stat(tmp).st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
            self.assertTrue(path.exists())

    def test_chr_match_in_each_inspected_field(self):
        for field in ("company", "boardPoster", "notes", "brokerEmail", "sourceRef"):
            with self.subTest(field=field):
                load = dict(BASE_LOAD)
                load[field] = "C.H. Robinson"
                matches = core.chr_matches(load)
                self.assertIn(field, matches)
                packet = core.build_packet(
                    load,
                    "book_load",
                    operator_chr_confirmed=False,
                    operator_review_confirmed=True,
                )
                self.assertTrue(packet["chrDetected"])
                self.assertEqual(packet["requiredApprover"], "nicholas")

    def test_manual_chr_confirmation_routes_to_nicholas(self):
        packet = core.build_packet(
            BASE_LOAD,
            "dispatch_initiate",
            operator_chr_confirmed=True,
            operator_review_confirmed=True,
        )
        self.assertFalse(packet["chrDetected"])
        self.assertTrue(packet["operatorChrConfirmed"])
        self.assertEqual(packet["requiredApprover"], "nicholas")

    def test_unconfirmed_write_is_blocked(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(core.PacketRejected):
                core.write_packet(
                    {
                        "action": "book_load",
                        "load": BASE_LOAD,
                        "operatorReviewConfirmed": False,
                    },
                    queue_dir=tmp,
                )
            self.assertEqual(list(Path(tmp).glob("*.json")), [])

    def test_cache_rejects_symlink_and_oversized_without_reading(self):
        with tempfile.TemporaryDirectory() as tmp:
            good = Path(tmp) / "good.json"
            good.write_text(json.dumps({"posts": [BASE_LOAD]}), encoding="utf-8")
            self.assertEqual(len(core._read_cache(good)), 1)

            link = Path(tmp) / "link.json"
            link.symlink_to(good)
            self.assertIsNone(core._read_cache(link))

            oversized = Path(tmp) / "oversized.json"
            oversized.write_bytes(b"x" * (core.MAX_RESPONSE_BYTES + 1))
            self.assertIsNone(core._read_cache(oversized))

    def test_nested_unsafe_fields_are_stripped_recursively(self):
        post = dict(
            BASE_LOAD,
            meta={
                "escrow": True,
                "safe": "keep",
                "nested": [
                    {"btc_live": True, "depositState": "held", "keep": 1},
                    {"fundsHeld": True},
                ],
            },
            items=[{"fund": 2}, {"ok": 3}],
        )
        clean = core.sanitize_posts([post])[0]
        self.assertEqual(clean["meta"], {"safe": "keep", "nested": [{"keep": 1}, {}]})
        self.assertEqual(clean["items"], [{}, {"ok": 3}])
        self.assertNotIn("escrow", json.dumps(clean).lower())
        self.assertNotIn("deposit", json.dumps(clean).lower())
        self.assertNotIn("btc", json.dumps(clean).lower())
        self.assertNotIn("fund", json.dumps(clean).lower())

    def test_symlink_queue_target_is_rejected_before_chmod(self):
        with tempfile.TemporaryDirectory() as tmp:
            real = Path(tmp) / "real-queue"
            real.mkdir()
            os.chmod(real, 0o755)
            link = Path(tmp) / "queue-link"
            link.symlink_to(real, target_is_directory=True)
            request = {
                "action": "dispatch_initiate",
                "load": BASE_LOAD,
                "operatorReviewConfirmed": True,
            }
            with self.assertRaises(core.PacketRejected):
                core.write_packet(request, queue_dir=str(link))
            self.assertEqual(stat.S_IMODE(real.stat().st_mode), 0o755)
            self.assertEqual(list(real.glob("*.json")), [])

    def test_symlink_queue_parent_is_rejected_before_mkdir(self):
        with tempfile.TemporaryDirectory() as tmp:
            real_parent = Path(tmp) / "real-parent"
            real_parent.mkdir()
            os.chmod(real_parent, 0o755)
            parent_link = Path(tmp) / "parent-link"
            parent_link.symlink_to(real_parent, target_is_directory=True)
            target = parent_link / "queue"
            request = {
                "action": "book_load",
                "load": BASE_LOAD,
                "operatorReviewConfirmed": True,
            }
            with self.assertRaises(core.PacketRejected):
                core.write_packet(request, queue_dir=str(target))
            self.assertEqual(stat.S_IMODE(real_parent.stat().st_mode), 0o755)
            self.assertFalse((real_parent / "queue").exists())

    def test_command_line_helper_writes_real_packet(self):
        with tempfile.TemporaryDirectory() as tmp:
            request = {
                "action": "dispatch_initiate",
                "load": BASE_LOAD,
                "operatorChrConfirmed": False,
                "operatorReviewConfirmed": True,
                "operatorNotes": "helper path",
            }
            result = subprocess.run(
                [
                    str(ROOT / "plugin" / "bin" / "tlc-queue"),
                    "--queue-dir",
                    tmp,
                    "--json",
                    json.dumps(request),
                ],
                check=True,
                capture_output=True,
                text=True,
            )
            parsed = json.loads(result.stdout)
            self.assertTrue(parsed["ok"])
            self.assertTrue(Path(parsed["path"]).exists())
            self.assertEqual(json.loads(Path(parsed["path"]).read_text())["requiredApprover"], "burnie")


class ShareTests(unittest.TestCase):
    def test_share_text_exact_and_no_contact(self):
        load = dict(BASE_LOAD, rate=1450, pickup="Wed Dec 2", miles=536,
                    brokerPhone="555-0100", brokerEmail="ops@example.com",
                    company="Example Company")
        expected = "Chicago, IL → Laredo, TX\nPower Only · Pickup Wed Dec 2 · 536 mi · $1450 posted"
        self.assertEqual(core.share_text(load), expected)
        self.assertNotIn("555-0100", core.share_text(load))
        self.assertNotIn("ops@example.com", core.share_text(load))
        self.assertNotIn("Example Company", core.share_text(load))

    def test_share_text_sanitizes_controls_and_prohibited_fields(self):
        hostile = dict(BASE_LOAD, rate=0,
                       rateNote="Call now\n\x07 LLC broker guarantee promise " + "x" * 400)
        text = core.share_text(hostile)
        self.assertEqual(len(text.split("\n")), 2)
        self.assertIn("Rate not shown", text)
        self.assertNotRegex(text, r"(?i)llc|broker|guarantee|promise")

        variants = [
            "live-escrow", "live escrow", "escrow live", "funds-held",
            "first-load", "first-load free", "guaranteed", "guarantees",
            "promises", "promised", "brokers", "brokerage", "L.L.C.",
        ]
        for variant in variants:
            note = core.share_text(dict(BASE_LOAD, rate=0,
                                        rateNote="prefix " + variant))
            self.assertNotIn(variant, note, variant)
            self.assertIn("Rate not shown", note)
            lane = core.share_text(dict(BASE_LOAD, origin="prefix " + variant))
            self.assertIn("Lane not shown", lane, variant)
            self.assertNotIn(variant, lane, variant)
            equipment = core.share_text(dict(BASE_LOAD, equip="prefix " + variant))
            self.assertIn("Equipment not shown", equipment, variant)
            pickup = core.share_text(dict(BASE_LOAD, pickup="prefix " + variant))
            self.assertNotIn(variant, pickup, variant)

    def test_packet_fields_are_sanitized_and_capped(self):
        load = dict(
            BASE_LOAD,
            rate=0,
            rateNote="bad\n\x07 live-escrow " + "x" * 400,
            company="brokerage\n" + "y" * 400,
            boardPoster="promises\n" + "z" * 400,
            sourceRef="funds-held\n" + "q" * 400,
        )
        packet = core.build_packet(
            load, "dispatch_initiate", False, True, "notes\n\x07 " + "n" * 600
        )
        self.assertEqual(packet["rateDisplay"], "Rate not shown")
        self.assertLessEqual(len(packet["operatorNotes"]), 500)
        self.assertEqual(packet["ratePromised"], False)
        self.assertEqual(packet["outboundSent"], False)
        self.assertEqual(packet["status"], "ready_for_review")
        self.assertNotIn("brokerPhone", packet)
        self.assertNotIn("brokerEmail", packet)
        dumped = json.dumps(packet)
        self.assertNotRegex(dumped, r"[\x00-\x1f\x7f]")


class SavedStoreTests(unittest.TestCase):
    def test_saved_store_cap_duplicate_order_permissions_and_reload(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "trackwell" / "saved-loads.json"
            store = core.SavedStore(path)
            ids = list(range(1, 106))
            self.assertEqual(store.save(ids), list(range(6, 106)))
            self.assertEqual(store.load(), list(range(6, 106)))
            self.assertEqual(store.save(ids), list(range(6, 106)))
            self.assertEqual(store.toggle(106)[0], 7)
            self.assertEqual(store.load()[-1], 106)
            self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            self.assertEqual(core.SavedStore(path).load(), store.load())

    def test_saved_store_rejects_invalid_json_values_and_symlinks(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "saved-loads.json"
            path.write_text('{"version":1,"ids":[7,"8",1.5,-2,7,9]}', encoding="utf-8")
            self.assertEqual(core.SavedStore(path).load(), [7, 9])

            target = Path(tmp) / "target.json"
            target.write_text('{"version":1,"ids":[1]}', encoding="utf-8")
            link = Path(tmp) / "link.json"
            link.symlink_to(target)
            self.assertEqual(core.SavedStore(link).load(), [])
            with self.assertRaises(core.PacketRejected):
                core.SavedStore(link).save([2])

            real_parent = Path(tmp) / "real"
            real_parent.mkdir()
            parent_link = Path(tmp) / "parent-link"
            parent_link.symlink_to(real_parent, target_is_directory=True)
            with self.assertRaises(core.PacketRejected):
                core.SavedStore(parent_link / "saved-loads.json").save([3])

    def test_saved_helper_load_and_toggle(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "saved-loads.json"
            env = dict(os.environ, TLC_SAVED_FILE=str(path))
            load_result = subprocess.run(
                [str(ROOT / "plugin" / "bin" / "tlc-saved"), "load"],
                check=True, capture_output=True, text=True, env=env,
            )
            self.assertEqual(json.loads(load_result.stdout), {"ok": True, "ids": []})
            toggle_result = subprocess.run(
                [str(ROOT / "plugin" / "bin" / "tlc-saved"), "toggle", "--id", "9"],
                check=True, capture_output=True, text=True, env=env,
            )
            self.assertEqual(json.loads(toggle_result.stdout), {"ok": True, "ids": [9]})


class CacheHardeningTests(unittest.TestCase):
    def test_cache_roundtrip_and_private_modes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "cache" / "posts.json"
            core._write_cache(path, [{"id": 1, "origin": "A", "dest": "B"}])
            self.assertEqual(core._read_cache(path), [{"id": 1, "origin": "A", "dest": "B"}])
            self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)

    def test_cache_write_rejects_symlink_file_and_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            real_dir = root / "cache"
            real_dir.mkdir()
            target = root / "target.json"
            target.write_text('{"posts":[]}', encoding="utf-8")
            file_link = real_dir / "posts.json"
            file_link.symlink_to(target)
            with self.assertRaises(core.PacketRejected):
                core._write_cache(file_link, [{"id": 1}])
            self.assertEqual(target.read_text(encoding="utf-8"), '{"posts":[]}')

            dir_link = root / "cache-link"
            dir_link.symlink_to(real_dir, target_is_directory=True)
            with self.assertRaises(core.PacketRejected):
                core._write_cache(dir_link / "posts.json", [{"id": 2}])
            self.assertIsNone(core._read_cache(dir_link / "posts.json"))

    def test_atomic_temp_is_0600_before_rename(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "private" / "posts.json"
            seen = []
            core._atomic_write(
                path, b"hello\n",
                temp_observer=lambda temp: seen.append(stat.S_IMODE(temp.stat().st_mode)),
            )
            self.assertEqual(seen, [0o600])
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)


class FetchTests(unittest.TestCase):
    class Response:
        def __init__(self, payload):
            self.payload = payload

        def read(self, limit=-1):
            return self.payload[:limit]

    def test_config_failure_is_non_fatal_and_flags_do_not_surface(self):
        def opener(request, timeout=0):
            if "api/posts" in request.full_url:
                return FetchTests.Response(json.dumps({"ok": True, "posts": [BASE_LOAD]}).encode())
            raise URLError("config unavailable")

        with tempfile.TemporaryDirectory() as tmp:
            result = core.load_board(cache_dir=tmp, opener=opener)
            self.assertTrue(result["ok"])
            self.assertFalse(result["offline"])
            self.assertFalse(result["configLoaded"])
            self.assertEqual(len(result["posts"]), 1)
            self.assertEqual(result["escrowCopyState"], "")
            self.assertFalse(result["escrowLive"])
            self.assertFalse(result["escrowMock"])
            self.assertEqual(result["escrowCopy"], core.ESCROW_NOT_LIVE_COPY)
            dumped_posts = json.dumps(result["posts"]).lower()
            for forbidden in ("escrow live", "funds held", "btc_live", "escrowlive"):
                self.assertNotIn(forbidden, dumped_posts)

    def test_offline_cache_keeps_posts_when_posts_fetch_fails(self):
        def good_opener(request, timeout=0):
            if "api/posts" in request.full_url:
                return FetchTests.Response(json.dumps({"ok": True, "posts": [BASE_LOAD]}).encode())
            raise URLError("config unavailable")

        with tempfile.TemporaryDirectory() as tmp:
            first = core.load_board(cache_dir=tmp, opener=good_opener)
            self.assertFalse(first["offline"])

            def bad_opener(request, timeout=0):
                raise URLError("network down")

            second = core.load_board(cache_dir=tmp, opener=bad_opener)
            self.assertTrue(second["offline"])
            self.assertEqual(len(second["posts"]), 1)
            self.assertEqual(second["escrowCopy"], core.ESCROW_NOT_LIVE_COPY)
            self.assertIsNone(second["escrowLive"])
            self.assertIsNone(second["escrowMock"])

    def test_unsafe_escrow_fields_are_removed_before_ui_or_cache(self):
        def opener(request, timeout=0):
            if "api/posts" in request.full_url:
                unsafe = dict(BASE_LOAD, escrow=True, escrowApproved=True,
                              depositState="held", btc_live=True, fundsHeld=True)
                return self.Response(json.dumps({"ok": True, "posts": [unsafe]}).encode())
            raise URLError("config unavailable")

        with tempfile.TemporaryDirectory() as tmp:
            result = core.load_board(cache_dir=tmp, opener=opener)
            dumped_posts = json.dumps(result["posts"]).lower()
            for forbidden in ("escrow", "deposit", "btc_live", "funds"):
                self.assertNotIn(forbidden, dumped_posts)
            self.assertEqual(result["escrowCopy"], core.ESCROW_NOT_LIVE_COPY)
            cached = json.loads((Path(tmp) / "posts.json").read_text())
            self.assertNotIn("escrow", json.dumps(cached).lower())


class Pl1Tests(unittest.TestCase):
    def test_escrow_copy_fails_closed_for_mock_or_partial_flags(self):
        self.assertEqual(core.escrow_copy("btc_live", True, False), core.ESCROW_LIVE_COPY)
        for state, live, mock in (
            ("btc_live", False, False),
            ("btc_live", True, True),
            ("", True, False),
            ("not_live", True, False),
        ):
            self.assertEqual(core.escrow_copy(state, live, mock),
                             core.ESCROW_NOT_LIVE_COPY)

    def test_polyline6_decodes_and_projects_to_map_pixels(self):
        # Google polyline precision 1e6 for (38.5,-90.0), (36.17,-86.78).
        encoded = "_p~iF~ps|U_ulLnnqC"
        decoded = core.decode_polyline6(encoded)
        self.assertGreaterEqual(len(decoded), 2)
        self.assertTrue(all(len(p) == 2 for p in decoded))
        projected = core._route_xy_from_latlon(decoded)
        self.assertEqual(len(projected), len(decoded))
        self.assertTrue(all(0 <= p[0] <= 960 and 0 <= p[1] <= 520 for p in projected))


    def test_load_board_escrow_flags_fail_closed_without_exact_bools(self):
        def board_with(config, fail_config=False):
            def opener(request, timeout=0):
                if "api/posts" in request.full_url:
                    return FetchTests.Response(json.dumps({"ok": True, "posts": [BASE_LOAD]}).encode())
                if "api/config" in request.full_url:
                    if fail_config:
                        raise URLError("config unavailable")
                    return FetchTests.Response(json.dumps(config).encode())
                raise AssertionError("unexpected URL")
            with tempfile.TemporaryDirectory() as tmp:
                return core.load_board(cache_dir=tmp, opener=opener)

        live = board_with({
            "ok": True, "escrowCopyState": "btc_live",
            "escrowLive": True, "escrowMock": False,
        })
        self.assertEqual(live["escrowCopy"], core.ESCROW_LIVE_COPY)
        self.assertEqual(live["escrowMock"], False)

        for mock in (None, "false", "true", 0, 1, True):
            config = {"ok": True, "escrowCopyState": "btc_live", "escrowLive": True}
            if mock is not None:
                config["escrowMock"] = mock
            result = board_with(config)
            self.assertEqual(result["escrowCopy"], core.ESCROW_NOT_LIVE_COPY,
                             f"escrowMock={mock!r}")

        missing_mock = board_with({
            "ok": True, "escrowCopyState": "btc_live", "escrowLive": True,
        })
        self.assertIsNone(missing_mock["escrowMock"])
        self.assertEqual(missing_mock["escrowCopy"], core.ESCROW_NOT_LIVE_COPY)

        for live_value in (None, "true", 1, False):
            config = {"ok": True, "escrowCopyState": "btc_live",
                      "escrowLive": live_value, "escrowMock": False}
            self.assertEqual(board_with(config)["escrowCopy"],
                             core.ESCROW_NOT_LIVE_COPY, f"escrowLive={live_value!r}")

        missing_live = board_with({"ok": True, "escrowCopyState": "btc_live",
                                   "escrowMock": False})
        self.assertIsNone(missing_live["escrowLive"])
        self.assertEqual(missing_live["escrowCopy"], core.ESCROW_NOT_LIVE_COPY)
        self.assertEqual(board_with({"ok": True, "escrowCopyState": "btc_live",
                                     "escrowLive": True, "escrowMock": False},
                                    fail_config=True)["escrowCopy"],
                         core.ESCROW_NOT_LIVE_COPY)

    def test_panel_static_contract_route_auto_layout_and_escrow(self):
        panel = (ROOT / "plugin" / "Panel.qml").read_text()
        bar = (ROOT / "plugin" / "BarWidget.qml").read_text()
        self.assertIn("onSelectedLoadChanged", panel)
        self.assertIn("routeRequestSeq", panel)
        self.assertIn("routeForSeq", panel)
        self.assertIn("routePoints", panel)
        self.assertIn("routeEligible", panel)
        self.assertIn("routeProc.running = false", panel)
        self.assertIn("routeForSeq = -1", panel)
        self.assertIn("routeReport = null", panel)
        self.assertIn("routeFallback", panel)
        self.assertIn("fallback: root.routeFallback", panel)
        self.assertIn("Retry route", panel)
        self.assertIn("mainFlick", panel)
        self.assertIn("contentHeight: mainColumn.implicitHeight", panel)
        self.assertIn("clip: true", panel)
        self.assertIn("root.injectPanel()", bar)
        self.assertIn("root.escrowCopy", panel)
        self.assertNotIn("PROVISIONAL", panel)
        map_canvas = (ROOT / "plugin" / "MapCanvas.qml").read_text()
        self.assertIn("dragging = false", map_canvas)
        self.assertNotIn("if (!pressed) { dragging", map_canvas)


class RouteRatesTests(unittest.TestCase):
    class Response:
        def __init__(self, payload):
            self.payload = payload

        def read(self, limit=-1):
            return self.payload[:limit]

    def test_toll_safer_factoring_vectors(self):
        route = {"ok": True, "hasTolls": True, "tollMiles": 36.24}
        self.assertEqual(core.toll_lines(route),
                         [core.TOLL_LABEL, "≈ 36.2 mi on toll roads"])
        self.assertNotIn("$", " ".join(core.toll_lines(route)))
        self.assertEqual(core.toll_lines({"hasTolls": True})[1], core.TOLL_UNKNOWN)
        self.assertEqual(core.toll_lines({"hasTolls": False}), [])

        self.assertEqual(
            core.safer_url({"dot": "DOT 123", "mc": "MC-9"}),
            "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
            "&query_type=queryCarrierSnapshot&query_param=DOT_NBR&query_string=123",
        )
        self.assertEqual(
            core.safer_url({"mc": "MC-9"}),
            "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
            "&query_type=queryCarrierSnapshot&query_param=MC_MX&query_string=9",
        )
        name_url = core.safer_url({"originPoster": "Acme Logistics, Inc. (Chicago)"})
        self.assertIn("query_param=NAME", name_url)
        self.assertIn("Acme%20Logistics", name_url)
        self.assertTrue(core.safer_allowed(name_url))
        self.assertFalse(core.safer_allowed("https://evil.example/x"))
        self.assertTrue(core.safer_allowed(core.SAFER_GENERIC))
        self.assertEqual(core.safer_url({}), core.SAFER_GENERIC)

        valid = "https://app.calocapital.io/#/funding"
        self.assertEqual(core.factoring_url(valid), valid)
        for hostile in (
            "http://app.calocapital.io/#/funding",
            "https://evil.example/#/funding",
            "https://app.calocapital.io:443/#/funding",
            "https://user@app.calocapital.io/#/funding",
            "https://app.calocapital.io/?x=1#/funding",
            "https://app.calocapital.io/#/other",
        ):
            self.assertEqual(core.factoring_url(hostile), "", hostile)

    def test_route_and_rates_are_get_only_cached_and_size_capped(self):
        route_payload = {
            "ok": True,
            "mode": "valhalla",
            "miles": 361.4,
            "driveMinutes": 345,
            "hasTolls": False,
            "tollMiles": 0,
            "pointsXY": [[1, 2], [3, 4]],
            "attribution": core.ROUTE_ATTRIBUTION,
        }
        rates_payload = {
            "ok": True, "n": 0, "sufficient": False,
            "message": "Not enough observed rates on this lane yet (n below 5).",
            "trend": [{"week": "2026-W47", "medianRate": 2150},
                       {"week": "bad", "medianRate": "nope"}],
            "trendNote": "Observed weekly medians.",
        }
        calls = []

        def opener(request, timeout=0):
            calls.append((request.get_method(), request.full_url))
            if "/api/route" in request.full_url:
                return self.Response(json.dumps(route_payload).encode())
            if "/api/rates" in request.full_url:
                return self.Response(json.dumps(rates_payload).encode())
            raise AssertionError("unexpected URL")

        with tempfile.TemporaryDirectory() as tmp:
            route = core.fetch_route("Detroit, MI", "Nashville, TN", "Box Truck",
                                     cache_dir=tmp, opener=opener)
            self.assertEqual(route["miles"], 361.4)
            self.assertTrue(route["hasMiles"])
            self.assertFalse(route["cached"])
            self.assertEqual(calls[0][0], "GET")
            self.assertIn("origin=Detroit%2C%20MI", calls[0][1])

            def no_network(request, timeout=0):
                raise AssertionError("cache should have been used")

            cached = core.fetch_route("Detroit, MI", "Nashville, TN", "Box Truck",
                                       cache_dir=tmp, opener=no_network)
            self.assertTrue(cached["cached"])
            self.assertEqual(cached["miles"], 361.4)

            rates = core.fetch_rates("Detroit, MI", "Nashville, TN", "Box Truck",
                                      cache_dir=tmp, opener=opener)
            self.assertEqual(rates["n"], 0)
            self.assertEqual(rates["message"],
                             "Not enough observed rates on this lane yet (n below 5).")
            self.assertEqual(rates["trend"],
                             [{"week": "2026-W47", "medianRate": 2150}])
            self.assertEqual(rates["trendNote"], "Observed weekly medians.")
            cache_file = Path(tmp) / "route-cache.json"
            self.assertEqual(stat.S_IMODE(cache_file.stat().st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(cache_file.parent.stat().st_mode), 0o700)

            stale = {
                "version": 1,
                "entries": {
                    core._cache_key("Detroit, MI", "Nashville, TN", "Box Truck"):
                        {"at": 1, "value": route_payload}
                },
            }
            cache_file.write_text(json.dumps(stale), encoding="utf-8")

            def network_down(request, timeout=0):
                raise URLError("network down")

            with self.assertRaises(core.FetchError):
                core.fetch_route("Detroit, MI", "Nashville, TN", "Box Truck",
                                  cache_dir=tmp, opener=network_down)

            def huge(request, timeout=0):
                return self.Response(b"x" * (core.MAX_RESPONSE_BYTES + 1))

            with self.assertRaises(core.FetchError):
                core.fetch_route("Detroit, MI", "Nashville, TN", "Box Truck",
                                  cache_dir=tmp, opener=huge)

    def test_map_points_and_trend_are_bounded_and_typed(self):
        boundary = [[float(i), float(i) + 1.0] for i in range(core.MAX_MAP_POINTS)]
        bounded_boundary = core.finite_points(boundary)
        self.assertEqual(len(bounded_boundary), core.MAX_MAP_POINTS)
        self.assertEqual(bounded_boundary[0], [0.0, 1.0])
        self.assertEqual(bounded_boundary[-1],
                         [float(core.MAX_MAP_POINTS - 1), float(core.MAX_MAP_POINTS)])

        oversized = [[float(i), float(i) + 1.0] for i in range(5000)]
        bounded = core.finite_points(oversized)
        self.assertLessEqual(len(bounded), core.MAX_MAP_POINTS)
        self.assertEqual(bounded[0], [0.0, 1.0])
        self.assertEqual(bounded[-1], [4999.0, 5000.0])

        mixed = oversized + [[float("nan"), 4.0], [5.0, float("inf")], [1.0]]
        mixed_out = core.finite_points(mixed)
        self.assertLessEqual(len(mixed_out), core.MAX_MAP_POINTS)
        self.assertEqual(mixed_out[0], [0.0, 1.0])
        self.assertEqual(mixed_out[-1], [4999.0, 5000.0])
        self.assertTrue(all(x == x and abs(x) != float("inf")
                            for point in mixed_out for x in point))

        trend = core.rates_summary({
            "n": 8, "sufficient": True,
            "trend": [
                {"week": "2026-W47", "medianRate": 2150},
                {"week": "2026-W48", "medianRate": 2200},
                {"week": "bad", "medianRate": "not-a-number"},
                {"medianRate": 3},
                None,
            ],
            "trendNote": "Observed weekly medians.",
        })
        self.assertEqual(trend["trend"], [
            {"week": "2026-W47", "medianRate": 2150.0},
            {"week": "2026-W48", "medianRate": 2200.0},
        ])
        self.assertEqual(trend["trendNote"], "Observed weekly medians.")
        self.assertEqual(core.rates_summary({"trend": None})["trend"], [])
        self.assertEqual(core.rates_summary({"trend": "up"})["trend"], [])

    def test_rates_cache_hit_normalizes_legacy_trend_and_note(self):
        note = "Legacy note \x00with control\nand " + ("x" * 600)
        legacy_value = {
            "ok": True,
            "n": 8,
            "sufficient": True,
            "median": 650,
            "trend": [
                {"week": "2026-W47", "medianRate": 2150},
                "not-a-dict",
                {"week": "bad", "medianRate": "not-a-number"},
            ],
            "trendNote": note,
            "disclaimer": "Observed history only.",
        }
        key = "rates|" + core._cache_key("Detroit, MI", "Nashville, TN", "Box Truck")

        def cache_hit(cache_dir):
            payload = {
                "version": 1,
                "entries": {key: {"at": time.time(), "value": legacy_value}},
            }
            (Path(cache_dir) / "route-cache.json").write_text(
                json.dumps(payload), encoding="utf-8"
            )

        def network(request, timeout=0):
            return self.Response(json.dumps(legacy_value).encode())

        with tempfile.TemporaryDirectory() as cached_dir, \
                tempfile.TemporaryDirectory() as network_dir:
            cache_hit(cached_dir)
            cached = core.fetch_rates(
                "Detroit, MI", "Nashville, TN", "Box Truck",
                cache_dir=cached_dir,
                opener=lambda *args, **kwargs: (_ for _ in ()).throw(
                    AssertionError("cache should have been used")
                ),
            )
            network_result = core.fetch_rates(
                "Detroit, MI", "Nashville, TN", "Box Truck",
                cache_dir=network_dir,
                opener=network,
            )

        self.assertTrue(cached["cached"])
        self.assertFalse(network_result["cached"])
        self.assertEqual(cached["trend"],
                         [{"week": "2026-W47", "medianRate": 2150}])
        self.assertEqual(cached["trend"], network_result["trend"])
        self.assertEqual(cached["trendNote"], core._text(note))
        self.assertEqual(cached["trendNote"], network_result["trendNote"])
        self.assertEqual(cached["n"], 8)
        self.assertEqual(cached["median"], 650)
        self.assertEqual(cached["disclaimer"], "Observed history only.")

    def test_load_board_extracts_only_allowlisted_factoring(self):
        def opener(request, timeout=0):
            if "/api/posts" in request.full_url:
                return FetchTests.Response(json.dumps({"ok": True, "posts": [BASE_LOAD]}).encode())
            if "/api/config" in request.full_url:
                return self.Response(json.dumps({
                    "ok": True,
                    "escrowCopyState": "btc_live",
                    "escrowLive": True,
                    "escrowMock": False,
                    "factoringUrl": "https://app.calocapital.io/#/funding",
                    "expressPayoutEnabled": True,
                }).encode())
            raise AssertionError("unexpected URL")

        with tempfile.TemporaryDirectory() as tmp:
            result = core.load_board(cache_dir=tmp, opener=opener)
            self.assertEqual(result["factoringUrl"], "https://app.calocapital.io/#/funding")
            self.assertTrue(result["expressPayoutEnabled"])
            self.assertEqual(result["escrowCopyState"], "btc_live")
            self.assertTrue(result["escrowLive"])
            self.assertFalse(result["escrowMock"])
            self.assertEqual(result["escrowCopy"], core.ESCROW_LIVE_COPY)


class ContractTests(unittest.TestCase):
    def test_manifest_schema_validator(self):
        result = subprocess.run(
            ["omarchy", "plugin", "validate", str(ROOT / "plugin")],
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_manifest_identity_and_entrypoint(self):
        manifest = json.loads((ROOT / "plugin" / "manifest.json").read_text())
        self.assertEqual(manifest["schemaVersion"], 1)
        self.assertEqual(manifest["id"], "trackwell0.dispatch")
        self.assertEqual(manifest["version"], "0.3.0")
        self.assertEqual(manifest["kinds"], ["bar-widget"])
        self.assertEqual(manifest["entryPoints"]["barWidget"], "BarWidget.qml")

    def test_qmllint_all_qml(self):
        qml_files = sorted(str(p) for p in (ROOT / "plugin").glob("*.qml"))
        self.assertTrue(qml_files)
        with tempfile.TemporaryDirectory() as temp:
            qs_dir = Path(temp) / "qs"
            qs_dir.mkdir()
            (qs_dir / "Commons").symlink_to("/usr/share/omarchy/shell/Commons")
            (qs_dir / "Ui").symlink_to("/usr/share/omarchy/shell/Ui")
            result = subprocess.run(
                [
                    "/usr/lib/qt6/bin/qmllint",
                    "--unqualified",
                    "disable",
                    "-I",
                    temp,
                    "-I",
                    str(ROOT / "plugin"),
                    *qml_files,
                ],
                capture_output=True,
                text=True,
            )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
