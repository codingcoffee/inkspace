#!/usr/bin/env bash
# Runs scripts/release.ts inside the release container, in a fresh clone of the
# repository this is run from. Shared by the justfile and by
# .github/workflows/release.yml, so local and CI releases are the same.
#
#   scripts/release/run.sh <patch|minor|major> [--dry-run]
#
# Environment: NPM_TOKEN (or NODE_AUTH_TOKEN) and GITHUB_TOKEN (see scripts/release.ts), optionally
# NPM_OTP, CONTAINER_ENGINE (default docker), and RELEASE_GIT_NAME /
# RELEASE_GIT_EMAIL to override who authors the release commit.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

engine=${CONTAINER_ENGINE:-docker}
image=localhost/inkspace-release

branch=$(git symbolic-ref --short -q HEAD || echo "a detached HEAD")
if [[ "$branch" != main ]]; then
  echo "Releases are cut from main, but you're on $branch." >&2
  exit 1
fi

# Who authors the release commit: RELEASE_GIT_*, else your git identity, else on
# GitHub Actions the person who started the run.
name=${RELEASE_GIT_NAME:-$(git config user.name || true)}
email=${RELEASE_GIT_EMAIL:-$(git config user.email || true)}
if [[ -z "$name" || -z "$email" ]] && [[ -n "${GITHUB_ACTOR:-}" ]]; then
  name=$GITHUB_ACTOR
  email="${GITHUB_ACTOR_ID}+${GITHUB_ACTOR}@users.noreply.github.com"
fi
if [[ -z "$name" || -z "$email" ]]; then
  echo "Set git config user.name and user.email (or RELEASE_GIT_NAME / RELEASE_GIT_EMAIL)." >&2
  exit 1
fi

"$engine" build --quiet -t "$image" scripts/release > /dev/null

# A terminal gets -it, so npm can ask for a one-time password. Without one (CI),
# stdin stays closed and a prompt fails instead of waiting forever.
tty=()
[[ -t 0 && -t 1 ]] && tty=(-i -t)

exec "$engine" run --rm "${tty[@]}" \
  -v "$PWD:/repo:ro" \
  -v inkspace-release-cache:/cache \
  -e SOURCE_REPO=/repo \
  -e REPO_URL="$(git remote get-url origin)" \
  -e NPM_TOKEN -e NODE_AUTH_TOKEN -e GITHUB_TOKEN -e NPM_OTP \
  -e GIT_AUTHOR_NAME="$name" -e GIT_AUTHOR_EMAIL="$email" \
  -e GIT_COMMITTER_NAME="$name" -e GIT_COMMITTER_EMAIL="$email" \
  "$image" \
  sh -c 'git clone --quiet --no-hardlinks /repo /work/inkspace && cd /work/inkspace && exec bun scripts/release.ts "$@"' release "$@"
