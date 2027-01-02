#!/usr/bin/env bash
# Install this copy explicitly as root. Never run release scripts from downloaded commits.
set -euo pipefail
umask 077
cd /opt/eco-clock
exec 9>update.lock
flock -n 9 || exit 0
repo=quantrinhansu123/chamcongeconewai
url=https://github.com/$repo.git
export GIT_TERMINAL_PROMPT=0
main() { git ls-remote --exit-code "$url" refs/heads/main | cut -f1; }
sha=$(main)
[[ $sha =~ ^[0-9a-f]{40}$ ]]
revision=${sha:0:12}
old=$(sed -n 's/^CLOCK_REVISION=//p' .env)
[[ "$old" =~ ^[0-9a-f]{12}$ ]]
[[ "$revision" != "$old" ]] || exit 0
[[ ! -f paused && (! -f failed || $(cat failed) != "$sha") ]] || exit 0
status=$(curl --fail --silent --show-error --max-time 25 \
    "https://api.github.com/repos/$repo/actions/workflows/ci.yml/runs?event=push&branch=main&head_sha=$sha&per_page=1" |
    python3 -c 'import json,sys
runs=json.load(sys.stdin)["workflow_runs"]
if runs and runs[0]["head_sha"]==sys.argv[1] and runs[0]["head_repository"]["full_name"]==sys.argv[2]:
    print(runs[0]["conclusion"])' "$sha" "$repo")
[[ "$status" == success ]] || exit 0
[[ $(df --output=avail -k . | tail -1) -gt 10485760 ]] || { echo "Insufficient disk space"; exit 1; }
if [[ ! -d source.git ]]; then git init --quiet --bare source.git; fi
git -C source.git fetch --quiet --no-tags --depth 1 "$url" refs/heads/main
[[ $(git -C source.git rev-parse FETCH_HEAD) == "$sha" ]] || exit 0
echo "Preparing $revision"
# Only send backend sources to Docker. No production configuration is in the context.
git -C source.git archive "$sha" backend .dockerignore |
    docker build -q -t "eco-clock-api:$revision" -f backend/Dockerfile -
[[ $(main) == "$sha" && ! -f paused ]] || exit 0
cp .env .env.previous
sed "s/^CLOCK_REVISION=.*/CLOCK_REVISION=$revision/" .env.previous > .env.new
rollback() {
    trap - EXIT
    echo "Restoring $old"
    cp .env.previous .env.new
    mv .env.new .env
    echo "$sha" > failed
    docker compose up -d --no-deps --wait --wait-timeout 90 api
    exit 1
}
trap rollback EXIT
mv .env.new .env
docker compose up -d --no-deps --wait --wait-timeout 90 api
docker compose exec -T api python - <<'PY'
import json, os, urllib.request
def check(route):
    request = urllib.request.Request("http://127.0.0.1:8000/api/" + route,
        headers={"Authorization":"Bearer " + os.environ["FACE_ADMIN_API_KEY"]})
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.load(response)
assert check("operations")["version"] == os.environ["CLOCK_REVISION"]
assert check("identify/status")["has_compatible_employees"]
PY
healthy=false
for n in {1..5}; do
    if curl -sS --max-time 12 -D - -o /dev/null https://chamcongeco.huybipttv.workers.dev/api/session |
        tr -d '\r' | grep -iFx "x-eco-revision: $revision"; then healthy=true; break; fi
    sleep 3
done
$healthy
trap - EXIT
echo "Healthy $revision. Rollback revision $old."
docker image ls --format '{{.Tag}}' eco-clock-api | while read -r tag; do
    if [[ $tag =~ ^[0-9a-f]{12}$ && $tag != "$old" && $tag != "$revision" ]]; then
        docker image rm "eco-clock-api:$tag" >/dev/null || true
    fi
done
