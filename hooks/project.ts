// Finding the project, its settings and its records on disk.

import type { EngineInterface } from 'claude-code'

import { sha256, withoutComments } from './text'

export const CONFIG = '.prodoto.json'
export const LEDGER = 'ledger.json'
export const LEARNINGS = 'LEARNINGS.md'
export const DECISIONS = 'DECISIONS.md'

/** A person who can approve, and the public half of the SSH key they sign with. */
export type Approver = { name: string; key: string }

export type Config = {
  /** The project's name. Every signed approval carries it, so it counts in this project only. */
  project: string
  recordsDir: string
  gates: boolean
  approvers: Approver[]
  /** Approvers listed without a key that can be read. They cannot approve. */
  unkeyed: string[]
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
  /** The approver's name, as the settings list it. */
  by: string
  at: string
  size: string
  ready: string
  files: string[]
  /** Files that were already changed when the plan was approved, so they are not this build's doing. */
  baseline: string[]
  head: string
  waivers: string[]
  /** The approver's signature over all of the above, the project and the feature. Without one that checks, the approval does not count. */
  sig?: string
}

export type Waiver = { id: string; item: string; reason: string; by: string; at: string; expires: string; sig?: string }

export type Stop = { kind: 'files' | 'tries' | 'surprise'; detail: string; files: string[]; at: string; clearedAt: string }

/** `isEarly`: a first failure while the task is not written yet, which is how a check should start. */
export type Run = { command: string; ok: boolean; at: string; code: string; isEarly?: boolean }

export type Surprise = { what: string; needs: string; task: string; at: string }

export type AgentRun = { agent: string; gate: string; fingerprint: string; at: string }

export type Ledger = {
  note: string
  approvals: Approval[]
  /** Approvals that 0.1 moved here because they came from another computer. Read for who made which file, and no longer written. */
  elsewhere: Approval[]
  waivers: Waiver[]
  stops: Stop[]
  surprises: Surprise[]
  agents: AgentRun[]
  runs: Run[]
}

export const EMPTY: Ledger = {
  note: 'Written by the Prodoto plugin. Claude cannot edit it. Each approval and waiver is signed by a person, and one that is added or changed by hand does not count.',
  approvals: [],
  elsewhere: [],
  waivers: [],
  stops: [],
  surprises: [],
  agents: [],
  runs: [],
}

const DEFAULTS: Config = {
  project: '',
  recordsDir: 'docs/aisdlc',
  gates: false,
  approvers: [],
  unkeyed: [],
  testCommand: '',
  deployCommands: [],
  otherSpecs: [],
  defaultBranch: '',
  maxFailedTries: 3,
}

export const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one.trim() !== '') : []

/** The type and the body of a public SSH key on one line, its comment left off. undefined when the text is not one. */
export function publicKey(text: string): string | undefined {
  const said = /^\s*(?:key::)?((?:sk-)?(?:ssh|ecdsa)-[a-z0-9@.-]+)[ \t]+([A-Za-z0-9+/]{32,}={0,2})(?:[ \t][^\r\n]*)?\s*$/.exec(text)
  return said ? `${said[1]} ${said[2]}` : undefined
}

/** The approvers that have a name and a key, and the names of those that do not. A name counts once. */
function approversIn(value: unknown): { approvers: Approver[]; unkeyed: string[] } {
  const approvers: Approver[] = []
  const unkeyed: string[] = []
  for (const one of Array.isArray(value) ? value : []) {
    const said: Record<string, unknown> = one !== null && typeof one === 'object' ? (one as Record<string, unknown>) : { name: one }
    const name = typeof said['name'] === 'string' ? said['name'].trim().replace(/\s+/g, ' ') : ''
    const key = typeof said['key'] === 'string' ? publicKey(said['key']) : undefined
    if (name === '' || approvers.some(other => other.name === name)) continue
    if (key === undefined) unkeyed.push(name)
    else approvers.push({ name, key })
  }
  return { approvers, unkeyed: unkeyed.filter(name => !approvers.some(other => other.name === name)) }
}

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
      project: typeof raw['project'] === 'string' ? raw['project'].trim().replace(/\s+/g, ' ').slice(0, 100) : '',
      recordsDir: isBadDir ? DEFAULTS.recordsDir : recordsDir,
      gates: isBadGates || raw['gates'] === true,
      ...approversIn(raw['approvers']),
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
// records, so a team sees it, and it counts on every computer. An approval or
// a waiver counts when its signature checks against an approver's key in the
// settings (see sign.ts). Nothing else grants one: not this file, and not the
// plugin's private store.
//
// The store keeps the ledger as this computer last wrote it. When the file is
// not that one (it was rolled back with `git stash` or `git checkout .`,
// edited by hand, or pulled from someone else), the two are joined. So a stop
// or a newer approval cannot be dropped by putting an old file back, and what
// a teammate added counts too. The store keeps a copy for the ledgers written
// last. When the copy of a ledger is gone and the file is not the one this
// computer last wrote, nothing tells a pulled file from an old one put back:
// then the approvals in it do not count here until a person approves again.
// The store also keeps which check results and review records this computer
// wrote, so a person who approves is told when some came from elsewhere.

let queue: Promise<void> = Promise.resolve()

