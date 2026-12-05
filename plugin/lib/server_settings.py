"""Local server-origin settings for the read-only Quickshell plugin.

Only an origin is stored. No credentials, cookies, or provider secrets belong here.
The path is injectable for tests; the default is ~/.config/trackwell/server.json.
"""
from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

DEFAULT_SERVER_URL = "https://tlcloads.com"
SERVER_CONFIG_ENV = "TLC_SERVER_CONFIG"
SERVER_FILE_NAME = "server.json"
DEBUG_HTTP_HOSTS = {"localhost", "127.0.0.1", "::1"}
_ZERO_PORT = re.compile(r"://(?:\[[^\]]+\]|[^/?#:]+):0[0-9]")


def default_server_path() -> Path:
    override = os.environ.get(SERVER_CONFIG_ENV)
    if override:
        return Path(override).expanduser()
    config = os.environ.get("XDG_CONFIG_HOME")
    base = Path(config).expanduser() if config else Path.home() / ".config"
    return base / "trackwell" / SERVER_FILE_NAME


def normalize(raw: object, allow_cleartext: bool = False) -> str:
    value = "" if raw is None else str(raw).strip()
    if not value or len(value) > 2048:
        return ""
    if any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F for ch in value):
        return ""
    if _ZERO_PORT.search(value):
        return ""

    try:
        parsed = urlsplit(value)
    except ValueError:
        return ""
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    if not host or host.startswith(".") or host.endswith(".") or ".." in host:
        return ""
    if parsed.username is not None or parsed.password is not None:
        return ""
    if parsed.query or parsed.fragment:
        return ""
    if parsed.path not in ("", "/"):
        return ""

    try:
        port = parsed.port
    except ValueError:
        return ""
    if port is not None and not (1 <= port <= 65535):
        return ""

    local = host in DEBUG_HTTP_HOSTS
    if scheme == "https":
        pass
    elif scheme == "http" and allow_cleartext and local:
        pass
    else:
        return ""

    host_out = f"[{host}]" if ":" in host else host
    default_port = 443 if scheme == "https" else 80
    port_out = "" if port in (None, default_port) else f":{port}"
    return f"{scheme}://{host_out}{port_out}"


def load_server_url(path: str | os.PathLike[str] | None = None,
                    allow_cleartext: bool = False) -> str:
    target = Path(path).expanduser() if path else default_server_path()
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
        clean = normalize(data.get("baseUrl") if isinstance(data, dict) else None,
                          allow_cleartext)
        return clean or DEFAULT_SERVER_URL
    except (OSError, ValueError, TypeError):
        return DEFAULT_SERVER_URL


def save_server_url(raw: str, path: str | os.PathLike[str] | None = None,
                    allow_cleartext: bool = False) -> bool:
    clean = normalize(raw, allow_cleartext)
    if not clean:
        return False
    target = Path(path).expanduser() if path else default_server_path()
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    payload = (json.dumps({"baseUrl": clean}, sort_keys=True) + "\n").encode("utf-8")
    fd = -1
    temp_name = ""
    try:
        fd, temp_name = tempfile.mkstemp(prefix=".tlc-server-", dir=target.parent)
        os.fchmod(fd, 0o600)
        os.write(fd, payload)
        os.fsync(fd)
        os.close(fd)
        fd = -1
        os.replace(temp_name, target)
        os.chmod(target, 0o600)
        return True
    except OSError:
        return False
    finally:
        if fd >= 0:
            os.close(fd)
        if temp_name:
            try:
                os.unlink(temp_name)
            except FileNotFoundError:
                pass


def reset_server_url(path: str | os.PathLike[str] | None = None) -> str:
    target = Path(path).expanduser() if path else default_server_path()
    try:
        target.unlink()
    except FileNotFoundError:
        pass
    return DEFAULT_SERVER_URL


def version_url(raw: str, allow_cleartext: bool = False) -> str:
    clean = normalize(raw, allow_cleartext)
    return f"{clean}/app/version.json" if clean else ""


def endpoint(raw_base: str, path: str, allow_cleartext: bool = False) -> str:
    clean = normalize(raw_base, allow_cleartext)
    return f"{clean}{path}" if clean else ""
