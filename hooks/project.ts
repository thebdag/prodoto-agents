// Finding the project, its settings and its records on disk.

import type { EngineInterface } from 'claude-code'

import { sha256, withoutComments } from './text'

export const CONFIG = '.prodoto.json'
export const LEDGER = 'ledger.json'
export const LEARNINGS = 'LEARNINGS.md'
export const DECISIONS = 'DECISIONS.md'

export type Config = {
  recordsDir: string
  gates: boolean
  approvers: string[]
  testCommand: string
  deployCommands: string[]
  otherSpecs: string[]
  defaultBranch: string
  maxFailedTries: number
}

export type Project = {
  /** The folder that holds the settings file, or the worktree that shares it. */
  root: string
  config: Config
  /** Set when the settings cannot be read. The gates are then on, so a broken file never opens the lock. */
  problem: string
  /** Why settings count that are not in this folder, or absent. */
  borrowed?: string
}

export type Approval = {
  gate: 'plan' | 'release'
  /** Fingerprint of intent, spec and plan for `plan`; of the code for `release`. */
  fingerprint: string
  by: string
  at: string
  size: string
  ready: string
  files: string[]
  /** Files that were already changed when the plan was approved, so they are not this build's doing. */
  baseline: string[]
  head: string
  waivers: string[]
}

export type Waiver = { id: string; item: string; reason: string; by: string; at: string; expires: string }

export type Stop = { kind: 'files' | 'tries' | 'surprise'; detail: string; files: string[]; at: string; clearedAt: string }

/** `isEarly`: a first failure while the task is not written yet, which is how a check should start. */
export type Run = { command: string; ok: boolean; at: string; code: string; isEarly?: boolean }

export type Surprise = { what: string; needs: string; task: string; at: string }

export type AgentRun = { agent: string; gate: string; fingerprint: string; at: string }

export type Ledger = {
  note: string
  approvals: Approval[]
  /** Approvals given on another computer. They tell who decided what, and open nothing here. */
  elsewhere: Approval[]
  waivers: Waiver[]
  stops: Stop[]
  surprises: Surprise[]
  agents: AgentRun[]
  runs: Run[]
}

export const EMPTY: Ledger = {
  note: 'Written by the Prodoto plugin. Claude cannot edit it, and a change made by hand voids the approvals in it.',
  approvals: [],
  elsewhere: [],
  waivers: [],
  stops: [],
  surprises: [],
  agents: [],
  runs: [],
}

const DEFAULTS: Config = {
  recordsDir: 'docs/aisdlc',
  gates: false,
  approvers: [],
  testCommand: '',
  deployCommands: [],
  otherSpecs: [],
  defaultBranch: '',
  maxFailedTries: 3,
}

export const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one.trim() !== '') : []

/** Settings from the file's text. Anything unreadable leaves the gates on. */
export function readConfig(text: string): { config: Config; problem: string } {
  let raw: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
    raw = value as Record<string, unknown>
  } catch {
    return { config: { ...DEFAULTS, gates: true }, problem: `${CONFIG} is not valid JSON.` }
  }
  const recordsDir = typeof raw['recordsDir'] === 'string' ? raw['recordsDir'].replace(/^\.\//, '').replace(/\/+$/, '') : DEFAULTS.recordsDir
  const isBadDir = recordsDir === '' || recordsDir === '.' || /^[/\\~]|^[A-Za-z]:|(?:^|\/)\.\.(?:\/|$)/.test(recordsDir)
  const isBadGates = raw['gates'] !== undefined && typeof raw['gates'] !== 'boolean'
  const tries = Number(raw['maxFailedTries'])
  return {
    config: {
      recordsDir: isBadDir ? DEFAULTS.recordsDir : recordsDir,
      gates: isBadGates || raw['gates'] === true,
      approvers: texts(raw['approvers']),
      testCommand: typeof raw['testCommand'] === 'string' ? raw['testCommand'].trim() : '',
      deployCommands: texts(raw['deployCommands']),
      otherSpecs: texts(raw['otherSpecs']),
      defaultBranch: typeof raw['defaultBranch'] === 'string' ? raw['defaultBranch'].trim() : '',
      maxFailedTries: Number.isInteger(tries) && tries >= 1 && tries <= 20 ? tries : DEFAULTS.maxFailedTries,
    },
    problem: isBadDir ? `${CONFIG}: "recordsDir" has to be a folder inside the project.` : isBadGates ? `${CONFIG}: "gates" has to be true or false.` : '',
  }
}

