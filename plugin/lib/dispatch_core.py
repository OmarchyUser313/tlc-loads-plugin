#!/usr/bin/env python3
"""Trackwell dispatch plugin core: read-only board fetch and local review packets.

This module is the authoritative execution path behind plugin/bin/tlc-fetch and
plugin/bin/tlc-queue. It never sends anything: the only network calls are GETs to
the public TLC Loads API, and the only write is a local 0600 review packet.
"""

from __future__ import annotations

import json
import errno
import os
import re
import stat
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.error import URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import server_settings

SCHEMA_VERSION = 1
PACKET_SCHEMA = "trackwell.dispatch-packet.v1"
DEFAULT_SERVER_URL = server_settings.DEFAULT_SERVER_URL
USER_AGENT = "TrackwellDispatch/0.3.0 (Omarchy Quickshell plugin; read-only)"
REQUEST_TIMEOUT = 15
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
ROUTE_CACHE_TTL = 30 * 60
ROUTE_CACHE_MAX = 64
MAX_POSTS = 1000
MAX_SAVED = 100
MAX_MAP_POINTS = 512
SAVED_FILE_ENV = "TLC_SAVED_FILE"
SAVED_FILE_NAME = "saved-loads.json"
QUEUE_ENV = "TLC_DISPATCH_QUEUE_DIR"
CACHE_ENV = "TLC_DISPATCH_CACHE_DIR"
UNSAFE_POST_KEY = re.compile(r"(escrow|deposit|btc|fund)", re.IGNORECASE)
CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]+")
WHITESPACE_RE = re.compile(r"\s+")
PROHIBITED_RE = re.compile(
    r"\bllc\b|l\.l\.c\.|\bbroker(?:s|age|ed|ing)?\b|"
    r"\bpromis(?:e|es|ed|ing)\b|\bguarante(?:e|es|ed|ing)\b|"
    r"\bescrow[\s-]+(?:is[\s-]+)?live\b|\blive[\s-]+escrow\b|"
    r"\bfunds[\s-]+held\b|\bfirst[\s-]+load(?:[\s-]+free)?\b",
    re.IGNORECASE,
)


