#!/usr/bin/env bun
/**
 * Cuts a release. `just release <patch|minor|major>` runs this inside the release
 * container (scripts/release/Containerfile), in a fresh clone of your local repo:
 *
 *   1. checks   main is clean and matches GitHub, the new tag and npm versions are
 *               unused, and both tokens work
 *   2. tests    installs, type-checks and runs the tests, the Go package's too
 *   3. builds   bumps every package to the next version, builds them and checks
 *               the tarballs in a fresh app (scripts/check-packages.ts)
 *   4. pushes   commits "chore(release): vX.Y.Z", tags it vX.Y.Z, go/vX.Y.Z and
 *               go/engine/vX.Y.Z (the Go modules in go/ and go/engine/, which Go
 *               fetches straight from GitHub by tag), pushes them
 *   5. npm      publishes the packages to npm
 *   6. GitHub   creates the release, with the commits since the previous release as
 *               its notes (GitHub attaches the source archives itself)
 *
 * Nothing leaves the container before step 4, so a failure up to there changes nothing.
 *
 *   bun scripts/release.ts <patch|minor|major> [--dry-run]
 *
 * If the newest release was pushed but its publishing didn't finish (a package
 * missing on npm, or no GitHub release), the next run finishes that release
 * instead of cutting a new one. Run it again afterwards for the new version.
 *
 * Environment: REPO_URL (the GitHub remote), GITHUB_TOKEN, NODE_AUTH_TOKEN (or
 * NPM_TOKEN; the npm token, NODE_AUTH_TOKEN wins), optionally
 * NPM_OTP, SOURCE_REPO (the mounted repo this was cloned from), and the GIT_AUTHOR_* /
 * GIT_COMMITTER_* identity for the release commit.
 */
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { $ } from 'bun'

/** Publish order: each package after the ones it depends on. */
const PACKAGES = ['core', 'element', 'react', 'vue', 'svelte', 'mcp', 'server']
const BUMPS = ['patch', 'minor', 'major'] as const
type Bump = (typeof BUMPS)[number]

const root = resolve(import.meta.dir, '..')
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const bump = args.find((a) => !a.startsWith('--')) as Bump | undefined

const env = process.env
const GITHUB_TOKEN = env.GITHUB_TOKEN ?? ''
// The workflow sets NODE_AUTH_TOKEN; a local `just release` uses your NPM_TOKEN.
const NPM_TOKEN = env.NODE_AUTH_TOKEN || env.NPM_TOKEN || ''

$.cwd(root)
// Never prompt for credentials: fail instead. bun expands ${NODE_AUTH_TOKEN} in .npmrc.
$.env({ ...env, NODE_AUTH_TOKEN: NPM_TOKEN, GIT_TERMINAL_PROMPT: '0' })

class ReleaseError extends Error {}
const die = (msg: string): never => {
  throw new ReleaseError(msg)
}

let stage: 'local' | 'pushed' | 'published' = 'local'

function step(title: string) {
  console.log(`\n\x1b[1m▸ ${title}\x1b[0m`)
}
function ok(msg: string) {
  console.log(`  ✓ ${msg}`)
}

// ── GitHub ──────────────────────────────────────────────────────────────────

interface Remote {
  host: string
  owner: string
  repo: string
  web: string
  api: string
}

