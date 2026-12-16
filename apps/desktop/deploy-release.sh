#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
repo_dir=$(cd -- "$script_dir/../.." && pwd)
downloads_dir=${TYPECLUB_DOWNLOADS_DIR:?Set TYPECLUB_DOWNLOADS_DIR to the nginx downloads directory}
site_url=${TYPECLUB_SITE_URL:-https://type-club.ru}
mode=${1:-}
tag=${2:-}

if [[ $# != 2 || ! "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
    echo "Usage: bash apps/desktop/deploy-release.sh {start|sync} vX.Y.Z" >&2
    exit 2
fi

case "$mode" in
    start)
        cd "$repo_dir"
        python3 "$script_dir/release_tools.py" check "$tag"
        if [[ -n $(git status --porcelain) ]]; then
            echo 'The deployed checkout has uncommitted changes.' >&2
            exit 1
        fi

        commit=$(git rev-parse HEAD)
        remote_tag=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}")
        if [[ -n "$remote_tag" ]]; then
            remote_commit=$(awk '/\^\{\}$/ { peeled = $1 } NR == 1 { first = $1 } END { print peeled ? peeled : first }' <<< "$remote_tag")
            if [[ "$remote_commit" != "$commit" ]]; then
                echo "Remote tag $tag points to a different commit." >&2
                exit 1
            fi
        else
            remote_main=$(git ls-remote --exit-code origin refs/heads/main | cut -f1)
            if [[ "$remote_main" != "$commit" ]]; then
                echo 'The deployed commit differs from origin/main.' >&2
                exit 1
            fi
            curl --fail --silent --show-error --max-time 15 "${site_url%/}/api/health" |
                python3 -c 'import json, sys; sys.exit(json.load(sys.stdin).get("status") != "ok")'
            git push origin "HEAD:refs/tags/$tag"
        fi

        manifest_url="https://github.com/chebukeks/type-club-monorepo/releases/download/$tag/latest.json"
        deadline=$((SECONDS + 3600))
        until curl --head --fail --silent --location --max-time 15 "$manifest_url" >/dev/null; do
            if (( SECONDS >= deadline )); then
                echo "Release $tag is not available from this server. Check GitHub Actions and retry with sync." >&2
                exit 1
            fi
            sleep 15
        done
        ;;
    sync) ;;
    *)
        echo "Expected start or sync, got $mode" >&2
        exit 2
        ;;
esac

python3 "$script_dir/release_tools.py" sync "$tag" "$downloads_dir"
curl --fail --silent --show-error --max-time 15 "${site_url%/}/downloads/latest.json" |
    python3 -c 'import json, sys; sys.exit(json.load(sys.stdin)["version"] != sys.argv[1])' "${tag#v}"
echo "Verified $tag at ${site_url%/}/download"
if [[ -f "$downloads_dir/rust/latest.json" ]]; then
    curl --fail --silent --show-error --max-time 15 "${site_url%/}/downloads/rust/latest.json" |
        cmp - "$downloads_dir/rust/latest.json"
    echo "Verified signed Windows feed for $tag"
fi