export function parentOf(path: string): string {
  const cut = path.replace(/[/\\]+$/, '').replace(/[/\\][^/\\]*$/, '')
  return cut === '' || cut === path ? (/^[A-Za-z]:/.test(path) ? path.slice(0, 3) : '/') : cut
}

export function resolvePath(base: string, path: string): string {
  const full = /^(?:[/\\]|[A-Za-z]:)/.test(path) ? path : `${base}/${path}`
  const out: string[] = []
  for (const part of full.replace(/\\/g, '/').split('/')) {
    if (part === '..') out.pop()
    else if (part !== '' && part !== '.') out.push(part)
  }
  return /^[A-Za-z]:/.test(full) ? out.join('/') : `/${out.join('/')}`
}

/** `path` relative to `root`, or undefined when it is not inside it. */
export function within(root: string, path: string): string | undefined {
  if (path === root) return ''
  const base = root === '/' ? '/' : `${root}/`
  return path.startsWith(base) ? path.slice(base.length) : undefined
}

export async function readText($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    return await $.fs.read(path)
  } catch {
    return undefined
  }
}

/** Where a path really leads, links followed, also for a file that is not there yet. */
export async function realPath($: EngineInterface, path: string): Promise<string> {
  let head = path
  let tail = ''
  for (let guard = 0; guard < 64; guard++) {
    try {
      const real = (await $.fs.stat(head, { resolve: true })).realPath
      if (real !== undefined) return resolvePath('/', `${real.replace(/\\/g, '/')}${tail}`)
    } catch {
      // Not there: look at the folder above it.
    }
    const up = parentOf(head)
    if (up === head) break
    tail = `/${head.slice(up.length).replace(/^[/\\]+/, '')}${tail}`
    head = up
  }
  return path
}

const GATED = 'gated'

/**
 * The settings of a project whose gates are on, when the branch that is checked
 * out has no settings file. Switching to an old branch does not open the lock.
 * A person who deletes the file and commits that has turned the gates off.
 */
async function missingConfig($: EngineInterface, from: string): Promise<Project | undefined> {
  const root = texts(await $.store.get(GATED)).filter(one => within(one, from) !== undefined).sort((a, b) => b.length - a.length)[0]
  if (root === undefined) return undefined
  const git = async (args: string[]) => {
    const ran = await $.process.run(['git', ...args], { cwd: root, timeoutMs: 20_000 }).catch(() => undefined)
    return ran?.exitCode === 0 ? ran.stdout : ''
  }
  const said = (await git(['log', '--all', '-1', '--format=%h', '--name-status', '--', CONFIG])).split('\n').filter(Boolean)
  const commit = said[0] ?? ''
  if (commit === '' || /^D/.test(said[1] ?? '')) return undefined
  const text = await git(['show', `${commit}:./${CONFIG}`])
  const read = text === '' ? undefined : readConfig(text)
  if (!read?.config.gates) return undefined
  return {
    root,
    ...read,
    borrowed: `This branch has no ${CONFIG}, so the one from commit ${commit} counts. Switch to a branch that has it. To turn the gates off for good, a person sets "gates" to false there, or deletes the file and commits that.`,
  }
}

/** Folders of projects on this computer whose gates are on. */
export async function gatedRoots($: EngineInterface): Promise<string[]> {
  return texts(await $.store.get(GATED))
}