function parseRemote(url: string): Remote {
  const m =
    url.match(/^https?:\/\/(?:[^@/]+@)?([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/) ??
    url.match(/^(?:ssh:\/\/)?git@([^:/]+)[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/)
  if (!m) die(`Can't tell which GitHub repository "${url}" is. Set REPO_URL to its https URL.`)
  const [, host, owner, repo] = m!
  return {
    host: host!,
    owner: owner!,
    repo: repo!,
    web: `https://${host}/${owner}/${repo}`,
    api: host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`,
  }
}

/** The public repository, from package.json: used for the links in notes and output.
 *  (Git and API traffic go through REPO_URL, which may be a proxy in front of GitHub.) */
async function publicRepo(): Promise<Remote> {
  const url = (await Bun.file(manifestPath('core')).json()).repository?.url as string | undefined
  if (!url) die('packages/core/package.json has no repository.url.')
  return parseRemote(url!.replace(/^git\+/, ''))
}

async function github(remote: Remote, path: string, init: RequestInit = {}) {
  const res = await fetch(`${remote.api}/repos/${remote.owner}/${remote.repo}${path}`, {
    ...init,
    // A redirect means the repository was renamed. Following it would turn a POST
    // into a GET that "succeeds" without creating anything.
    redirect: 'manual',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${GITHUB_TOKEN}`,
      'content-type': 'application/json',
      ...init.headers,
    },
  })
  return res
}

// ── Versions ────────────────────────────────────────────────────────────────

const manifestPath = (name: string) => join(root, 'packages', name, 'package.json')

async function currentVersion(): Promise<string> {
  const versions = new Set<string>()
  for (const name of PACKAGES) versions.add((await Bun.file(manifestPath(name)).json()).version)
  if (versions.size !== 1) die(`The packages don't share one version (${[...versions].join(', ')}). Set them all to the same version first.`)
  return [...versions][0]!
}

function nextVersion(version: string, kind: Bump): string {
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)$/)
  if (!m) die(`Can't bump "${version}": expected MAJOR.MINOR.PATCH.`)
  let [major, minor, patch] = m!.slice(1).map(Number) as [number, number, number]
  if (kind === 'major') [major, minor, patch] = [major + 1, 0, 0]
  else if (kind === 'minor') [minor, patch] = [minor + 1, 0]
  else patch++
  return `${major}.${minor}.${patch}`
}

const GO_ENGINE_MOD = 'go/engine/go.mod'

/**
 * Point a go.mod's requirement on the Go package at `version`, in either form:
 * `require github.com/codingcoffee/inkspace/go vX` or a line in a `require ( … )` block.
 * Undefined if there is no such requirement.
 */
export function setGoRequire(mod: string, version: string): string | undefined {
  const re = /^(\s*(?:require\s+)?github\.com\/codingcoffee\/inkspace\/go)\s+v\S+[ \t]*$/m
  return re.test(mod) ? mod.replace(re, `$1 v${version}`) : undefined
}

async function setVersion(version: string) {
  for (const name of PACKAGES) {
    const path = manifestPath(name)
    const manifest = await Bun.file(path).json()
    manifest.version = version
    await Bun.write(path, JSON.stringify(manifest, null, 2) + '\n')
  }
  // The engine module requires the Go package of the same release.
  const mod = join(root, GO_ENGINE_MOD)
  const text = await Bun.file(mod).text()
  const next = setGoRequire(text, version) ?? die(`Couldn't set the Go package version in ${GO_ENGINE_MOD}.`)
  await Bun.write(mod, next)
}

async function publishedOnNpm(pkg: string, version: string): Promise<boolean> {
  const res = await fetch(`https://registry.npmjs.org/${pkg.replace('/', '%2f')}`)
  if (res.status === 404) return false
  if (!res.ok) die(`Couldn't check ${pkg} on npm (HTTP ${res.status}).`)
  const body = (await res.json()) as { versions?: Record<string, unknown> }
  return !!body.versions?.[version]
}

// ── Git ─────────────────────────────────────────────────────────────────────

async function git(...a: string[]) {
  return (await $`git ${a}`.quiet().text()).trim()
}
async function tryGit(...a: string[]): Promise<string | null> {
  const r = await $`git ${a}`.quiet().nothrow()
  return r.exitCode === 0 ? r.stdout.toString().trim() : null
}

/** The commits between the previous release and `to`, as release notes. */
async function releaseNotes(remote: Remote, to: string, tag: string, previous: string | null): Promise<string> {
  const range = previous ? `${previous}..${to}` : to
  const log = await git('log', '--no-merges', '--format=%h%x09%s', range)
  const lines = log
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t') as [string, string])
    .filter(([, subject]) => !/^(chore\(release\): |Release )v\d/.test(subject))
    .map(([sha, subject]) => `- ${subject} (${sha})`)
  const out = [previous ? '## Changes' : '## Changes since the start', '', ...(lines.length ? lines : ['- No changes besides the version bump.'])]
  if (previous) out.push('', `**Full changelog**: ${remote.web}/compare/${previous}...${tag}`)
  return out.join('\n') + '\n'
}

