#!/usr/bin/env bash
# Runs on the Linux release runner, after validation of all twelve packages.
set -euo pipefail
mode=${1:?}
tag=${2:?}
assets=${3:?}
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
version=${tag#v}
installer="$assets/TypeClub-Windows-$version.exe"
signer="${RUNNER_TEMP:?}/signer/node_modules/.bin/tauri"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
tools=apps/desktop
case "$mode" in
    verify)
        # A manual build must never see the release key or change the app's key.
        tools="$work/apps/desktop"
        mkdir -p "$tools/rust" "$tools/src-tauri"
        cp apps/desktop/release_tools.py "$tools/"
        cp apps/desktop/rust/verify-preview.mjs "$tools/rust/"
        "$signer" signer generate --ci -w "$work/key" >/dev/null
        python3 - "$work/key.pub" "$tools/src-tauri/tauri.conf.json" <<'PY'
import json, pathlib, sys
key = pathlib.Path(sys.argv[1]).read_text().strip()
pathlib.Path(sys.argv[2]).write_text(json.dumps({"plugins": {"updater": {"pubkey": key}}}))
PY
        ;;
    release)
        : "${TAURI_SIGNING_PRIVATE_KEY:?Missing Tauri release key}"
        (umask 077; printf '%s' "$TAURI_SIGNING_PRIVATE_KEY" > "$work/key")
        unset TAURI_SIGNING_PRIVATE_KEY
        ;;
    *) exit 2 ;;
esac
for package in "$installer" "$assets/TypeClub-Windows-$version.zip" "$assets"/*.AppImage "$assets"/*.dmg; do
    "$signer" signer sign -f "$work/key" --app-version "$version" "$package" >/dev/null
done
rm -f -- "$work/key"
python3 "$tools/release_tools.py" sync "$tag" "$work/site" --assets "$assets"
cmp "$assets/latest.json" "$work/site/latest.json"
test -s "$work/site/rust/latest.json"
