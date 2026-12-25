# inkspace tasks.
#
# Releases run in a container (scripts/release/Containerfile), in a fresh clone of
# this repo: the host needs only just, git and docker (or podman: set
# CONTAINER_ENGINE=podman). Export two tokens first:
#
#   NPM_TOKEN      npm granular access token, read and write for @inkspace
#   GITHUB_TOKEN   GitHub token with write access to this repository (Contents)
#
# Optionally NPM_OTP, a one-time code, if your npm token still asks for one.
# The same release also runs from GitHub Actions: .github/workflows/release.yml.

set shell := ["bash", "-euo", "pipefail", "-c"]

# List the recipes
default:
    @just --list

# Release the next patch, minor or major version: tag, push, publish to npm, GitHub release
release bump:
    scripts/release/run.sh {{ bump }}
    git pull --ff-only --quiet origin main
    git fetch --tags --quiet origin

# Do everything up to the push, then stop: nothing is pushed or published
release-dry-run bump:
    scripts/release/run.sh {{ bump }} --dry-run

# Finish a release whose push worked but whose npm publish or GitHub release didn't
release-resume:
    scripts/release/run.sh --resume
    git pull --ff-only --quiet origin main
    git fetch --tags --quiet origin