// ── Steps ───────────────────────────────────────────────────────────────────

async function setUpAuth(remote: Remote) {
  // Push over HTTPS with the token. The helper reads $GITHUB_TOKEN when git asks,
  // so the token never lands in a file or on a command line.
  await git('remote', 'set-url', 'origin', `${remote.web}.git`)
  await git('config', 'credential.helper', '')
  await git('config', '--add', 'credential.helper', '!f() { test "$1" = get && echo username=x-access-token && echo "password=$GITHUB_TOKEN"; }; f')
  // bun reads the token from the environment when it publishes; ${NODE_AUTH_TOKEN}
  // is expanded by bun, not written out.
  await Bun.write(join(homedir(), '.npmrc'), '//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n')
}

async function checkTokens(remote: Remote, required: boolean) {
  if (GITHUB_TOKEN) {
    const res = await github(remote, '')
    if (res.status === 401) die('GITHUB_TOKEN was rejected by GitHub. Create a new token with write access to the repository.')
    if (res.status === 301 || res.status === 302 || res.status === 307)
      die(`${remote.owner}/${remote.repo} has moved (renamed?). Point the git remote at its new name: git remote set-url origin <new url>`)
    if (!res.ok) die(`GitHub answered HTTP ${res.status} for ${remote.web}. Check GITHUB_TOKEN can see the repository.`)
    // Ask git, not the API: the API's `permissions` field says push: false for the
    // GitHub Actions token even when the workflow grants contents: write. A dry-run
    // push of a new branch needs write access and changes nothing.
    const push = await $`git push --dry-run --quiet origin HEAD:refs/heads/inkspace-release-check`.quiet().nothrow()
    if (push.exitCode !== 0)
      die(
        `GITHUB_TOKEN can read ${remote.web} but can't push to it. A personal token needs Contents: read and write; ` +
          `on GitHub Actions the workflow needs permissions: contents: write, and a protected main must let GitHub Actions push.\n` +
          push.stderr.toString().trim(),
      )
    ok(`GitHub token can push to ${remote.owner}/${remote.repo}`)
  } else if (required) die('GITHUB_TOKEN is not set. Export a GitHub token with write access to the repository.')
  else console.log('  · GITHUB_TOKEN not set: skipping the GitHub checks (dry run)')

  if (NPM_TOKEN) {
    const who = await $`bun pm whoami`.quiet().nothrow()
    if (who.exitCode !== 0) die('The npm token (NODE_AUTH_TOKEN or NPM_TOKEN) was rejected by npm. Create a new granular access token with read and write access to @inkspace.')
    ok(`npm token belongs to ${who.stdout.toString().trim()}`)
  } else if (required) die('No npm token: set NPM_TOKEN (or NODE_AUTH_TOKEN) to an npm token that can publish to @inkspace.')
  else console.log('  · No npm token set: skipping the npm checks (dry run)')
}

async function checkRepo() {
  const source = env.SOURCE_REPO
  if (source) {
    const dirty = (await $`git --no-optional-locks -C ${source} status --porcelain --untracked-files=no`.quiet().text()).trim()
    if (dirty && dryRun) console.log('  · You have uncommitted changes; the dry run uses your commits only.')
    else if (dirty) die(`You have uncommitted changes:\n${dirty}\nCommit or stash them first. Releases are built from commits only.`)
  }
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD')
  if (branch !== 'main') die(`Releases are cut from main, but you're on "${branch}".`)

  const fetched = await $`git fetch --quiet --tags --force origin main`.quiet().nothrow()
  if (fetched.exitCode !== 0) die(`Couldn't fetch from GitHub:\n${fetched.stderr.toString().trim()}`)
  const [head, remote] = [await git('rev-parse', 'HEAD'), await git('rev-parse', 'FETCH_HEAD')]
  if (head !== remote) {
    const ahead = await git('rev-list', '--count', `${remote}..${head}`)
    const behind = await git('rev-list', '--count', `${head}..${remote}`)
    const msg = `Your main and GitHub's main differ (${ahead} commits ahead, ${behind} behind).`
    if (!dryRun) die(`${msg} Push or pull so they match, then release.`)
    console.log(`  · ${msg} Fine for a dry run; a real release needs them to match.`)
    return
  }
  ok(`main is clean and matches GitHub (${head.slice(0, 7)})`)
}