async function rememberGated($: EngineInterface, project: Project): Promise<Project> {
  const known = texts(await $.store.get(GATED))
  if (known.includes(project.root) !== project.config.gates) {
    await $.store.set(GATED, project.config.gates ? [...known, project.root].slice(-200) : known.filter(one => one !== project.root))
  }
  return project
}

/** The project `from` is in. See `nearest` and `missingConfig`. */
export async function findProject($: EngineInterface, from: string): Promise<Project | undefined> {
  const found = await nearest($, from)
  return found ? rememberGated($, found) : missingConfig($, resolvePath('/', from))
}

/** Walks up from `from` to the settings file. A git worktree kept elsewhere uses its main checkout's. */
async function nearest($: EngineInterface, from: string): Promise<Project | undefined> {
  let dir = resolvePath('/', from)
  for (let guard = 0; guard < 64; guard++) {
    const text = await readText($, `${dir}/${CONFIG}`)
    if (text !== undefined) return { root: dir, ...readConfig(text) }
    const link = /^gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]/m.exec((await readText($, `${dir}/.git`)) ?? '')
    if (link?.[1]) {
      const main = await readText($, `${resolvePath(dir, link[1])}/${CONFIG}`)
      if (main !== undefined) return { root: dir, ...readConfig(main) }
    }
    const up = parentOf(dir)
    if (up === dir) return undefined
    dir = up
  }
  return undefined
}

export function recordsOf(project: Project): string {
  return `${project.root}/${project.config.recordsDir}`
}

export async function featureNames($: EngineInterface, project: Project): Promise<string[]> {
  try {
    const entries = await $.fs.list(recordsOf(project))
    return entries.filter(one => one.kind === 'dir' && !one.name.startsWith('.')).map(one => one.name).sort()
  } catch {
    return []
  }
}

// ---------------------------------------------------------------- the ledger

// The ledger holds approvals, waivers, stops and check runs. It lives with the
// records, so a team sees it. What it says is also kept in the plugin's private
// store on this computer, with a hash of each version. A ledger whose hash is
// not there was changed by something other than this plugin, or came from
// another computer, and its approvals do not count here until a person gives
// them again. An older version (after `git stash` or `git checkout .`) is
// known, and then the newest one counts. The hash is of what the ledger says,
// so a formatter or other line endings do no harm.

let queue: Promise<void> = Promise.resolve()

const headKey = (project: Project, feature: string) => `head:${project.root}:${feature}`
const sealsKey = (feature: string) => `seals:${feature}`
const keptKey = (project: Project, feature: string) => `ledger:${project.root}:${feature}`
const SEALS_KEPT = 100
const LEDGERS_KEPT = 30

const sealOf = (ledger: Ledger) => sha256(JSON.stringify(ledger))

async function seals($: EngineInterface, feature: string): Promise<string[]> {
  return texts(await $.store.get(sealsKey(feature)))
}

function asLedger(text: string): Ledger | undefined {
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, '')) as Partial<Ledger>
    const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value.filter(one => one !== null && typeof one === 'object') : [])
    return {
      note: EMPTY.note,
      approvals: list(raw.approvals),
      elsewhere: list(raw.elsewhere),
      waivers: list(raw.waivers),
      stops: list(raw.stops),
      surprises: list(raw.surprises),
      agents: list(raw.agents),
      runs: list(raw.runs),
    }
  } catch {
    return undefined
  }
}

