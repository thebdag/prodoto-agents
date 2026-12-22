// One feature: its documents, whether its code is unlocked, and what comes next.

import type { EngineInterface } from 'claude-code'

import type { CheckResult, FeatureView, ProofView, ReviewView, Size, Snapshot, Stage } from '../types'
import { branchFiles, changedFiles, codeHash, committedFiles, currentBranch, defaultBranch, head, isAncestor, isApprovedCode, ledgersAt, mainRefs } from './git'
import { isPlanned, plannedFiles, proof, readiness, tasks, type PlannedFile, type Source, type Task } from './plan'
import {
  asLedger,
  changeLedger,
  DECISIONS,
  definedIds,
  featureNames,
  hasLostCopy,
  LEARNINGS,
  readLedger,
  readText,
  recordsOf,
  texts,
  stateOf,
  type Approval,
  type Ledger,
  type Project,
  type Waiver,
} from './project'
import { lastSigned, signedOnes } from './sign'
import { canonical, firstHeading, frontmatter, sha256, short, squash } from './text'

export type Docs = {
  name: string
  intent: string | undefined
  spec: string | undefined
  plan: string | undefined
  size: Size
  badSize: string
  /** One fingerprint for intent, spec and plan together: what a plan approval is for. */
  fingerprint: string
}

export type Lock = {
  docs: Docs
  ledger: Ledger
  planned: PlannedFile[]
  list: Task[]
  /** The plan approval that counts now. Absent, the code is locked. */
  approval: Approval | undefined
  /** The last plan approval an approver signed, whether the plan is still the same or not. */
  last: Approval | undefined
  release: Approval | undefined
  /** The waivers an approver signed that have not expired. */
  waivers: Waiver[]
  stops: string[]
  reason: string
}

const SIZES: readonly Size[] = ['small', 'standard', 'high-risk']

/** The size a document gives. A remark after it, as in `high-risk (deletes data)`, is fine. */
function sizeIn(text: string | undefined): { size: Size | undefined; bad: string } {
  const said = frontmatter(text ?? '')['size'] ?? ''
  const word = /^(small|standard|high[- ]?risk|high)\b/i.exec(said)?.[1]?.toLowerCase()
  const size = word?.startsWith('high') ? 'high-risk' : SIZES.find(one => one === word)
  return { size, bad: size || said === '' ? '' : said }
}

export async function readDocs($: EngineInterface, project: Project, name: string): Promise<Docs> {
  const dir = `${recordsOf(project)}/${name}`
  const intent = await readText($, `${dir}/intent.md`)
  const spec = await readText($, `${dir}/spec.md`)
  const plan = await readText($, `${dir}/plan.md`)
  // When the intent and the plan differ, the larger size counts: a size is never lost by a template's default.
  const [ofIntent, ofPlan] = [sizeIn(intent), sizeIn(plan)]
  const sizes = [ofIntent.size, ofPlan.size].filter(one => one !== undefined)
  return {
    name,
    intent,
    spec,
    plan,
    size: SIZES.findLast(one => sizes.includes(one)) ?? 'standard',
    badSize: ofPlan.bad || ofIntent.bad,
    fingerprint: await sha256([intent, spec, plan].map(one => (one === undefined ? '' : canonical(one))).join('\n\u0000\n')),
  }
}