async function testAndBuild(version: string | null) {
  step('Installing and testing')
  await $`bun install --frozen-lockfile`
  await $`bun run typecheck`
  await $`bun test`
  await $`bun scripts/build-go-engine.ts --check`
  await $`go -C go vet ./...`
  await $`go -C go test ./...`
  await $`go -C go/engine vet ./...`
  await $`go -C go/engine test ./...`

  step(version ? `Building ${version}` : 'Building')
  if (version) {
    await setVersion(version)
    // bun.lock records the workspace versions too.
    await $`bun install`.quiet()
    ok(`all ${PACKAGES.length} packages are now ${version}`)
  }
  await $`bun scripts/build-packages.ts`
  await $`bun scripts/check-packages.ts`
}

async function publish(version: string) {
  step(`Publishing ${version} to npm`)
  const otp = env.NPM_OTP ? ['--otp', env.NPM_OTP] : []
  for (const name of PACKAGES) {
    const pkg = `@inkspace/${name}`
    if (await publishedOnNpm(pkg, version)) {
      ok(`${pkg}@${version} is already on npm`)
      continue
    }
    // Without a terminal (GitHub Actions) nobody can answer npm's 2FA prompt, so
    // stdin is closed and a stuck publish is stopped instead of hanging the job.
    const interactive = !!process.stdin.isTTY
    const proc = Bun.spawn(['bun', 'publish', '--access', 'public', ...otp], {
      cwd: join(root, 'packages', name),
      stdin: interactive ? 'inherit' : 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
      timeout: interactive ? undefined : 3 * 60_000,
    })
    if ((await proc.exited) !== 0)
      die(
        `npm didn't publish ${pkg}@${version}.` +
          (interactive
            ? ''
            : ' If it asked you to authenticate, your account has 2FA on and the npm token can\'t skip it: create a granular ' +
              'access token with read and write access to @inkspace and "Bypass two-factor authentication" ticked, and use that.'),
      )
    ok(`published ${pkg}@${version}`)
  }
  stage = 'published'
}

async function githubRelease(remote: Remote, tag: string, notes: string) {
  step(`Creating the GitHub release ${tag}`)
  const existing = await github(remote, `/releases/tags/${tag}`)
  if (existing.status === 200) {
    ok(`the release ${tag} already exists`)
    return
  }
  const res = await github(remote, '/releases', {
    method: 'POST',
    body: JSON.stringify({ tag_name: tag, name: tag, body: notes, draft: false, prerelease: false }),
  })
  if (res.status !== 201) die(`GitHub didn't create the release (HTTP ${res.status}): ${await res.text()}`)
  ok(String(((await res.json()) as { html_url?: string }).html_url ?? tag))
}

// ── Main ────────────────────────────────────────────────────────────────────