export async function readLedger($: EngineInterface, project: Project, feature: string): Promise<{ ledger: Ledger; isTrusted: boolean }> {
  const text = await readText($, `${recordsOf(project)}/${feature}/${LEDGER}`)
  const kept = (await $.store.get(keptKey(project, feature))) as Ledger | undefined
  if (text === undefined) return { ledger: kept ?? EMPTY, isTrusted: true }
  const ledger = asLedger(text)
  if (!ledger) return { ledger: EMPTY, isTrusted: false }
  const hash = await sealOf(ledger)
  const head = await $.store.get(headKey(project, feature))
  if (head === hash) return { ledger, isTrusted: true }
  const known = await seals($, feature)
  const at = known.lastIndexOf(hash)
  if (at < 0) return { ledger, isTrusted: false }
  // Written by this plugin, only not last in this folder. Newer: from another worktree. Older: rolled back.
  if (typeof head !== 'string' || at > known.lastIndexOf(head)) return { ledger, isTrusted: true }
  return kept ? { ledger: kept, isTrusted: true } : { ledger, isTrusted: false }
}

/** Changes the ledger, one writer at a time. An untrusted one keeps its stops and loses the rest. */
export async function changeLedger(
  $: EngineInterface,
  project: Project,
  feature: string,
  change: (ledger: Ledger) => Ledger,
): Promise<Ledger> {
  const before = queue
  let done: () => void = () => undefined
  queue = new Promise<void>(resolve => (done = resolve))
  await before
  try {
    const { ledger, isTrusted } = await readLedger($, project, feature)
    const next = { ...change(isTrusted ? ledger : { ...EMPTY, elsewhere: [...ledger.elsewhere, ...ledger.approvals], stops: ledger.stops, surprises: ledger.surprises }) }
    next.runs = next.runs.slice(-300)
    const text = `${JSON.stringify(next, null, 2)}\n`
    const hash = await sealOf(asLedger(text) ?? next)
    await $.fs.write(`${recordsOf(project)}/${feature}/${LEDGER}`, text)
    const key = keptKey(project, feature)
    const others = (await $.store.keys()).filter(one => one.startsWith('ledger:') && one !== key)
    for (const old of others.slice(0, Math.max(0, others.length - LEDGERS_KEPT + 1))) await $.store.delete(old)
    await $.store.set(key, next)
    await $.store.set(headKey(project, feature), hash)
    await $.store.set(sealsKey(feature), [...(await seals($, feature)), hash].slice(-SEALS_KEPT))
    return next
  } finally {
    done()
  }
}

const RELEASED = 'released'

/**
 * Hashes of the code a person approved for release on this computer. Kept apart
 * from the ledger, because the branch that is merged into may not have it yet.
 */
export async function releasedCode($: EngineInterface): Promise<Set<string>> {
  return new Set(texts(await $.store.get(RELEASED)))
}

export async function addReleased($: EngineInterface, code: string): Promise<void> {
  await $.store.set(RELEASED, [...(await releasedCode($)), code].slice(-200))
}

// ------------------------------------------------- decisions and learnings

const ID_AT_START = /^\s*(?:[-*]\s+|#{2,4}\s+)(?:\*\*)?((?:DEC|L)-\d+)\b/

/** IDs defined in a file (as a bullet or a heading), each with the words after it. */
export function definedIds(text: string, prefix: 'DEC' | 'L'): { id: string; what: string; isRetired: boolean }[] {
  const out: { id: string; what: string; isRetired: boolean }[] = []
  for (const line of withoutComments(text).split(/\r?\n/)) {
    const id = ID_AT_START.exec(line)?.[1]
    if (!id?.startsWith(`${prefix}-`)) continue
    const what = line.replace(ID_AT_START, '').replace(/^[\s*:.–—-]+/, '').replace(/\*\*/g, '').trim()
    out.push({ id, what: what.slice(0, 80), isRetired: /\[(?:retired|superseded|withdrawn)\b/i.test(line) })
  }
  return out
}

/** The state a `ship.md` gives: a comment, so that it does not show when the file is a pull request's text. */
export function stateOf(text: string | undefined): string {
  return (/<!--\s*state:\s*([\w-]+)/i.exec(text ?? '')?.[1] ?? '').toLowerCase()
}
