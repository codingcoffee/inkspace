# inkspace tasks.
#
# Releases run in a container (scripts/release/Containerfile), in a fresh clone of
# this repo: the host needs only just, git and docker (or podman). Export two tokens
# first:
#
#   NPM_TOKEN      npm granular access token, read and write for @inkspace
#   GITHUB_TOKEN   GitHub token with write access to this repository (Contents)
#
# Optionally NPM_OTP, a one-time code, if your npm token still asks for one.

set shell := ["bash", "-euo", "pipefail", "-c"]

engine := env("CONTAINER_ENGINE", "docker")
image := "localhost/inkspace-release"

# List the recipes
default:
    @just --list

# Release the next patch, minor or major version: tag, push, publish to npm, GitHub release
release bump: _release-image
    @just _release-run {{ bump }}
    git pull --ff-only --quiet origin main
    git fetch --tags --quiet origin

# Do everything up to the push, then stop: nothing is pushed or published
release-dry-run bump: _release-image
    @just _release-run {{ bump }} --dry-run

# Finish a release whose push worked but whose npm publish or GitHub release didn't
release-resume: _release-image
    @just _release-run --resume
    git pull --ff-only --quiet origin main
    git fetch --tags --quiet origin

_release-image:
    @{{ engine }} build --quiet -t {{ image }} scripts/release > /dev/null

_release-run *args:
    #!/usr/bin/env bash
    set -euo pipefail
    branch=$(git symbolic-ref --short HEAD)
    [[ "$branch" == main ]] || { echo "Releases are cut from main, but you're on $branch." >&2; exit 1; }
    tty=(); [[ -t 0 && -t 1 ]] && tty=(-t)
    name=$(git config user.name); email=$(git config user.email)
    {{ engine }} run --rm -i "${tty[@]}" \
      -v "$PWD:/repo:ro" \
      -v inkspace-release-cache:/cache \
      -e SOURCE_REPO=/repo \
      -e REPO_URL="$(git remote get-url origin)" \
      -e NPM_TOKEN -e GITHUB_TOKEN -e NPM_OTP \
      -e GIT_AUTHOR_NAME="$name" -e GIT_AUTHOR_EMAIL="$email" \
      -e GIT_COMMITTER_NAME="$name" -e GIT_COMMITTER_EMAIL="$email" \
      {{ image }} \
      sh -c 'git clone --quiet --no-hardlinks /repo /work/inkspace && cd /work/inkspace && exec bun scripts/release.ts "$@"' release {{ args }}
