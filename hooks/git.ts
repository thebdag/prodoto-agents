// What git knows about the working copy. Every call here only reads, or works
// on a throw-away index, so the person's own staging area is never touched.

import type { EngineInterface } from 'claude-code'

import { CONFIG, LEDGER, type Project, resolvePath } from './project'

async function git($: EngineInterface, root: string, args: string[], env?: Record<string, string>): Promise<string | undefined> {
  try {
    const ran = await $.process.run(['git', ...args], { cwd: root, timeoutMs: 60_000, env: { GIT_OPTIONAL_LOCKS: '0', ...env } })
    return ran.exitCode === 0 ? ran.stdout : undefined
  } catch {
    return undefined
  }
}

export async function head($: EngineInterface, root: string): Promise<string> {
  return ((await git($, root, ['rev-parse', '-q', '--verify', 'HEAD'])) ?? '').trim()
}

/** The name git is set up with. It labels who agreed to a learning. It is no proof of a person: anyone can set it. */
export async function userName($: EngineInterface, root: string): Promise<string> {
  return ((await git($, root, ['config', 'user.name'])) ?? '').trim()
}

export async function currentBranch($: EngineInterface, root: string): Promise<string> {
  return ((await git($, root, ['symbolic-ref', '-q', '--short', 'HEAD'])) ?? '').trim()
}

