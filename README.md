# TLC Loads Dispatch — Omarchy 4 Quickshell plugin

`trackwell0.dispatch` v0.3.0, Phase 1 (zero-backend). This is a local-only
read-only load browser with a review-gated packet queue. It does not approve,
book, dispatch, email, text, call, post, or promise a rate.

## What it does

- A `BarWidget` pill displays the live open-load count and a saved-copy marker
  when the board is offline.
- The embedded `KeyboardPanel` provides search over lane, equipment, company,
  commodity, truck length, status, and ID; six equipment chips with counts;
  load-size, pickup-window, max-length, max-weight and min-RPM filters; Rated
  Only and Saved filters; and Newest / Highest Rate / Best $/mi / Pickup
  Soonest / Shortest Haul sorting.
- Local saved loads are stored at `$XDG_STATE_HOME/trackwell/saved-loads.json`
  (or `~/.local/state/trackwell/saved-loads.json`), capped at 100.
- The load detail pane shows only posted read-only fields; posted phone and
  email are text, never clickable actions.
- **Copy summary** is explicit-tap only and writes a two-line factual summary
  through fixed-argument `wl-copy`; company and contact fields are omitted.
- **Find Backhauls** is a local board-data estimate with same-state fallback;
  it makes no radius/mile claim when coordinates are absent.
- `Dispatch Initiate` and `Book Load` prepare a local review packet only. There
  is no local approve action and no booking/dispatch request.
- The plugin's authoritative logic is `plugin/lib/dispatch_core.py`, called by
  `plugin/bin/tlc-fetch`, `plugin/bin/tlc-queue`, and `plugin/bin/tlc-saved`.
  The QML calls those helpers through Quickshell `Process`; tests exercise the
  same helper path.

## Read-only network path

`plugin/bin/tlc-fetch` performs:

- one browser-compatible `GET /api/posts?limit=500` on the selected server origin;
- one non-fatal `GET /api/config` on that origin;
- fixed-argument `GET /api/route` and `GET /api/rates` helpers for the selected
  load on that origin;

The default origin is `https://tlcloads.com`. A compatible custom origin can be
saved in the plugin Settings panel or `~/.config/trackwell/server.json`
(mode `0600`, atomic write; override with `TLC_SERVER_CONFIG`). Reset removes
the file and returns to the default. Debug-only localhost cleartext is limited
to `localhost`, `127.0.0.1`, and `[::1]`; release/default behavior is HTTPS-only.
- a 15-second timeout and a 2 MiB response cap;
- a 64-entry / 30-minute route/rates cache at
  `${XDG_CACHE_HOME:-~/.cache}/tlc-loads-dispatch/route-cache.json`;
- an XDG JSON cache at
  `${XDG_CACHE_HOME:-~/.cache}/tlc-loads-dispatch/posts.json`;
- no config values in its public output except `configLoaded`, an allowlisted
  `factoringUrl`, and `expressPayoutEnabled`. Any `escrowLive`/`btc_live` flag
  is ignored and never shown as a live claim.

If the posts request fails, a valid cache is returned with `offline: true` so
cached loads remain visible. If neither live response nor cache is available,
the helper exits non-zero with a compact error.

## Local review queue

Default:

```text
${XDG_STATE_HOME:-~/.local/state}/trackwell/dispatch-queue/
```

The directory is created `0700`; each packet is written atomically and is
`0600`. Override with `TLC_DISPATCH_QUEUE_DIR` or the plugin setting
`queueDir`, or pass `--queue-dir` to the helper. Tests always use a temporary
directory and never touch the user's state directory.

Packet schema version 1 includes: `schemaVersion`, `packetId`, `createdAtUtc`,
`action` (`dispatch_initiate` or `book_load`), `status: "ready_for_review"`,
`loadId`, `origin`, `destination`, `pickupDate`, `equipment`, `rateDisplay`,
`ratePromised: false`, `outboundSent: false`, `brokerCompany`, `boardPoster`,
`sourceRef`, `chrDetected`, `chrMatches`, `operatorChrConfirmed`,
`operatorReviewConfirmed`, `requiredApprover`, and `operatorNotes`.

The operator must check the review confirmation before either action is sent
to the helper. The helper repeats that check and refuses to write when it is
false. The operator may also manually confirm C.H. Robinson status; a detected
indicator routes to the C.H. Robinson approval route regardless of that checkbox.

## C.H. Robinson gate

The heuristic scans `company`, `boardPoster`, `notes`, `brokerEmail`, and
`sourceRef` case-insensitively for C.H. Robinson indicators, including
`C.H. Robinson`, `C.?H.? Robinson`, `chrobinson.com`, and standalone `CHR`.
The packet records the matched field names in `chrMatches`.