const headKey = (project: Project, feature: string) => `head:${project.root}:${feature}`
const keptKey = (project: Project, feature: string) => `ledger:${project.root}:${feature}`
const madeKey = (feature: string) => `made:${feature}`
// The ledgers a copy is kept of, the one written last at the end.
const ORDER = 'kept'
const LEDGERS_KEPT = 30
const MADE_KEPT = 600
const RUNS_KEPT = 300

const sealOf = (ledger: Ledger) => sha256(JSON.stringify(ledger))

export function asLedger(text: string): Ledger | undefined {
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

/** Every entry of both lists once, oldest first. Of two with the same `id`, `pick` says which stays. */
function joined<T extends { at: string }>(one: readonly T[], two: readonly T[], id: (entry: T) => string, pick: (a: T, b: T) => T = a => a): T[] {
  const all = new Map<string, T>()
  for (const entry of [...one, ...two]) {
    const key = id(entry)
    const other = all.get(key)
    all.set(key, other === undefined ? entry : pick(other, entry))
  }
  const when = (entry: T) => (typeof entry.at === 'string' ? entry.at : '')
  return [...all.values()].sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0))
}

/** Two versions of one ledger as one. Nothing either holds is lost, and a stop that one of them has not cleared stays. */
function joinLedgers(one: Ledger, two: Ledger): Ledger {
  // The same entry is the same in whatever order its fields were written.
  const whole = (entry: object) => JSON.stringify(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  return {
    note: EMPTY.note,
    approvals: joined(one.approvals, two.approvals, whole),
    elsewhere: joined(one.elsewhere, two.elsewhere, whole),
    waivers: joined(one.waivers, two.waivers, whole),
    stops: joined(one.stops, two.stops, stop => whole({ ...stop, clearedAt: '' }), (a, b) => (a.clearedAt === '' ? a : b)),
    surprises: joined(one.surprises, two.surprises, whole),
    agents: joined(one.agents, two.agents, whole),
    runs: joined(one.runs, two.runs, whole).slice(-RUNS_KEPT),
  }
}

/** The ledger of a feature: the file, joined with this computer's own copy when the file is not the one it wrote last. */
async function opened($: EngineInterface, project: Project, feature: string): Promise<{ ledger: Ledger; isLost: boolean }> {
  const text = await readText($, `${recordsOf(project)}/${feature}/${LEDGER}`)
  const stored = await $.store.get(keptKey(project, feature))
  const kept = stored !== null && typeof stored === 'object' ? asLedger(JSON.stringify(stored)) : undefined
  const ledger = text === undefined ? undefined : asLedger(text)
  if (!ledger) return { ledger: kept ?? EMPTY, isLost: false }
  const head = await $.store.get(headKey(project, feature))
  if (head === (await sealOf(ledger))) return { ledger, isLost: false }
  if (kept) return { ledger: joinLedgers(ledger, kept), isLost: false }
  // A computer that never wrote this ledger takes the file as it is: that is how an approval counts everywhere.
  if (typeof head !== 'string') return { ledger, isLost: false }
  return { ledger: { ...ledger, approvals: [], elsewhere: [...ledger.elsewhere, ...ledger.approvals] }, isLost: true }
}

export async function readLedger($: EngineInterface, project: Project, feature: string): Promise<Ledger> {
  return (await opened($, project, feature)).ledger
}

/** Whether this computer wrote the ledger before, has lost its copy, and now finds another file. Its approvals then do not count. */
export async function hasLostCopy($: EngineInterface, project: Project, feature: string): Promise<boolean> {
  return (await opened($, project, feature)).isLost
}

const madeId = (one: Run | AgentRun) => JSON.stringify('command' in one ? ['run', one.at, one.command, one.ok, one.code] : ['agent', one.at, one.agent, one.gate, one.fingerprint])

/** How many of these check results and review records this computer's plugin did not write as they stand. */
export async function notMadeHere($: EngineInterface, feature: string, entries: readonly (Run | AgentRun)[]): Promise<number> {
  const made = new Set(texts(await $.store.get(madeKey(feature))))
  return entries.filter(one => !made.has(madeId(one))).length
}

/** Changes the ledger, one writer at a time. */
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
    const ledger = await readLedger($, project, feature)
    const next = { ...change(ledger), note: EMPTY.note }
    next.runs = next.runs.slice(-RUNS_KEPT)
    const text = `${JSON.stringify(next, null, 2)}\n`
    const hash = await sealOf(asLedger(text) ?? next)
    await $.fs.write(`${recordsOf(project)}/${feature}/${LEDGER}`, text)
    const key = keptKey(project, feature)
    const others = (await $.store.keys()).filter(one => one.startsWith('ledger:') && one !== key)
    const order = texts(await $.store.get(ORDER)).filter(one => others.includes(one))
    // The copy that goes first is the one written longest ago, never the one of the feature being worked on.
    const kept = [...others.filter(one => !order.includes(one)), ...order, key]
    for (const old of kept.slice(0, Math.max(0, kept.length - LEDGERS_KEPT))) await $.store.delete(old)
    await $.store.set(ORDER, kept.slice(-LEDGERS_KEPT))
    await $.store.set(key, next)
    await $.store.set(headKey(project, feature), hash)
    const had = new Set([...ledger.runs, ...ledger.agents].map(madeId))
    const fresh = [...next.runs, ...next.agents].map(madeId).filter(id => !had.has(id))
    if (fresh.length > 0) await $.store.set(madeKey(feature), [...texts(await $.store.get(madeKey(feature))), ...fresh].slice(-MADE_KEPT))
    return next
  } finally {
    done()
  }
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