def sanitize_posts(posts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Recursively drop escrow/deposit/BTC/funds fields before QML or cache."""
    def scrub(value: Any) -> Any:
        if isinstance(value, dict):
            return {
                key: scrub(child)
                for key, child in value.items()
                if not UNSAFE_POST_KEY.search(str(key))
            }
        if isinstance(value, list):
            return [scrub(child) for child in value]
        return value

    clean: list[dict[str, Any]] = []
    for post in posts:
        if not isinstance(post, dict):
            continue
        clean.append(scrub(post))
    return clean


CHR_FIELDS = ("company", "boardPoster", "notes", "brokerEmail", "sourceRef")
CHR_PATTERNS = (
    re.compile(r"\bc\.?\s*h\.?\s*robinson\b", re.IGNORECASE),
    re.compile(r"\bchrobinson\.com\b", re.IGNORECASE),
    re.compile(r"\bchr\b", re.IGNORECASE),
)

ESCROW_LIVE_COPY = (
    "BTC escrow is live: funds are held by the LND node, not by Trackwell, and "
    "are released or refunded only after a named human decision."
)
ESCROW_NOT_LIVE_COPY = "BTC escrow is not live on this board."


def escrow_copy(
    escrow_copy_state: Any,
    escrow_live: Any,
    escrow_mock: Any,
) -> str:
    """Config-driven B1 copy; fail closed unless all three live flags agree."""
    if (
        _text(escrow_copy_state) == "btc_live"
        and escrow_live is True
        and escrow_mock is False
    ):
        return ESCROW_LIVE_COPY
    return ESCROW_NOT_LIVE_COPY
DISPATCH_NOTICE = (
    "Trackwell Logistics is a dispatch agency, not a broker. Rates and loads are "
    "subject to confirmation; the dispatch desk approves every load, and C.H. Robinson "
    "loads follow a separate approval route."
)


class FetchError(RuntimeError):
    """A read-only fetch failed and no usable cache was available."""


class PacketRejected(ValueError):
    """The local operator gate refused to create a review packet."""


def _now_utc() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace(
        "+00:00", "Z"
    )


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _field(load: dict[str, Any], *names: str) -> str:
    for name in names:
        if name in load and load[name] is not None:
            return _text(load[name])
    return ""


def one_line(value: Any, cap: int) -> str:
    """Strip controls/CRLF, collapse whitespace, trim, and cap one field."""
    cleaned = CONTROL_RE.sub(" ", _text(value))
    cleaned = WHITESPACE_RE.sub(" ", cleaned).strip()
    return cleaned if cap < 0 else cleaned[:cap]


def is_prohibited(value: str) -> bool:
    return bool(PROHIBITED_RE.search(value))


def safe_field(value: Any, cap: int, fallback: str) -> str:
    cleaned = one_line(value, cap)
    return fallback if not cleaned or is_prohibited(cleaned) else cleaned


def share_rate_text(load: dict[str, Any]) -> str:
    rate = load.get("rate")
    try:
        numeric = float(rate) if rate is not None and rate != "" else 0.0
    except (TypeError, ValueError):
        numeric = 0.0
    if numeric > 0:
        rendered = str(int(numeric)) if numeric.is_integer() else f"{numeric:.2f}"
        return f"${rendered} posted"
    note = one_line(_field(load, "rateNote", "rate_note"), 80)
    return "Rate not shown" if not note or is_prohibited(note) else note


def share_text(load: dict[str, Any]) -> str:
    """Two-line factual copy summary; never includes company or contact data."""
    result = safe_field(
        f"{_field(load, 'origin')} → {_field(load, 'dest', 'destination')}",
        120,
        "Lane not shown",
    )
    result += "\n" + safe_field(
        _field(load, "equip", "equipment"), 40, "Equipment not shown"
    )

    pickup = safe_field(_field(load, "pickup", "pickupDate", "pickup_date"), 40, "")
    if pickup:
        result += " · Pickup " + pickup

    miles = load.get("miles")
    try:
        numeric_miles = int(float(miles)) if miles is not None and miles != "" else 0
    except (TypeError, ValueError):
        numeric_miles = 0
    if numeric_miles > 0:
        result += f" · {numeric_miles} mi"

    result += " · " + share_rate_text(load)
    return result


def chr_matches(load: dict[str, Any]) -> list[str]:
    """Return inspected field names that contain a C.H. Robinson indicator."""
    found: list[str] = []
    for field in CHR_FIELDS:
        names = (field,)
        if field == "boardPoster":
            names = ("boardPoster", "board_poster")
        elif field == "brokerEmail":
            names = ("brokerEmail", "broker_email")
        elif field == "sourceRef":
            names = ("sourceRef", "source_ref")
        text = _field(load, *names)
        if text and any(pattern.search(text) for pattern in CHR_PATTERNS):
            found.append(field)
    return found


def chr_detected(load: dict[str, Any]) -> bool:
    return bool(chr_matches(load))


def rate_display(load: dict[str, Any]) -> str:
    return share_rate_text(load)


TOLL_LABEL = "Toll road on route — cost not included"
TOLL_UNKNOWN = "Distance on toll roads not reported"
ROUTE_ATTRIBUTION = "Route data © OpenStreetMap contributors (ODbL)"
class _NoRedirect(HTTPRedirectHandler):
    """Block every 3xx instead of following to another origin."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_DEFAULT_OPENER = build_opener(_NoRedirect())


def active_server_url(server_url: str | None = None) -> str:
    return server_settings.normalize(server_url or server_settings.load_server_url()) or DEFAULT_SERVER_URL


def server_endpoint(path: str, server_url: str | None = None) -> str:
    return server_settings.endpoint(active_server_url(server_url), path)


def clear_server_cache(cache_dir: str | os.PathLike[str] | None = None) -> None:
    root = Path(cache_dir).expanduser() if cache_dir else default_cache_dir()
    for name in ("posts.json", "route-cache.json"):
        try:
            (root / name).unlink()
        except FileNotFoundError:
            pass


def escrow_is_live(state: Any, live: Any, mock: Any) -> bool:
    return _text(state) == "btc_live" and live is True and mock is False


OSM_URL = "https://www.openstreetmap.org/copyright"
SAFER_GENERIC = "https://safer.fmcsa.dot.gov/CompanySnapshot.aspx"
SAFER_HOST = "safer.fmcsa.dot.gov"
FACTORING_HOST = "app.calocapital.io"
FACTORING_FRAGMENT = "/funding"


def _number(value: Any) -> float | None:
    try:
        number = float(value) if value is not None and value != "" else None
    except (TypeError, ValueError):
        return None
    if number is None or number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _short_number(value: float) -> str:
    rounded = round(value, 1)
    return str(int(rounded)) if rounded == int(rounded) else f"{rounded:.1f}"


def finite_points(points: Any) -> list[list[float]]:
    """Filter non-finite points, then cap at MAX_MAP_POINTS preserving endpoints."""
    out: list[list[float]] = []
    if not isinstance(points, (list, tuple)):
        return out
    for point in points:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            continue
        x = _number(point[0])
        y = _number(point[1])
        if x is None or y is None:
            continue
        out.append([x, y])
    if len(out) <= MAX_MAP_POINTS:
        return out
    sampled: list[list[float]] = []
    step = (len(out) - 1) / (MAX_MAP_POINTS - 1)
    for index in range(MAX_MAP_POINTS):
        sampled.append(out[round(index * step)])
    return sampled


def _trend_entries(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    out: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        week = item.get("week")
        median_rate = _number(item.get("medianRate"))
        if not isinstance(week, str) or not week or median_rate is None:
            continue
        out.append({"week": week, "medianRate": median_rate})
    return out


def toll_lines(route: dict[str, Any] | None) -> list[str]:
    """Exact toll copy; never returns a dollar amount."""
    if not isinstance(route, dict) or route.get("hasTolls") is not True:
        return []
    miles = _number(route.get("tollMiles"))
    detail = (
        f"≈ {_short_number(miles)} mi on toll roads"
        if miles is not None and miles > 0
        else TOLL_UNKNOWN
    )
    return [TOLL_LABEL, detail]


def route_summary(route: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(route, dict):
        return {}
    miles = _number(route.get("miles"))
    minutes = _number(route.get("driveMinutes"))
    profile = route.get("truckProfile")
    return {
        "mode": _text(route.get("mode")),
        "miles": miles,
        "driveMinutes": int(minutes) if minutes is not None else None,
        "truckProfile": profile if isinstance(profile, dict) else {},
        "originApprox": route.get("originApprox") is True,
        "destApprox": route.get("destApprox") is True,
        "osmExtractDate": _text(route.get("osmExtractDate")),
        "attribution": _text(route.get("attribution")) or ROUTE_ATTRIBUTION,
        "tollLines": toll_lines(route),
    }


def rates_summary(rates: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(rates, dict):
        return {}
    return {
        "n": int(_number(rates.get("n")) or 0),
        "sufficient": rates.get("sufficient") is True,
        "median": _number(rates.get("median")),
        "min": _number(rates.get("min")),
        "max": _number(rates.get("max")),
        "rpm": rates.get("rpm") if isinstance(rates.get("rpm"), dict) else {},
        "trend": _trend_entries(rates.get("trend")),
        "trendNote": _text(rates.get("trendNote")),
        "message": _text(rates.get("message")),
        "disclaimer": _text(rates.get("disclaimer")),
    }


def safer_clean_name(value: Any) -> str:
    cleaned = re.sub(r"\([^)]*\)", " ", _text(value))
    cleaned = re.sub(
        r"(?i)\b(?:l\.?\s*l\.?\s*c\.?|llc|inc|incorporated|corp|corporation|co|company)\.?\s*$",
        " ",
        cleaned,
    )
    cleaned = re.sub(r"[^A-Za-z0-9 &.'-]", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()[:120]


def safer_url(load: dict[str, Any] | None) -> str:
    if not isinstance(load, dict):
        return SAFER_GENERIC
    dot = re.sub(r"[^0-9]", "", _text(load.get("dot") or load.get("brokerDot")))
    if dot:
        return (
            "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
            "&query_type=queryCarrierSnapshot&query_param=DOT_NBR"
            f"&query_string={dot}"
        )
    mc = re.sub(r"[^0-9]", "", _text(load.get("mc") or load.get("brokerMc")))
    if mc:
        return (
            "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
            "&query_type=queryCarrierSnapshot&query_param=MC_MX"
            f"&query_string={mc}"
        )
    for key in ("originPoster", "company", "boardPoster"):
        name = safer_clean_name(load.get(key))
        if name:
            return (
                "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
                "&query_type=queryCarrierSnapshot&query_param=NAME"
                f"&query_string={quote(name, safe='')}"
            )
    return SAFER_GENERIC


def safer_allowed(url: str) -> bool:
    try:
        parsed = urlsplit(_text(url))
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and parsed.hostname == SAFER_HOST
        and parsed.username is None
        and parsed.password is None
        and parsed.port is None
    )


def factoring_url(value: Any) -> str:
    raw = _text(value).strip()
    if not raw:
        return ""
    try:
        parsed = urlsplit(raw)
    except ValueError:
        return ""
    if (
        parsed.scheme != "https"
        or parsed.hostname != FACTORING_HOST
        or parsed.username is not None
        or parsed.password is not None
        or parsed.port is not None
        or parsed.query
        or parsed.fragment != FACTORING_FRAGMENT
        or parsed.path not in ("", "/")
    ):
        return ""
    return raw


def default_queue_dir() -> Path:
    env = os.environ.get(QUEUE_ENV)
    if env:
        return Path(env).expanduser()
    state = os.environ.get("XDG_STATE_HOME")
    if state:
        return Path(state).expanduser() / "trackwell" / "dispatch-queue"
    return Path.home() / ".local" / "state" / "trackwell" / "dispatch-queue"


def default_cache_dir() -> Path:
    env = os.environ.get(CACHE_ENV)
    if env:
        return Path(env).expanduser()
    cache = os.environ.get("XDG_CACHE_HOME")
    if cache:
        return Path(cache).expanduser() / "tlc-loads-dispatch"
    return Path.home() / ".cache" / "tlc-loads-dispatch"


def build_packet(
    load: dict[str, Any],
    action: str,
    operator_chr_confirmed: bool = False,
    operator_review_confirmed: bool = False,
    operator_notes: str = "",
    *,
    packet_id: str | None = None,
    created_at_utc: str | None = None,
) -> dict[str, Any]:
    """Build a review packet. Nothing here approves, books, or sends a load."""
    if action not in ("dispatch_initiate", "book_load"):
        raise PacketRejected("action must be dispatch_initiate or book_load")
    if not isinstance(operator_review_confirmed, bool) or not operator_review_confirmed:
        raise PacketRejected("operator review confirmation is required")
    if not isinstance(load, dict) or not load:
        raise PacketRejected("a load is required")

    matches = chr_matches(load)
    detected = bool(matches)
    operator_chr_confirmed = bool(operator_chr_confirmed)
    required_approver = (
        "nicholas" if detected or operator_chr_confirmed else "burnie"
    )

    packet_id = packet_id or ("pkt-" + uuid.uuid4().hex)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "schema": PACKET_SCHEMA,
        "packetId": packet_id,
        "createdAtUtc": created_at_utc or _now_utc(),
        "action": action,
        "status": "ready_for_review",
        "loadId": load.get("id"),
        "origin": one_line(_field(load, "origin"), 120),
        "destination": one_line(_field(load, "dest", "destination"), 120),
        "pickupDate": one_line(_field(load, "pickup", "pickupDate", "pickup_date"), 40),
        "equipment": one_line(_field(load, "equip", "equipment"), 40),
        "rateDisplay": rate_display(load),
        "ratePromised": False,
        "outboundSent": False,
        "brokerCompany": one_line(
            _field(load, "company", "brokerCompany", "broker_company"), 120
        ),
        "boardPoster": one_line(_field(load, "boardPoster", "board_poster"), 120),
        "sourceRef": one_line(_field(load, "sourceRef", "source_ref"), 120),
        "chrDetected": detected,
        "chrMatches": matches,
        "operatorChrConfirmed": operator_chr_confirmed,
        "operatorReviewConfirmed": True,
        "requiredApprover": required_approver,
        "operatorNotes": one_line(operator_notes, 500),
    }


def default_saved_path() -> Path:
    override = os.environ.get(SAVED_FILE_ENV)
    if override:
        return Path(override).expanduser()
    state = os.environ.get("XDG_STATE_HOME")
    base = Path(state).expanduser() if state else Path.home() / ".local" / "state"
    return base / "trackwell" / SAVED_FILE_NAME


def _bounded_ids(ids: Any) -> list[int]:
    out: list[int] = []
    if not isinstance(ids, (list, tuple)):
        return out
    for value in ids:
        if isinstance(value, bool) or not isinstance(value, int):
            continue
        if value <= 0 or value in out:
            continue
        out.append(value)
        if len(out) > MAX_SAVED:
            out.pop(0)
    return out


def _open_parent(path: Path, create: bool) -> tuple[int, str]:
    """Open the parent directory via openat(O_NOFOLLOW) components.

    Returns (dirfd, leaf_name). Raises FileNotFoundError when a missing parent
    is not being created, and PacketRejected for symlink/non-directory/unsafe
    ownership cases.
    """
    clean = path.expanduser().absolute()
    parent = clean.parent
    leaf = clean.name
    if not leaf or leaf in (".", ".."):
        raise PacketRejected("invalid local filename")

    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC
    flags |= getattr(os, "O_NOFOLLOW", 0)
    dfd = os.open("/", flags)
    try:
        parts = parent.parts[1:] if parent.parts else []
        for index, part in enumerate(parts):
            final_component = index == len(parts) - 1
            created = False
            try:
                next_fd = os.open(part, flags, dir_fd=dfd)
            except FileNotFoundError:
                if not create:
                    raise
                os.mkdir(part, 0o700, dir_fd=dfd)
                next_fd = os.open(part, flags, dir_fd=dfd)
                created = True
            except OSError as exc:
                if getattr(exc, "errno", None) in (errno.ELOOP, errno.ENOTDIR):
                    raise PacketRejected("local parent may not be a symlink") from exc
                raise
            try:
                info = os.fstat(next_fd)
                if not stat.S_ISDIR(info.st_mode):
                    raise PacketRejected("local path contains a non-directory")
                if (created or final_component) and info.st_uid != os.geteuid():
                    raise PacketRejected("local directory is not owned by the current user")
                if created or final_component:
                    os.fchmod(next_fd, 0o700)
            except Exception:
                os.close(next_fd)
                raise
            os.close(dfd)
            dfd = next_fd
        return dfd, leaf
    except Exception:
        os.close(dfd)
        raise


def _read_local(path: Path, max_bytes: int) -> bytes | None:
    """Read a regular file through openat(O_NOFOLLOW); None means absent."""
    try:
        dfd, leaf = _open_parent(path, create=False)
    except FileNotFoundError:
        return None
    try:
        flags = os.O_RDONLY | os.O_CLOEXEC | getattr(os, "O_NOFOLLOW", 0)
        try:
            fd = os.open(leaf, flags, dir_fd=dfd)
        except FileNotFoundError:
            return None
        except OSError as exc:
            if getattr(exc, "errno", None) in (errno.ELOOP, errno.ENOTDIR):
                raise PacketRejected("local target may not be a symlink") from exc
            raise
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode):
                raise PacketRejected("local target is not a regular file")
            if info.st_size > max_bytes:
                raise PacketRejected("local target exceeds size cap")
            os.fchmod(fd, 0o600)
            chunks: list[bytes] = []
            total = 0
            while total <= max_bytes:
                chunk = os.read(fd, min(65536, max_bytes + 1 - total))
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise PacketRejected("local target exceeds size cap")
                chunks.append(chunk)
            return b"".join(chunks)
        finally:
            os.close(fd)
    finally:
        os.close(dfd)


def _atomic_write(path: Path, payload: bytes, temp_observer: Callable[[Path], None] | None = None) -> None:
    """Create 0600 temp via openat, fsync, renameat, fsync dir; no chmod after."""
    dfd, leaf = _open_parent(path, create=True)
    temp_name = f".tlc-tmp-{os.getpid()}-{uuid.uuid4().hex}"
    temp_path = path.parent / temp_name
    fd = -1
    try:
        try:
            existing = os.lstat(leaf, dir_fd=dfd)
            if stat.S_ISLNK(existing.st_mode) or not stat.S_ISREG(existing.st_mode):
                raise PacketRejected("target may not be a symlink or non-regular file")
        except FileNotFoundError:
            pass

        flags = (
            os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC
            | getattr(os, "O_NOFOLLOW", 0)
        )
        fd = os.open(temp_name, flags, 0o600, dir_fd=dfd)
        os.fchmod(fd, 0o600)
        written = 0
        while written < len(payload):
            count = os.write(fd, payload[written:])
            if count <= 0:
                raise OSError("short write to local temp file")
            written += count
        os.fsync(fd)
        os.close(fd)
        fd = -1

        if temp_observer:
            temp_observer(temp_path)

        try:
            existing = os.lstat(leaf, dir_fd=dfd)
            if stat.S_ISLNK(existing.st_mode) or not stat.S_ISREG(existing.st_mode):
                raise PacketRejected("target may not be a symlink or non-regular file")
        except FileNotFoundError:
            pass

        os.replace(temp_name, leaf, src_dir_fd=dfd, dst_dir_fd=dfd)
        os.fsync(dfd)
    except Exception:
        if fd >= 0:
            os.close(fd)
        try:
            os.unlink(temp_name, dir_fd=dfd)
        except FileNotFoundError:
            pass
        raise
    finally:
        os.close(dfd)


class SavedStore:
    """Local-only saved IDs, ordered oldest to newest with a 100-ID cap."""

    def __init__(self, path: str | os.PathLike[str] | None = None) -> None:
        self.path = Path(path).expanduser() if path else default_saved_path()

    def load(self) -> list[int]:
        try:
            raw = _read_local(self.path, 256_000)
        except (OSError, PacketRejected, ValueError):
            return []
        if raw is None:
            return []
        try:
            payload = json.loads(raw.decode("utf-8"))
            ids = payload.get("ids") if isinstance(payload, dict) else None
            return _bounded_ids(ids)
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
            return []

    def save(self, ids: list[int]) -> list[int]:
        bounded = _bounded_ids(ids)
        payload = {"version": 1, "ids": bounded}
        raw = (json.dumps(payload, separators=(",", ":")) + "\n").encode("utf-8")
        _atomic_write(self.path, raw)
        return bounded

    def toggle(self, load_id: int) -> list[int]:
        if isinstance(load_id, bool) or not isinstance(load_id, int) or load_id <= 0:
            raise PacketRejected("saved load id must be a positive integer")
        ids = self.load()
        if load_id in ids:
            ids.remove(load_id)
        else:
            ids.append(load_id)
        return self.save(ids)


def write_packet(
    request: dict[str, Any], queue_dir: str | os.PathLike[str] | None = None
) -> tuple[dict[str, Any], Path]:
    """Atomically write one 0600 review packet under a 0700 queue directory."""
    if not isinstance(request, dict):
        raise PacketRejected("request must be a JSON object")
    if request.get("operatorReviewConfirmed") is not True:
        raise PacketRejected("operator review confirmation is required")
    load = request.get("load")
    if not isinstance(load, dict):
        load = request
    action = request.get("action")
    packet = build_packet(
        load,
        _text(action),
        operator_chr_confirmed=request.get("operatorChrConfirmed", False) is True,
        operator_review_confirmed=True,
        operator_notes=_text(request.get("operatorNotes", "")),
    )

    target = Path(queue_dir or request.get("queueDir") or default_queue_dir()).expanduser()
    final_path = target / (packet["packetId"] + ".json")
    raw = (json.dumps(packet, indent=2, sort_keys=False) + "\n").encode("utf-8")
    _atomic_write(final_path, raw)
    return packet, final_path


def _fetch_json(
    url: str,
    opener: Callable[..., Any] | None = None,
    timeout: int = REQUEST_TIMEOUT,
) -> Any:
    opener = opener or _DEFAULT_OPENER.open
    request = Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        method="GET",
    )
    try:
        response = opener(request, timeout=timeout)
    except TypeError:
        # Test doubles sometimes expose opener(request) only.
        response = opener(request)
    raw = response.read(MAX_RESPONSE_BYTES + 1)
    if len(raw) > MAX_RESPONSE_BYTES:
        raise FetchError("response exceeded size cap")
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise FetchError("response was not valid JSON") from exc


def _read_cache(path: Path) -> list[dict[str, Any]] | None:
    try:
        raw = _read_local(path, MAX_RESPONSE_BYTES)
        if raw is None:
            return None
        data = json.loads(raw.decode("utf-8"))
        posts = data.get("posts") if isinstance(data, dict) else None
        if isinstance(posts, list):
            return [p for p in posts if isinstance(p, dict)]
    except (OSError, PacketRejected, UnicodeDecodeError, json.JSONDecodeError):
        pass
    return None


def _cache_get(path: Path, key: str) -> dict[str, Any] | None:
    try:
        raw = _read_local(path, MAX_RESPONSE_BYTES)
        if raw is None:
            return None
        payload = json.loads(raw.decode("utf-8"))
        entries = payload.get("entries") if isinstance(payload, dict) else None
        item = entries.get(key) if isinstance(entries, dict) else None
        if not isinstance(item, dict):
            return None
        at = item.get("at")
        value = item.get("value")
        if not isinstance(at, (int, float)) or not isinstance(value, dict):
            return None
        if time.time() - float(at) > ROUTE_CACHE_TTL:
            return None
        return value
    except (OSError, PacketRejected, UnicodeDecodeError, json.JSONDecodeError):
        return None


def _cache_put(path: Path, key: str, value: dict[str, Any]) -> None:
    entries: dict[str, Any] = {}
    try:
        raw = _read_local(path, MAX_RESPONSE_BYTES)
        if raw is not None:
            payload = json.loads(raw.decode("utf-8"))
            current = payload.get("entries") if isinstance(payload, dict) else None
            if isinstance(current, dict):
                for item_key, item in current.items():
                    if not isinstance(item, dict):
                        continue
                    at = item.get("at")
                    if isinstance(at, (int, float)) and time.time() - float(at) <= ROUTE_CACHE_TTL:
                        entries[str(item_key)] = item
    except (OSError, PacketRejected, UnicodeDecodeError, json.JSONDecodeError):
        entries = {}
    entries[key] = {"at": time.time(), "value": value}
    if len(entries) > ROUTE_CACHE_MAX:
        ordered = sorted(entries.items(), key=lambda pair: pair[1].get("at", 0))
        entries = dict(ordered[-ROUTE_CACHE_MAX:])
    payload = {"version": 1, "entries": entries}
    raw = (json.dumps(payload, separators=(",", ":")) + "\n").encode("utf-8")
    _atomic_write(path, raw)


def _write_cache(path: Path, posts: list[dict[str, Any]]) -> None:
    payload = {"savedAt": _now_utc(), "posts": posts}
    raw = (
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode("utf-8")
    _atomic_write(path, raw)


def _route_cache_path(cache_dir: str | os.PathLike[str] | None) -> Path:
    root = Path(cache_dir).expanduser() if cache_dir else default_cache_dir()
    return root / "route-cache.json"


def _cache_key(*parts: Any) -> str:
    return "|".join(one_line(part, 160).lower() for part in parts)


def decode_polyline6(encoded: Any) -> list[list[float]]:
    """Decode a precision-1e6 encoded polyline into [lat, lng] pairs.

    Invalid or partial encodings fail closed to an empty list rather than
    producing a malformed route line.
    """
    if not isinstance(encoded, str) or not encoded:
        return []
    out: list[list[float]] = []
    index = 0
    lat = 0
    lng = 0
    length = len(encoded)
    try:
        while index < length:
            shift = 0
            delta = 0
            while True:
                if index >= length:
                    raise ValueError
                byte = ord(encoded[index]) - 63
                index += 1
                if byte < 0 or byte > 63:
                    raise ValueError
                delta |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
                if shift > 60:
                    raise ValueError
            lat += ~(delta >> 1) if (delta & 1) else (delta >> 1)
            shift = 0
            delta = 0
            while True:
                if index >= length:
                    raise ValueError
                byte = ord(encoded[index]) - 63
                index += 1
                if byte < 0 or byte > 63:
                    raise ValueError
                delta |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
                if shift > 60:
                    raise ValueError
            lng += ~(delta >> 1) if (delta & 1) else (delta >> 1)
            out.append([lat / 1_000_000.0, lng / 1_000_000.0])
    except (TypeError, ValueError):
        return []
    return out


def _route_xy_from_latlon(points: list[list[float]]) -> list[list[float]]:
    projected: list[list[float]] = []
    for point in points:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            continue
        lat = _number(point[0])
        lng = _number(point[1])
        if lat is None or lng is None:
            continue
        safe_lat = max(24.5, min(49.5, lat))
        safe_lng = max(-125.0, min(-66.5, lng))
        projected.append([
            22.0 + (safe_lng + 125.0) / 58.5 * 916.0,
            22.0 + (49.5 - safe_lat) / 25.0 * 476.0,
        ])
    return projected


def fetch_route(
    origin: str,
    dest: str,
    equipment: str,
    cache_dir: str | os.PathLike[str] | None = None,
    opener: Callable[..., Any] | None = None,
    server_url: str | None = None,
) -> dict[str, Any]:
    origin = one_line(origin, 160)
    dest = one_line(dest, 160)
    equipment = one_line(equipment, 40)
    if not origin or not dest:
        raise FetchError("origin and destination are required")
    if equipment not in ("Box Truck", "Power Only"):
        raise FetchError("route estimate is available for Box Truck and Power Only loads")
    key = _cache_key(origin, dest, equipment)
    path = _route_cache_path(cache_dir)
    cached = _cache_get(path, key)
    if cached is not None:
        cached_points = finite_points(cached.get("pointsXY"))
        if len(cached_points) < 2:
            cached_points = _route_xy_from_latlon(
                decode_polyline6(cached.get("polyline6")),
            )
        cached = dict(cached, pointsXY=cached_points)
        return dict(cached, cached=True, hasMiles=_number(cached.get("miles")) is not None)
    url = server_endpoint("/api/route", server_url) + "?" + urlencode(
        {"origin": origin, "dest": dest, "equipment": equipment},
        quote_via=quote,
    )
    try:
        data = _fetch_json(url, opener=opener)
    except Exception as exc:
        raise FetchError(str(exc)[:200]) from exc
    if not isinstance(data, dict) or data.get("ok") is not True:
        raise FetchError("route estimate unavailable")
    points_xy = finite_points(data.get("pointsXY"))
    if len(points_xy) < 2:
        points_xy = _route_xy_from_latlon(decode_polyline6(data.get("polyline6")))
    data = dict(
        data,
        hasMiles=_number(data.get("miles")) is not None,
        pointsXY=points_xy,
    )
    try:
        _cache_put(path, key, data)
    except (OSError, PacketRejected):
        pass
    return dict(data, cached=False)


def fetch_rates(
    origin: str,
    dest: str,
    equipment: str,
    cache_dir: str | os.PathLike[str] | None = None,
    opener: Callable[..., Any] | None = None,
    server_url: str | None = None,
) -> dict[str, Any]:
    origin = one_line(origin, 160)
    dest = one_line(dest, 160)
    equipment = one_line(equipment, 40)
    if not origin or not dest:
        raise FetchError("origin and destination are required")
    if equipment not in ("All", "Box Truck", "Power Only"):
        raise FetchError("unsupported equipment")
    key = "rates|" + _cache_key(origin, dest, equipment)
    path = _route_cache_path(cache_dir)
    cached = _cache_get(path, key)
    if cached is not None:
        cached = dict(
            cached,
            trend=_trend_entries(cached.get("trend")),
            trendNote=_text(cached.get("trendNote")),
        )
        return dict(cached, cached=True)
    url = server_endpoint("/api/rates", server_url) + "?" + urlencode(
        {"origin": origin, "dest": dest, "equipment": equipment},
        quote_via=quote,
    )
    try:
        data = _fetch_json(url, opener=opener)
    except Exception as exc:
        raise FetchError(str(exc)[:200]) from exc
    if not isinstance(data, dict) or data.get("ok") is not True:
        raise FetchError("observed rates unavailable")
    data = dict(data, trend=_trend_entries(data.get("trend")),
                trendNote=_text(data.get("trendNote")))
    try:
        _cache_put(path, key, data)
    except (OSError, PacketRejected):
        pass
    return dict(data, cached=False)


def load_board(
    cache_dir: str | os.PathLike[str] | None = None,
    opener: Callable[..., Any] | None = None,
    server_url: str | None = None,
) -> dict[str, Any]:
    """Fetch public posts, cache them, and probe config without exposing flags."""
    cache_path = Path(cache_dir).expanduser() / "posts.json" if cache_dir else default_cache_dir() / "posts.json"
    cached = _read_cache(cache_path)
    if cached is not None:
        cached = sanitize_posts(cached)

    try:
        data = _fetch_json(server_endpoint("/api/posts?limit=500", server_url), opener=opener)
        posts = data.get("posts") if isinstance(data, dict) else None
        if not isinstance(posts, list):
            raise FetchError("posts payload had no posts array")
        posts = [p for p in posts if isinstance(p, dict)][:MAX_POSTS]
        posts = sanitize_posts(posts)
        _write_cache(cache_path, posts)
        config_loaded = False
        factoring = ""
        express = False
        escrow_copy_state = ""
        escrow_live = None
        escrow_mock = None
        try:
            config = _fetch_json(server_endpoint("/api/config", server_url), opener=opener)
            if isinstance(config, dict):
                factoring = factoring_url(config.get("factoringUrl"))
                express = config.get("expressPayoutEnabled") is True
                escrow_copy_state = _text(config.get("escrowCopyState"))
                # Preserve raw values: escrow_copy itself requires the exact
                # bools True/False, so missing, string, int, or None fail closed.
                escrow_live = config.get("escrowLive")
                escrow_mock = config.get("escrowMock")
                config_loaded = True
        except Exception:
            # Config is advisory only; it must never hide the board.
            config_loaded = False
        return {
            "ok": True,
            "offline": False,
            "savedAt": _now_utc(),
            "posts": posts,
            "configLoaded": config_loaded,
            "factoringUrl": factoring,
            "expressPayoutEnabled": express,
            "escrowCopyState": escrow_copy_state,
            "escrowLive": escrow_live,
            "escrowMock": escrow_mock,
            "escrowIsLive": escrow_is_live(escrow_copy_state, escrow_live, escrow_mock),
            "escrowCopy": escrow_copy(escrow_copy_state, escrow_live, escrow_mock),
        }
    except Exception as exc:
        if cached:
            return {
                "ok": True,
                "offline": True,
                "savedAt": _now_utc(),
                "posts": cached,
                "configLoaded": False,
                "factoringUrl": "",
                "expressPayoutEnabled": False,
                "escrowCopyState": "",
                "escrowLive": None,
                "escrowMock": None,
                "escrowIsLive": False,
                "escrowCopy": ESCROW_NOT_LIVE_COPY,
                "error": str(exc)[:200],
            }
        raise FetchError(str(exc)[:200]) from exc