| Route | Required approver |
|---|---|
| Any C.H. Robinson indicator or manual operator confirmation | C.H. Robinson route |
| Otherwise | Dispatch-desk route |

No packet is an approval. UI text always states that nothing was sent or
booked.

## License

This project is licensed under the Apache License, Version 2.0. See `LICENSE`.

## Compliance copy

The panel displays:

> Escrow is not live — that section is a demonstration of how it would work.

> Trackwell Logistics is a dispatch agency, not a broker. Rates and loads are
> subject to confirmation; the dispatch desk approves every load, and C.H.
> Robinson loads follow a separate approval route.

## Files

```text
plugin/manifest.json       Omarchy 4 schemaVersion 1 manifest
plugin/BarWidget.qml       bar pill, fetch timer, panel injection
plugin/Panel.qml           KeyboardPanel board, filters, detail, queue actions
plugin/FilterButton.qml    themed filter chip
plugin/Model.js            display/filter/CHR helpers used by QML
plugin/lib/dispatch_core.py  authoritative fetch/queue/CHR logic
plugin/bin/tlc-fetch       executable read-only board helper
plugin/bin/tlc-route       executable read-only route helper
plugin/bin/tlc-rates       executable read-only observed-rates helper
plugin/bin/tlc-queue       executable local packet helper
plugin/bin/tlc-saved       executable local saved-load helper
scripts/install-local.sh   staged install helper; not run by this work
tests/test_dispatch.py     Python contract/fetch/queue tests
tests/test_model.cjs       Node tests for QML Model.js
```

## Validation and tests

From this repository:

```bash
python3 -m unittest discover -s tests -p 'test_*.py' -v
node tests/test_model.cjs
omarchy plugin validate ./plugin
/usr/lib/qt6/bin/qmllint --unqualified disable \
  -I "$(mktemp -d ...)" -I plugin plugin/*.qml
```

The QML lint needs the local shell module path. A convenient import tree is:

```bash
tmp=$(mktemp -d)
mkdir -p "$tmp/qs"
ln -s /usr/share/omarchy/shell/Commons "$tmp/qs/Commons"
ln -s /usr/share/omarchy/shell/Ui "$tmp/qs/Ui"
/usr/lib/qt6/bin/qmllint --unqualified disable -I "$tmp" -I plugin plugin/*.qml
```

`qmllint` exits 0. It reports Qt/Quickshell type-information warnings for
dynamic Loader members and singleton properties; there are no syntax errors.

## Installation (staged, not executed)

Do not install until the operator has approved the exact visual result and the
candidate keybind has been checked for a conflict.

Target:

```text
${XDG_CONFIG_HOME:-~/.config}/omarchy/plugins/trackwell0.dispatch
```

`scripts/install-local.sh` is a dry-run by default. It prints the two commands
needed to install and enable the plugin; it does not run them. Candidate
keybind: `SUPER+SHIFT+T`. Verify it is free in the active Hyprland/Omarchy
configuration before binding; this repository does not write any keybind or
Omarchy configuration.

After an approved copy, enable it with `omarchy plugin enable
trackwell0.dispatch` (the command takes an optional placement, not `--yes`),
then place the bar widget. Updating plugin files while the shell is running
does not recreate live bar-widget instances; run `omarchy restart shell`
after updating. No shell install was performed in this work.

## Safety boundaries

- Read-only GETs only; no POST, email, SMS, call, form submission, or remote
  push.
- No spending, signing, key generation, escrow action, or rate promise.
- No production deploy, backend write, or database write.
- No entity-suffix claims and no affirmative broker-role claim.
- No secrets are read or printed.

## Same-user storage boundary

Queue, saved, and cache writes use directory-fd `openat`/`O_NOFOLLOW` traversal,
`fstat` regular-file checks, `fchmod(0600)` before writing, `os.replace` with
directory fds, and directory `fsync`; there is no post-rename chmod. This
prevents symlink swaps in the traversed parent path. It is same-user hardening,
not a boundary against a process already running as the same user with write
access to the private directory.

#
## Support

Built in public. The build log is a six-minute podcast: https://tlcloads.com/podcast/
Send sats directly: https://tlcloads.com/podcast/#send-sats — tips/boosts only, not a freight payment, dispatch fee, or escrow.
Lightning Address: podcast@tlcloads.com
Lightning node (keysend): 0229bdcd00af49f5f8467fb16f5cd1c85c2cd50a3913744e7f17fb5d3834a167ca
The show's Podcasting 2.0 value block splits to the same node, so a boost is the tip jar.
No sponsorship, no paid tier — the software stays free.