export async function defaultBranch($: EngineInterface, project: Project): Promise<string> {
  if (project.config.defaultBranch) return project.config.defaultBranch
  const remote = (await git($, project.root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']))?.trim()
  if (remote) return remote.replace(/^origin\//, '')
  for (const name of ['main', 'master', 'trunk']) {
    if ((await git($, project.root, ['rev-parse', '-q', '--verify', `refs/heads/${name}`])) !== undefined) return name
  }
  return 'main'
}

/** Where a bare `git push` would go, as a branch name, or '' when git cannot say. */
export async function pushTarget($: EngineInterface, root: string): Promise<string> {
  const full = (await git($, root, ['rev-parse', '--abbrev-ref', '@{push}']))?.trim() ?? ''
  return full.includes('/') ? full.slice(full.indexOf('/') + 1) : ''
}

/** Whether a setting makes a plain `git push` send more than the branch it is on: `push.default` matching, or push or mirror settings of a remote. */
export async function pushIsSteered($: EngineInterface, root: string): Promise<boolean> {
  if ((await git($, root, ['config', '--get', 'push.default']))?.trim().toLowerCase() === 'matching') return true
  return (await git($, root, ['config', '--get-regexp', '^remote\\..*\\.(?:push|mirror)$'])) !== undefined
}

export async function isTag($: EngineInterface, root: string, name: string): Promise<boolean> {
  return (await git($, root, ['rev-parse', '-q', '--verify', `refs/tags/${name}`])) !== undefined
}

/** Changed and new files, relative to the project, the records folder left out. undefined outside git. */
export async function changedFiles($: EngineInterface, project: Project): Promise<string[] | undefined> {
  const out = await git($, project.root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', '.'])
  if (out === undefined) return undefined
  const prefix = ((await git($, project.root, ['rev-parse', '--show-prefix'])) ?? '').trim()
  const files = out
    .split('\0')
    .filter(one => one.length > 3)
    .map(one => one.slice(3))
    .map(one => (prefix && one.startsWith(prefix) ? one.slice(prefix.length) : one))
  return files.filter(one => !one.startsWith(`${project.config.recordsDir}/`))
}

/** Files that differ between two commits, the records folder left out. */
export async function committedFiles($: EngineInterface, project: Project, from: string, to: string): Promise<string[]> {
  const out = await git($, project.root, ['diff', '--name-only', '--no-renames', '--relative', '-z', from, to])
  return (out ?? '').split('\0').filter(one => one !== '' && !one.startsWith(`${project.config.recordsDir}/`))
}

let counter = 0

/**
 * A hash of the code alone: what is on disk now, or what `ref` holds. The
 * records and the Prodoto settings are left out, so writing down a result does
 * not age it, and committing does not change it.
 */
export async function codeHash($: EngineInterface, project: Project, ref?: string): Promise<string> {
  const { root } = project
  const index = (await git($, root, ['rev-parse', '--git-path', 'index']))?.trim()
  if (!index) return ''
  const temporary = `${resolvePath(root, index)}.prodoto-${await $.clock.now()}-${++counter}`
  const env = { GIT_INDEX_FILE: temporary }
  try {
    if (ref === undefined) {
      if (await $.fs.exists(resolvePath(root, index))) await $.fs.copy(resolvePath(root, index), temporary)
      if ((await git($, root, ['add', '-A', '--', ':/'], env)) === undefined) return ''
    } else if ((await git($, root, ['read-tree', ref], env)) === undefined) {
      return ''
    }
    const dropped = await git($, root, ['rm', '-r', '-q', '-f', '--cached', '--ignore-unmatch', '--', project.config.recordsDir, CONFIG], env)
    if (dropped === undefined) return ''
    return ((await git($, root, ['write-tree'], env)) ?? '').trim()
  } finally {
    await $.fs.remove(temporary).catch(() => undefined)
  }
}

export async function resolveRef($: EngineInterface, root: string, ref: string): Promise<string> {
  return ((await git($, root, ['rev-parse', '-q', '--verify', `${ref}^{commit}`])) ?? '').trim()
}

export async function isAncestor($: EngineInterface, root: string, older: string, newer: string): Promise<boolean> {
  return (await git($, root, ['merge-base', '--is-ancestor', older, newer])) !== undefined
}

/** The default branch as it is here and on every remote, or on the remotes only. */
export function mainRefs(main: string, isRemoteOnly: boolean): string[] {
  return isRemoteOnly ? [`refs/remotes/*/${main}`] : [`refs/heads/${main}`, `refs/remotes/*/${main}`]
}

/** Whether taking in this commit leaves the code of one of `refs` as it is. */
async function bringsNoCode($: EngineInterface, project: Project, root: string, refs: string[], commit: string): Promise<boolean> {
  const listed = (await git($, root, ['for-each-ref', '--format=%(refname)', ...refs])) ?? ''
  for (const ref of listed.split('\n').filter(Boolean)) {
    const base = ((await git($, root, ['merge-base', ref, commit])) ?? '').trim()
    if (base === '') continue
    if (base === commit || (await committedFiles($, project, base, commit)).length === 0) return true
  }
  return false
}

/** The tree git itself makes of two commits. Where they conflict, it holds the conflict marks. */
async function mergedTree($: EngineInterface, root: string, one: string, two: string): Promise<string> {
  try {
    const ran = await $.process.run(['git', 'merge-tree', '--write-tree', one, two], { cwd: root, timeoutMs: 60_000 })
    return ran.exitCode <= 1 ? (/^[0-9a-f]{40,64}(?=\s|$)/.exec(ran.stdout)?.[0] ?? '') : ''
  } catch {
    return ''
  }
}

/**
 * Whether a person approved this commit's code for release. It also counts when
 * it only adds records to approved code, or is a merge that git made without
 * help of approved code and of what the default branch (`refs`) already has.
 */
export async function isApprovedCode(
  $: EngineInterface,
  project: Project,
  root: string,
  refs: string[],
  commit: string,
  approved: ReadonlySet<string>,
  depth = 0,
): Promise<boolean> {
  if (commit === '' || depth > 12) return false
  const code = await codeHash($, project, commit)
  if (code !== '' && approved.has(code)) return true
  if (await bringsNoCode($, project, root, refs, commit)) return true
  const parents = ((await git($, root, ['rev-list', '--parents', '-n', '1', commit])) ?? '').trim().split(' ').slice(1)
  const [one = '', two = ''] = parents
  const again = (parent: string) => isApprovedCode($, project, root, refs, parent, approved, depth + 1)
  if (parents.length === 1) return code !== '' && code === (await codeHash($, project, one)) && again(one)
  if (parents.length !== 2) return false
  const tree = await mergedTree($, root, one, two)
  return tree !== '' && (await committedFiles($, project, tree, commit)).length === 0 && (await again(one)) && again(two)
}

/** The ledgers a commit holds in the records folder, each with the name of its feature. */
export async function ledgersAt($: EngineInterface, project: Project, commit: string): Promise<{ feature: string; text: string }[]> {
  const dir = project.config.recordsDir
  const listed = (await git($, project.root, ['ls-tree', '-r', '--name-only', '-z', commit, '--', dir])) ?? ''
  const out: { feature: string; text: string }[] = []
  for (const path of listed.split('\0').slice(0, 5000)) {
    const [feature = '', file, more] = path.startsWith(`${dir}/`) ? path.slice(dir.length + 1).split('/') : []
    if (file !== LEDGER || more !== undefined || feature === '' || feature.startsWith('.') || out.length >= 100) continue
    const text = await git($, project.root, ['show', `${commit}:./${path}`])
    if (text !== undefined) out.push({ feature, text })
  }
  return out
}

/** Whether git knows any file under this path. */
export async function hasTracked($: EngineInterface, root: string, path: string): Promise<boolean> {
  return ((await git($, root, ['ls-files', '--', `:(literal)${path}`])) ?? 'unknown').trim() !== ''
}

export async function remoteUrls($: EngineInterface, root: string): Promise<string> {
  return (await git($, root, ['remote', '-v'])) ?? ''
}

/** The commit a pull request would merge, asked of `gh` with the same words the merge uses. */
export async function pullRequest($: EngineInterface, root: string, argv: readonly string[]): Promise<{ head: string; number: string } | undefined> {
  const keep: string[] = []
  const words = argv.slice(1)
  for (let at = 0; at < words.length; at++) {
    const word = words[at] ?? ''
    if (word === '-R' || word === '--repo') keep.push(word, words[++at] ?? '')
    else if (word.startsWith('--repo=')) keep.push(word)
    else if (/^(?:-t|--subject|-b|--body|-F|--body-file|-A|--author-email|--match-head-commit)$/.test(word)) at++
    else if (!word.startsWith('-') && word !== 'pr' && word !== 'merge') keep.push(word)
  }
  try {
    const ran = await $.process.run(['gh', 'pr', 'view', ...keep, '--json', 'headRefOid,number'], { cwd: root, timeoutMs: 30_000 })
    if (ran.exitCode !== 0) return undefined
    const said = JSON.parse(ran.stdout) as { headRefOid?: string; number?: number }
    return said.headRefOid ? { head: said.headRefOid, number: String(said.number ?? '') } : undefined
  } catch {
    return undefined
  }
}

/** Brings one commit into this copy of the repository, so it can be compared. */
export async function fetchCommit($: EngineInterface, root: string, commit: string): Promise<boolean> {
  if ((await resolveRef($, root, commit)) !== '') return true
  await git($, root, ['fetch', '-q', 'origin', commit])
  return (await resolveRef($, root, commit)) !== ''
}

/** Files this branch changes compared with the default branch, or with `since` on the default branch itself. */
export async function branchFiles($: EngineInterface, project: Project, since: string): Promise<string[]> {
  const { root } = project
  const now = await head($, root)
  const main = await defaultBranch($, project)
  for (const ref of [`refs/remotes/origin/${main}`, `refs/heads/${main}`]) {
    const base = ((await git($, root, ['merge-base', 'HEAD', ref])) ?? '').trim()
    if (base !== '' && base !== now) return committedFiles($, project, base, now)
  }
  return since && now ? committedFiles($, project, since, now) : []
}