async function release() {
  if (!bump || !BUMPS.includes(bump)) die('Usage: just release <patch|minor|major>')
  const remote = parseRemote(env.REPO_URL || (await git('remote', 'get-url', 'origin')))
  const site = await publicRepo()

  step('Checking')
  await setUpAuth(remote)
  await checkTokens(remote, !dryRun)
  await checkRepo()

  const unfinished = await unfinishedRelease(remote)
  if (unfinished) return finish(remote, site, unfinished)

  const current = await currentVersion()
  const version = nextVersion(current, bump!)
  const tag = `v${version}`
  // The Go module in go/ is versioned by a prefixed tag on the same commit.
  const goTag = `go/${tag}`
  const goEngineTag = `go/engine/${tag}`
  for (const t of [tag, goTag, goEngineTag]) if (await tryGit('rev-parse', '-q', '--verify', `refs/tags/${t}`)) die(`The tag ${t} already exists.`)
  for (const name of PACKAGES) if (await publishedOnNpm(`@inkspace/${name}`, version)) die(`@inkspace/${name}@${version} is already on npm.`)
  const previous = await tryGit('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD')
  ok(`${current} → ${version} (${bump}); previous release: ${previous ?? 'none'}`)

  const notes = await releaseNotes(site, 'HEAD', tag, previous)
  await testAndBuild(version)

  step(`Committing and tagging ${tag}`)
  await $`git add ${PACKAGES.map((n) => `packages/${n}/package.json`)} bun.lock ${GO_ENGINE_MOD}`.quiet()
  await $`git commit --quiet -m ${`chore(release): ${tag}`} -m ${`Bump all ${PACKAGES.length} @inkspace packages to ${version}.`}`
  await $`git tag -a ${tag} -m ${tag}`
  await $`git tag -a ${goTag} -m ${goTag}`
  await $`git tag -a ${goEngineTag} -m ${goEngineTag}`
  ok(`${(await git('rev-parse', '--short', 'HEAD'))} chore(release): ${tag}`)

  if (dryRun) {
    if (NPM_TOKEN) {
      step('npm dry run')
      for (const name of PACKAGES) await $`bun publish --dry-run --access public`.cwd(join(root, 'packages', name)).quiet()
      ok('bun publish --dry-run accepted every package')
    }
    console.log(`\n\x1b[1mDry run: ${tag} is ready, and nothing was pushed or published.\x1b[0m\nRelease notes:\n\n${notes}`)
    return
  }

  step(`Pushing ${tag} to GitHub`)
  // Atomic: the commit and the tags land together or not at all.
  await $`git push --atomic --quiet origin HEAD:refs/heads/main refs/tags/${tag} refs/tags/${goTag} refs/tags/${goEngineTag}`
  stage = 'pushed'
  ok(`pushed main, ${tag}, ${goTag} and ${goEngineTag}`)

  await publish(version)
  await githubRelease(remote, tag, notes)
  done(site, version)
}

/** The newest release tag whose publishing didn't finish: a package missing on
 *  npm, or no GitHub release. */
async function unfinishedRelease(remote: Remote): Promise<string | null> {
  const tag = await tryGit('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD')
  if (!tag) return null
  const version = tag.slice(1)
  for (const name of PACKAGES) if (!(await publishedOnNpm(`@inkspace/${name}`, version))) return tag
  // Without a token (a dry run) a private repository's releases can't be seen.
  if (GITHUB_TOKEN && (await github(remote, `/releases/tags/${tag}`)).status === 404) return tag
  return null
}

/** Finish a release that was pushed but not fully published, from its tag. */
async function finish(remote: Remote, site: Remote, tag: string) {
  step(`Finishing ${tag}`)
  console.log(`  · ${tag} was pushed but its publishing didn't finish, so this run finishes it instead of releasing a new version.`)
  if (dryRun) {
    console.log(`\n\x1b[1mDry run: a real run would finish ${tag}. Nothing was pushed or published.\x1b[0m`)
    return
  }
  stage = 'pushed'
  await git('checkout', '--quiet', tag)
  const version = await currentVersion()
  if (`v${version}` !== tag) die(`The packages at ${tag} are version ${version}, not ${tag.slice(1)}.`)
  const previous = await tryGit('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', `${tag}^`)
  await testAndBuild(null)
  await publish(version)
  await githubRelease(remote, tag, await releaseNotes(site, `${tag}^`, tag, previous))
  done(site, version)
  console.log(`\nThat finished ${tag}. Run the release again to release a new version.`)
}

function done(remote: Remote, version: string) {
  console.log(`\n\x1b[1mReleased ${version}\x1b[0m`)
  console.log(`  ${remote.web}/releases/tag/v${version}`)
  for (const name of PACKAGES) console.log(`  https://www.npmjs.com/package/@inkspace/${name}/v/${version}`)
}

try {
  await release()
} catch (e) {
  const msg = e instanceof ReleaseError ? e.message : e instanceof $.ShellError ? `A command failed (exit ${e.exitCode}).\n${e.stderr.toString().trim()}` : String(e)
  console.error(`\n\x1b[31m✗ ${msg}\x1b[0m`)
  if (stage === 'local') console.error('\nNothing was pushed or published.')
  else console.error('\nThe release commit and tag are on GitHub, but publishing didn\'t finish. Fix the problem, then run the release again: it finishes this one first.')
  process.exit(1)
}