export function today(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

const ofGate = (ledger: Ledger, gate: Approval['gate']) => ledger.approvals.filter(one => one.gate === gate)

const LOST_COPY =
  'the ledger is not the one this computer last wrote, and its own copy of it is gone. It cannot tell a pulled ledger from an old one put back, so the approvals in it do not count here. Approve the plan again'

export async function readLock($: EngineInterface, project: Project, name: string): Promise<Lock> {
  const docs = await readDocs($, project, name)
  let ledger = await readLedger($, project, name)
  // Only an approval that an approver signed counts. One that is forged, copied from elsewhere or from before 0.2.0 is passed over.
  const { approval: last, trouble } = await lastSigned($, project, name, ofGate(ledger, 'plan'))
  const planned = plannedFiles(docs.plan ?? '')
  const isLive = (stop: Ledger['stops'][number]) => stop.clearedAt === '' && (last === undefined || stop.at > last.at)

  // Unplanned files that have been put back no longer stop anything.
  if (last && ledger.stops.some(stop => isLive(stop) && stop.kind === 'files')) {
    const commit = await head($, project.root)
    const still = new Set([
      ...((await changedFiles($, project)) ?? []),
      ...(last.head && commit ? await committedFiles($, project, last.head, commit) : []),
    ])
    const at = new Date(await $.clock.now()).toISOString()
    const isOver = (stop: Ledger['stops'][number]) =>
      isLive(stop) && stop.kind === 'files' && !stop.files.some(file => still.has(file) && !isPlanned(file, planned))
    if (ledger.stops.some(isOver)) {
      ledger = await changeLedger($, project, name, old => ({
        ...old,
        stops: old.stops.map(stop => (isOver(stop) ? { ...stop, clearedAt: at } : stop)),
      }))
    }
  }

  const stops = ledger.stops.filter(isLive).map(stop => stop.detail)
  const { approval: release } = await lastSigned($, project, name, ofGate(ledger, 'release'))
  const isReleased = last !== undefined && release !== undefined && release.at >= last.at
  const day = today(await $.clock.now())
  const waivers = (await signedOnes($, project, name, ledger.waivers, 'waiver')).filter(one => one.expires >= day)
  const live = new Set(waivers.map(one => one.id))
  let reason = ''
  if (!last) reason = trouble || ((await hasLostCopy($, project, name)) ? LOST_COPY : 'nobody has approved the plan yet')
  else if (last.fingerprint !== docs.fingerprint) reason = 'the plan, spec or intent changed after it was approved'
  else if (last.waivers.some(id => !live.has(id))) reason = 'a waiver the approval relied on has expired, or is not signed by an approver'
  else if (stops.length > 0) reason = `work stopped: ${stops.at(-1)}`
  else if (isReleased) reason = 'the release is approved, so the code is closed again'
  return {
    docs,
    ledger,
    planned,
    list: tasks(docs.plan ?? ''),
    approval: reason === '' ? last : undefined,
    last,
    release: isReleased ? release : undefined,
    waivers,
    stops,
    reason,
  }
}

export async function readLocks($: EngineInterface, project: Project): Promise<Lock[]> {
  const out: Lock[] = []
  for (const name of await featureNames($, project)) out.push(await readLock($, project, name))
  return out
}

/**
 * The code fingerprints an approver signed a release for: in the ledgers of this working copy, and in those of
 * `commit` when one is given. A branch carries its own release approval, so it counts on every computer.
 * The plugin's store is not asked: what it holds grants nothing.
 */
export async function approvedCode($: EngineInterface, project: Project, commit = ''): Promise<Set<string>> {
  const out = new Set<string>()
  const add = async (feature: string, ledger: Ledger) => {
    for (const one of await signedOnes($, project, feature, ofGate(ledger, 'release'), 'approval')) out.add(one.fingerprint)
  }
  for (const name of await featureNames($, project)) await add(name, await readLedger($, project, name))
  for (const { feature, text } of commit === '' ? [] : await ledgersAt($, project, commit)) {
    const ledger = asLedger(text)
    if (ledger) await add(feature, ledger)
  }
  return out
}

/** Every command whose result is evidence for this feature. */
export function checkCommands(project: Project, lock: Lock): string[] {
  const all = [project.config.testCommand, ...lock.list.flatMap(task => task.checks), ...(proof(lock.docs.plan ?? '')?.commands ?? [])]
  return [...new Set(all.map(squash).filter(Boolean))]
}

// ------------------------------------------------------------ the checks

async function sourcesFor($: EngineInterface, project: Project, name: string): Promise<{ sources: Source[]; duplicates: string[] }> {
  const records = recordsOf(project)
  const sources: Source[] = []
  for (const other of await featureNames($, project)) {
    if (other === name) continue
    const text = (await readText($, `${records}/${other}/spec.md`)) ?? (await readText($, `${records}/${other}/plan.md`))
    if (text !== undefined) sources.push({ id: other, what: firstHeading(text) || 'a feature here' })
  }
  for (const place of project.config.otherSpecs) {
    const path = `${project.root}/${place.replace(/\/+$/, '')}`
    const found = /\.md$/i.test(place)
      ? [path]
      : ((await $.fs.list(path).catch(() => [])) ?? []).filter(one => one.kind === 'file' && /\.md$/i.test(one.name)).map(one => `${path}/${one.name}`)
    for (const file of found) {
      const id = (file.split('/').at(-1) ?? '').replace(/\.md$/i, '')
      if (!/^(?:readme|index)$/i.test(id)) sources.push({ id, what: firstHeading((await readText($, file)) ?? '') || place })
    }
  }
  const decisions = definedIds((await readText($, `${records}/${DECISIONS}`)) ?? '', 'DEC')
  const learnings = definedIds((await readText($, `${records}/${LEARNINGS}`)) ?? '', 'L')
  for (const one of [...decisions, ...learnings]) if (!one.isRetired) sources.push({ id: one.id, what: one.what })
  const ids = decisions.map(one => one.id)
  return { sources, duplicates: [...new Set(ids.filter((id, at) => ids.indexOf(id) !== at))] }
}

/**
 * Whether `path` is on disk spelled as it is, and if not, the disk's spelling up to the first name it has only in other
 * letter case ('' if none). Each folder is listed, as `$.fs.exists` on macOS and Windows says yes to either spelling.
 */
async function onDisk($: EngineInterface, root: string, path: string, listed: Map<string, Promise<string[]>>) {
  const parts = path.split('/')
  for (const [at, name] of parts.entries()) {
    const dir = [root, ...parts.slice(0, at)].join('/')
    const names = listed.get(dir) ?? $.fs.list(dir).then(all => all.map(one => one.name), () => [])
    listed.set(dir, names)
    const all = await names
    if (all.includes(name)) continue
    const other = all.find(one => one.toLowerCase() === name.toLowerCase())
    return { isThere: false, spelled: other === undefined ? '' : [...parts.slice(0, at), other].join('/') }
  }
  return { isThere: true, spelled: '' }
}

export async function checksFor($: EngineInterface, project: Project, lock: Lock): Promise<CheckResult[]> {
  const { docs, ledger } = lock
  const existing = new Set<string>()
  const spelled = new Map<string, string>()
  const listed = new Map<string, Promise<string[]>>()
  for (const file of lock.planned) {
    if (file.path.includes('*')) continue
    const found = await onDisk($, project.root, file.path, listed)
    if (found.isThere) existing.add(file.path)
    if (found.spelled) spelled.set(file.path, found.spelled)
  }
  const { sources, duplicates } = await sourcesFor($, project, docs.name)
  const items = lock.waivers.map(one => one.item)
  return readiness(
    {
      size: docs.size,
      badSize: docs.badSize,
      intent: docs.intent,
      spec: docs.spec,
      plan: docs.plan,
      testCommand: project.config.testCommand,
      sources,
      duplicateDecisions: duplicates,
      existing,
      spelled,
      // Also from approvals that do not count: this only says who made a file.
      ours: new Set([...ledger.approvals, ...ledger.elsewhere].flatMap(one => texts(one.files))),
    },
    new Set(items),
  )
}

// ------------------------------------------------------------ the reviews

/** The reviews a size needs, in order. The last one is of the finished code. */
export function reviewGates(size: Size): string[] {
  if (size === 'small') return []
  return size === 'high-risk' ? ['intent', 'spec', 'plan', 'code'] : ['plan', 'code']
}

export async function gateFingerprint($: EngineInterface, project: Project, docs: Docs, gate: string): Promise<string> {
  if (gate === 'intent') return sha256(canonical(docs.intent ?? ''))
  if (gate === 'spec') return sha256(canonical(docs.spec ?? ''))
  if (gate === 'code') return codeHash($, project)
  return docs.fingerprint
}

export async function reviewFor($: EngineInterface, project: Project, lock: Lock, gate: string, isWaived: boolean): Promise<ReviewView> {
  const text = await readText($, `${recordsOf(project)}/${lock.docs.name}/review-${gate}.md`)
  const said = frontmatter(text ?? '')
  const count = (key: string) => Math.max(0, Math.trunc(Number(said[key])) || 0)
  const view = { gate, proven: count('proven'), found: count('found'), fixed: count('fixed') }
  if (isWaived) return { ...view, ok: true, problem: 'waived' }
  if (text === undefined) return { ...view, ok: false, problem: `no review of the ${gate} yet` }
  const current = await gateFingerprint($, project, lock.docs, gate)
  const ran = lock.ledger.agents.filter(one => one.gate === gate)
  const missing = ['advocate', 'adversary'].filter(agent => !ran.some(one => one.agent === agent))
  const isSettled = ran.some(one => one.agent === 'reconciler' && one.fingerprint === current)
  let problem = ''
  if (said['verdict']?.toLowerCase() !== 'pass') problem = `the ${gate} review's verdict is "${said['verdict'] ?? 'missing'}", not "pass"`
  else if (missing.length > 0) problem = `the ${missing.join(' and the ')} never ran on the ${gate}`
  else if (current === '' || said['fingerprint'] !== short(current)) problem = `the ${gate} changed after it was reviewed`
  else if (!isSettled) problem = `the reconciler has not checked the ${gate} as it stands now`
  return { ...view, ok: problem === '', problem }
}

// ------------------------------------------------------------ the evidence

export function proofsFor(project: Project, lock: Lock, code: string | undefined): ProofView[] {
  const real = proof(lock.docs.plan ?? '')
  const out: ProofView[] = checkCommands(project, lock).map(command => {
    const last = lock.ledger.runs.filter(run => squash(run.command) === command).at(-1)
    const task = lock.list.filter(one => one.checks.map(squash).includes(command)).map(one => one.id)
    const isReal = real?.commands.map(squash).includes(command) ?? false
    const label = [...(command === squash(project.config.testCommand) ? ['all tests'] : []), ...task, ...(isReal ? ['real-world proof'] : [])].join(', ')
    const state = !last ? 'not run' : !last.ok ? 'failed' : code === undefined || (code !== '' && last.code === code) ? 'passed' : 'stale'
    return { command, label, state }
  })
  if (real?.byHand) out.push({ command: real.byHand, label: 'real-world proof', state: 'by hand' })
  return out
}

/** Files that keep a release from being approved: not committed, or changed on this branch by no approved plan. */
export async function treeProblems($: EngineInterface, project: Project, lock: Lock): Promise<string[]> {
  if (!lock.approval) return []
  const list = (files: string[]) => `${files.slice(0, 8).join(', ')}${files.length > 8 ? ` and ${files.length - 8} more` : ''}`
  const problems: string[] = []
  const dirty = (await changedFiles($, project)) ?? []
  if (dirty.length > 0) problems.push(`Commit or put back first: ${list(dirty)}.`)
  const planned = [...lock.planned]
  for (const other of await featureNames($, project)) {
    const one = other === lock.docs.name ? undefined : await readLock($, project, other)
    if (one?.last) planned.push(...one.planned)
  }
  const known = new Set([...lock.approval.baseline, '.prodoto.json'])
  const extra = (await branchFiles($, project, lock.approval.head)).filter(file => !isPlanned(file, planned) && !known.has(file))
  if (extra.length > 0) problems.push(`The branch changes files no approved plan names: ${list(extra)}. Add them to plan.md, or build on a fresh branch.`)
  return problems
}

// ------------------------------------------------------------ the whole view

const PASSED = (project: Project, lock: Lock, command: string) =>
  proofsFor(project, lock, undefined).some(one => one.command === squash(command) && one.state === 'passed')

export async function viewOf($: EngineInterface, project: Project, lock: Lock): Promise<FeatureView> {
  const { docs, ledger } = lock
  const records = recordsOf(project)
  const waived = new Set(lock.waivers.map(one => one.item))
  const isMerged = stateOf(await readText($, `${records}/${docs.name}/ship.md`)) === 'merged'
  const isSamePlan = lock.last?.fingerprint === docs.fingerprint
  // After a release: is the code of this branch still what was approved?
  const isOnBranch =
    lock.release !== undefined &&
    !isMerged &&
    (await currentBranch($, project.root)) !== (await defaultBranch($, project)) &&
    (await isAncestor($, project.root, lock.release.head, 'HEAD'))
  const isMoved =
    isOnBranch &&
    (((await changedFiles($, project)) ?? []).length > 0 ||
      !(await isApprovedCode($, project, project.root, mainRefs(await defaultBranch($, project), true), await head($, project.root), await approvedCode($, project))))
  const isReleased = lock.release !== undefined && isSamePlan
  const isApproved = lock.approval !== undefined || (isReleased && !isMoved)
  const checks = (await checksFor($, project, lock)).map(one => (isApproved && !one.ok ? { ...one, ok: true, problems: [] } : one))
  const ready = checks.filter(one => one.ok).length
  const taskViews = lock.list.map(task => ({
    id: task.id,
    title: task.title,
    isProven: task.checks.length > 0 && task.checks.every(check => PASSED(project, lock, check)),
  }))
  const isBuilt = taskViews.length > 0 && taskViews.every(task => task.isProven)

  let stage: Stage
  // A merged feature whose approvals do not count here, such as one from before 0.2.0, stays done.
  if (isReleased || (isMerged && !lock.last)) stage = isMerged ? 'done' : 'ship'
  else if (lock.approval || (lock.stops.length > 0 && lock.last)) stage = isBuilt && lock.approval ? 'verify' : 'build'
  else if (docs.size === 'small' || docs.plan !== undefined) stage = 'plan'
  else if (docs.intent === undefined) stage = 'intent'
  else stage = docs.spec === undefined ? 'prd' : 'plan'

  const code = stage === 'verify' ? await codeHash($, project) : undefined
  const proofs = proofsFor(project, lock, code)
  const reviews: ReviewView[] = []
  for (const gate of reviewGates(docs.size)) {
    const isLater = gate === 'code' ? !['verify', 'ship', 'done'].includes(stage) : false
    if (isLater) continue
    const view = await reviewFor($, project, lock, gate, waived.has('review'))
    reviews.push(isApproved && gate !== 'code' ? { ...view, ok: true, problem: '' } : stage === 'done' || (stage === 'ship' && !isMoved) ? { ...view, ok: true, problem: '' } : view)
  }

  const name = docs.name
  const failed = checks.filter(one => !one.ok)
  const badReview = reviews.find(one => !one.ok)
  const badProof = proofs.filter(one => one.state !== 'passed' && one.state !== 'by hand')
  let next = ''
  let waiting = ''
  if (stage === 'intent') next = 'Write intent.md with /prodoto:intent.'
  else if (stage === 'prd') next = 'Write spec.md with /prodoto:prd.'
  else if (stage === 'plan') {
    if (docs.plan === undefined) next = 'Write plan.md with /prodoto:plan.'
    else if (failed.length > 0) next = `Fix ${failed.length === 1 ? `check ${failed[0]?.id}` : `checks ${failed.map(one => one.id).join(', ')}`} in the plan.`
    else if (badReview) next = `Run /prodoto:advocate-adversary: ${badReview.problem}.`
    else {
      next = `A person approves the plan: /prodoto:approve plan ${name}`
      waiting = `Read plan.md, then type /prodoto:approve plan ${name}`
    }
  } else if (stage === 'build') {
    if (lock.stops.length > 0) {
      if (failed.length > 0) next = `Work is stopped. Fix ${failed.map(one => `check ${one.id}`).join(', ')} in the plan first.`
      else if (badReview) next = `Work is stopped. Have the reconciler check the changed plan: ${badReview.problem}.`
      else next = `Work is stopped. Tell the person why, and update plan.md if the plan has to change. They then type /prodoto:approve plan ${name}`
      waiting = `${lock.stops.at(-1)} To go on, type /prodoto:approve plan ${name}`
    } else next = `Build ${taskViews.find(task => !task.isProven)?.id ?? 'the next task'} with /prodoto:build.`
  } else if (stage === 'verify') {
    const tree = await treeProblems($, project, lock)
    if (tree.length > 0) next = tree.join(' ')
    else if (badProof.length > 0 && !waived.has('evidence')) next = `Run these on the finished code: ${badProof.map(one => `\`${one.command}\``).join(', ')}.`
    else if (badReview) next = `Run /prodoto:advocate-adversary on the code: ${badReview.problem}.`
    else {
      next = `A person approves the release: /prodoto:approve release ${name}`
      waiting = `Look at the result, then type /prodoto:approve release ${name}`
    }
  } else if (stage === 'ship' && isMoved) {
    const first = failed.length > 0 ? `First fix check ${failed.map(one => one.id).join(', ')} in plan.md. ` : badReview && badReview.gate !== 'code' ? `First have the reconciler look again: ${badReview.problem}. ` : ''
    next = `The code is not what the release was approved for any more. ${first}A person opens it again with /prodoto:approve plan ${name}. Then run every check again and ask for the release.`
    waiting = `The code changed after the release was approved. Type /prodoto:approve plan ${name} to open it again`
  } else if (stage === 'ship') next = 'Open the pull request and merge it with /prodoto:ship. A person deploys.'
  else next = 'Nothing. It is merged. Bring an incident or a number to /prodoto:maintain.'

  return {
    name,
    title: firstHeading(docs.plan ?? docs.spec ?? docs.intent ?? '').replace(/^(?:PRD|Plan|Intent):\s*/i, '') || name,
    size: docs.size,
    stage,
    isLocked: lock.approval === undefined,
    lockReason: lock.reason,
    checks,
    ready,
    reviews,
    proofs,
    tasks: taskViews,
    stops: lock.stops,
    surprises: ledger.surprises.map(one => one.what),
    waiting,
    next,
  }
}

/** The feature being worked on: the named one, or the one whose files changed last and is not merged. */
export async function focusName($: EngineInterface, project: Project, wanted?: string): Promise<string | undefined> {
  const names = await featureNames($, project)
  if (wanted) return names.find(name => name.toLowerCase() === wanted.toLowerCase())
  let best: string | undefined
  let bestScore = -1
  for (const name of names) {
    const dir = `${recordsOf(project)}/${name}`
    const files = (await $.fs.list(dir).catch(() => [])).filter(one => one.kind === 'file')
    if (files.length === 0) continue
    const isDone = stateOf(await readText($, `${dir}/ship.md`)) === 'merged'
    const score = Math.max(...files.map(one => one.mtimeMs)) * (isDone ? 1e-6 : 1)
    if (score > bestScore) {
      best = name
      bestScore = score
    }
  }
  return best
}

export const NO_PROJECT: Snapshot = { isProject: false, isGated: false, problem: '', feature: null, others: [] }

export async function snapshotOf($: EngineInterface, project: Project | undefined): Promise<Snapshot> {
  if (!project) return NO_PROJECT
  const focus = await focusName($, project)
  let feature: FeatureView | null = null
  const others: Snapshot['others'] = []
  for (const name of await featureNames($, project)) {
    const lock = await readLock($, project, name)
    if (name === focus) {
      feature = await viewOf($, project, lock)
      continue
    }
    const isMerged = stateOf(await readText($, `${recordsOf(project)}/${name}/ship.md`)) === 'merged' && !lock.approval
    const stage: Stage = isMerged ? 'done' : lock.release ? 'ship' : lock.approval ? 'build' : lock.docs.plan ? 'plan' : lock.docs.spec ? 'plan' : lock.docs.intent ? 'prd' : 'intent'
    others.push({ name, stage, note: isMerged ? 'merged' : lock.stops.length > 0 ? 'stopped' : lock.approval ? 'building' : lock.release ? 'ready to merge' : 'locked' })
  }
  return { isProject: true, isGated: project.config.gates, problem: project.problem, feature, others }
}
