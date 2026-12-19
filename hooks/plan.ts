// Reading plan.md, and the seven readiness checks.

import type { CheckResult, Size } from '../types'
import { lintRequirements, lintSpec, requirements } from './spec'
import { codeSpans, fields, isBlank, section, squash, tableRows, unfinished, withoutComments } from './text'

export type PlannedFile = { path: string; isNew: boolean }

export type Task = {
  id: string
  title: string
  covers: string[]
  files: PlannedFile[]
  badFiles: string[]
  dependsOn: string[]
  hasDependsOn: boolean
  steps: string
  checks: string[]
  already: string
  raw: string
}

export type Proof = { commands: string[]; byHand: string; passWhen: string }

/** Something the plan has to be compared with: an earlier spec, a decision or a learning. */
export type Source = { id: string; what: string }

export type ReadinessInput = {
  size: Size
  /** A `size:` that is none of the three, or '' . */
  badSize: string
  intent: string | undefined
  spec: string | undefined
  plan: string | undefined
  testCommand: string
  sources: Source[]
  duplicateDecisions: string[]
  /** Planned paths that are on disk now, spelled as the plan spells them. */
  existing: ReadonlySet<string>
  /**
   * Planned paths with a name the disk has only in other letter case: the disk's spelling, up to that name. macOS and
   * Windows take the two for one name; Git and the gate do not.
   */
  spelled: ReadonlyMap<string, string>
  /** Paths an earlier approved version of this plan already created. */
  ours: ReadonlySet<string>
}

export const CHECK_TITLES = [
  'Every requirement has a pass/fail check',
  'Every task names its files, steps, check and order',
  'No dependency loops',
  'No conflict with earlier specs, decisions or learnings',
  'No open question or person blocks the work',
  'None of it is already built',
  'The final check runs the real thing',
] as const

const TASK_FIELDS = ['covers', 'files', 'depends on', 'do', 'steps', 'check', 'already there?', 'already there']
const CHECKED_AGAINST = /^(?:\d+[.)]\s*)?(?:checked against|conflicts)\b/i
const NEEDS_A_PERSON = /^(?:\d+[.)]\s*)?needs a person\b/i
const REAL_WORLD_PROOF = /^(?:\d+[.)]\s*)?(?:the )?real[- ]world proof\b/i

const IF_MEANT = 'If that is meant, put it in backticks.'

/** A planned path has to name a file. `*` may stand in the last part only. */
function pathProblem(path: string): string {
  if (/^(?:[/\\~]|[A-Za-z]:)/.test(path) || path.split(/[/\\]/).includes('..')) return 'is outside the project'
  if (path.endsWith('/')) return 'is a folder; name the files'
  const parts = path.split('/')
  if (parts.slice(0, -1).some(part => part.includes('*')) || /^\*+(?:\.\*+)?$/.test(parts.at(-1) ?? '')) {
    return 'covers too much; name the files'
  }
  return ''
}

export function tasks(plan: string): Task[] {
  const out: Task[] = []
  const pieces = withoutComments(plan).split(/^(?=#{2,4}\s)/m)
  for (const piece of pieces) {
    const head = /^#{2,4}\s+(T\d+)\b[\s:.–—-]*(.*)/.exec(piece)
    if (!head?.[1]) continue
    const body = piece.slice(head[0].length)
    const part = fields(body, TASK_FIELDS)
    const files: PlannedFile[] = []
    const badFiles: string[] = []
    for (const one of (part['files'] ?? '').matchAll(/`([^`\n]+)`\s*(\(\s*new\b[^)]*\))?/gi)) {
      const path = (one[1] ?? '').trim().replace(/^\.\//, '')
      const problem = pathProblem(path)
      if (problem) badFiles.push(`\`${path}\` ${problem}`)
      else files.push({ path, isNew: one[2] !== undefined })
    }
    const depends = part['depends on']
    out.push({
      id: head[1],
      title: squash(head[2] ?? ''),
      covers: [...(part['covers'] ?? '').matchAll(/REQ-[A-Z0-9-]+/g)].map(m => m[0]),
      files,
      badFiles,
      dependsOn: [...(depends ?? '').matchAll(/\bT\d+\b/g)].map(m => m[0]),
      hasDependsOn: depends !== undefined && (/\bnone\b/i.test(depends) || /\bT\d+\b/.test(depends)),
      steps: part['do'] ?? part['steps'] ?? '',
      checks: codeSpans(part['check'] ?? ''),
      already: part['already there?'] ?? part['already there'] ?? '',
      raw: body,
    })
  }
  return out
}

export function proof(plan: string): Proof | undefined {
  const body = section(plan, REAL_WORLD_PROOF)
  if (body === undefined) return undefined
  const part = fields(body, ['run', 'pass when'])
  const run = part['run'] ?? ''
  const hand = /^`?by hand\b[\s:.`–—-]*([\s\S]*)$/i.exec(run)
  return {
    commands: hand ? [] : codeSpans(run),
    byHand: squash(hand?.[1] ?? ''),
    passWhen: part['pass when'] ?? '',
  }
}

export function plannedFiles(plan: string): PlannedFile[] {
  return tasks(plan).flatMap(task => task.files)
}

/** Whether `path` (relative to the project, `/` between parts) is one the plan names. */
export function isPlanned(path: string, planned: readonly PlannedFile[]): boolean {
  return planned.some(({ path: one }) => {
    if (!one.includes('*')) return one === path
    const pattern = one.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')
    return new RegExp(`^${pattern}$`).test(path)
  })
}

function loops(list: Task[]): string[] {
  const byId = new Map(list.map(task => [task.id, task]))
  const state = new Map<string, 'open' | 'done'>()
  const found: string[] = []
  const visit = (id: string, trail: string[]) => {
    if (state.get(id) === 'done') return
    if (state.get(id) === 'open') {
      found.push([...trail.slice(trail.indexOf(id)), id].join(' → '))
      return
    }
    state.set(id, 'open')
    for (const next of byId.get(id)?.dependsOn ?? []) if (byId.has(next)) visit(next, [...trail, id])
    state.set(id, 'done')
  }
  for (const task of list) visit(task.id, [])
  return found
}

/** Every task that has to finish before each one starts, directly or not. */
function earlier(list: Task[]): Map<string, Set<string>> {
  const byId = new Map(list.map(task => [task.id, task]))
  const out = new Map<string, Set<string>>()
  for (const task of list) {
    const before = new Set<string>()
    const queue = [...task.dependsOn]
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (before.has(id)) continue
      before.add(id)
      queue.push(...(byId.get(id)?.dependsOn ?? []))
    }
    out.set(task.id, before)
  }
  return out
}

function checkRequirements(input: ReadinessInput, list: Task[]): string[] {
  const problems: string[] = []
  const isSmall = input.size === 'small'
  const text = isSmall && input.spec === undefined ? input.plan : input.spec
  const where = isSmall && input.spec === undefined ? 'plan.md' : 'spec.md'
  if (text === undefined) return [`${where} does not exist yet.`]
  if (!isSmall && isBlank(input.intent ?? '')) problems.push('intent.md does not exist yet.')
  const all = requirements(text)
  const live = all.filter(one => !one.isWithdrawn)
  if (live.length === 0) return [...problems, `${where} has no requirement. Write them as "- **REQ-001** [MUST]: …".`]
  if (where === 'spec.md' && !isSmall) problems.push(...lintSpec(text))
  problems.push(...lintRequirements(all))
  for (const one of live) {
    if (isBlank(one.acceptance)) problems.push(`${one.id} has no acceptance criteria.`)
    else if (unfinished(one.acceptance)) problems.push(`${one.id}'s acceptance criteria still say "${unfinished(one.acceptance)}". ${IF_MEANT}`)
  }
  if (list.length > 0) {
    const covered = new Set(list.flatMap(task => task.covers))
    const ids = new Set(live.map(one => one.id))
    for (const id of ids) if (!covered.has(id)) problems.push(`No task covers ${id}.`)
    for (const task of list) {
      for (const id of task.covers) if (!ids.has(id)) problems.push(`${task.id} covers ${id}, which is not in ${where}.`)
    }
  }
  return problems
}

function checkTasks(input: ReadinessInput, list: Task[]): string[] {
  if (input.plan === undefined) return ['plan.md does not exist yet.']
  if (list.length === 0) return ['plan.md has no task. Write each one under a heading such as "### T1: Add the exporter".']
  const problems: string[] = input.badSize ? [`The size "${input.badSize}" is not one of small, standard, high-risk.`] : []
  const seen = new Set<string>()
  for (const task of list) {
    if (seen.has(task.id)) problems.push(`${task.id} is used for two tasks.`)
    seen.add(task.id)
    for (const bad of task.badFiles) problems.push(`${task.id}: ${bad}.`)
    if (task.files.length === 0 && task.badFiles.length === 0) problems.push(`${task.id} names no files (put each path in backticks).`)
    if (isBlank(task.steps)) problems.push(`${task.id} has no steps under "Do".`)
    if (task.checks.length === 0) problems.push(`${task.id} has no check command (put it in backticks).`)
    if (task.checks.length > 1) problems.push(`${task.id} has more than one text in backticks under "Check". Put only the command there; join two commands with &&, or split the task.`)
    if (!task.hasDependsOn) problems.push(`${task.id} does not say what it depends on. Write "none" if nothing.`)
    if (task.covers.length === 0) problems.push(`${task.id} does not say which requirement it covers.`)
    const slot = unfinished(task.raw)
    if (slot) problems.push(`${task.id} still has "${slot}" in it. ${IF_MEANT}`)
    for (const file of task.files) {
      const disk = input.spelled.get(file.path)
      if (disk !== undefined) {
        const plan = file.path.split('/').slice(0, disk.split('/').length).join('/')
        problems.push(`${task.id}: the plan has \`${plan}\` where the disk has \`${disk}\`. Git tells the two apart; macOS and Windows do not. Use the disk's spelling, or another name.`)
      } else if (!file.isNew && !file.path.includes('*') && !input.existing.has(file.path) && !input.ours.has(file.path)) {
        problems.push(`${task.id}: \`${file.path}\` does not exist. Fix the path, or mark it (new).`)
      }
    }
  }
  return problems
}

function checkOrder(list: Task[]): string[] {
  const ids = new Set(list.map(task => task.id))
  const problems = loops(list).map(loop => `Loop: ${loop}.`)
  for (const task of list) {
    for (const id of task.dependsOn) if (!ids.has(id)) problems.push(`${task.id} depends on ${id}, which is not in the plan.`)
  }
  if (problems.length > 0) return problems
  const before = earlier(list)
  list.forEach((one, at) => {
    for (const two of list.slice(at + 1)) {
      if (before.get(one.id)?.has(two.id) || before.get(two.id)?.has(one.id)) continue
      const shared = one.files.find(file => two.files.some(other => other.path === file.path))
      if (shared) problems.push(`${one.id} and ${two.id} both change \`${shared.path}\` with no order between them. Make one depend on the other.`)
    }
  })
  return problems
}

function names(cell: string, id: string): boolean {
  const escaped = id.replace(/[.+?^${}()|[\]\\*]/g, '\\$&')
  return new RegExp(`(?:^|[^\\w-])${escaped}(?:$|[^\\w-])`, 'i').test(cell)
}

function checkConflicts(input: ReadinessInput): string[] {
  const problems = input.duplicateDecisions.map(id => `${id} is used for two different decisions. Give one of them a new number.`)
  if (input.sources.length === 0) return problems
  const body = section(input.plan ?? '', CHECKED_AGAINST)
  if (body === undefined) {
    return [...problems, `plan.md has no "Checked against" table. It has to cover: ${input.sources.map(one => one.id).join(', ')}.`]
  }
  const rows = tableRows(body)
  const coversRest = input.size === 'small' && rows.some(row => /^all others\b/i.test(row['source'] ?? ''))
  const missing = input.sources.filter(one => !coversRest && !rows.some(row => names(row['source'] ?? '', one.id)))
  if (missing.length > 0) problems.push(`"Checked against" does not cover: ${missing.map(one => `${one.id} (${one.what})`).join(', ')}.`)
  for (const row of rows) {
    const source = row['source'] || 'A row with no source'
    const verdict = row['conflict?'] ?? row['conflict'] ?? ''
    const answer = row['resolution'] ?? ''
    if (/^no(?:ne)?\b/i.test(verdict)) {
      if (isBlank(row['overlap'] ?? '') || unfinished(row['overlap'] ?? '')) problems.push(`${source}: say what overlaps, or "nothing".`)
    } else if (/^yes\b/i.test(verdict)) {
      if (isBlank(answer) || unfinished(answer)) problems.push(`${source} conflicts with this plan and nobody has settled it.`)
    } else {
      problems.push(`${source}: "Conflict?" has to say yes or no.`)
    }
  }
  return problems
}

function checkOpen(input: ReadinessInput): string[] {
  const problems: string[] = []
  const text = [input.intent, input.spec, input.plan].filter(one => one !== undefined).join('\n')
  for (const line of withoutComments(text).split(/\r?\n/)) {
    const one = /^\s*[-*]\s+(?:\[([ xX])\]\s+)?(~~)?\*\*(OQ-\d+)\*\*/.exec(line)
    if (!one?.[3] || one[2] || /[xX]/.test(one[1] ?? '') || /\bresolved\b\s*:/i.test(line)) continue
    const blocking = /\bblocking:\s*([^)*]+)/i.exec(line)?.[1]?.trim() ?? ''
    if (blocking === '') problems.push(`${one[3]} does not say what it blocks. Write "Blocking: None" if nothing.`)
    else if (!/^[[`]*none\b/i.test(blocking)) problems.push(`${one[3]} is still open and blocks ${squash(blocking)}.`)
  }
  if (input.plan === undefined) return [...problems, 'plan.md does not exist yet.']
  const people = section(input.plan, NEEDS_A_PERSON)
  if (people === undefined || isBlank(people)) {
    problems.push('plan.md has no "Needs a person" section. Write "none" if nobody has to decide or do anything first.')
  } else {
    for (const one of people.matchAll(/^\s*[-*]\s+\[ \]\s+(.+)$/gm)) problems.push(`Still waiting on a person: ${squash(one[1] ?? '')}`)
    if (!/\[[ xX]\]/.test(people) && !/^[\s*_-]*none\b/i.test(people)) {
      problems.push('"Needs a person" has to be "none" or a list of "- [ ]" items.')
    }
  }
  return problems
}

function checkAlready(input: ReadinessInput, list: Task[]): string[] {
  if (list.length === 0) return ['There is no task to check yet.']
  const problems: string[] = []
  for (const task of list) {
    if (codeSpans(task.already).length === 0 || isBlank(task.already.replace(/`[^`]*`/g, ''))) {
      problems.push(`${task.id}: "Already there?" has to show the search that was run and what it found.`)
    }
    for (const file of task.files) {
      if (file.isNew && input.existing.has(file.path) && !input.ours.has(file.path)) {
        problems.push(`${task.id}: \`${file.path}\` is marked (new) but it is already there.`)
      }
    }
  }
  return problems
}

function checkProof(input: ReadinessInput, list: Task[]): string[] {
  const real = input.plan === undefined ? undefined : proof(input.plan)
  if (!real) return ['plan.md has no "Real-world proof" section.']
  const problems: string[] = []
  if (real.commands.length === 0 && isBlank(real.byHand)) {
    problems.push('"Real-world proof" has no command. Put one in backticks, or write "by hand:" and the steps a person follows.')
  }
  if (real.commands.length > 1) problems.push('"Real-world proof" has more than one text in backticks under "Run". Put only the command there; join two commands with &&.')
  if (isBlank(real.passWhen)) problems.push('"Real-world proof" does not say what counts as a pass.')
  const body = section(input.plan ?? '', REAL_WORLD_PROOF) ?? ''
  if (unfinished(body)) problems.push(`"Real-world proof" still has "${unfinished(body)}" in it. ${IF_MEANT}`)
  const inner = new Set([input.testCommand, ...list.flatMap(task => task.checks)].map(squash).filter(Boolean))
  if (real.commands.length > 0 && real.commands.every(one => inner.has(squash(one)))) {
    problems.push('"Real-world proof" only repeats the tests. Run what the user gets: the built app, the command, the generated file.')
  }
  return problems
}

/** The seven checks. `waived` ids count as passed, and keep their problems on show. */
export function readiness(input: ReadinessInput, waived: ReadonlySet<string>): CheckResult[] {
  const list = tasks(input.plan ?? '')
  const problems = [
    checkRequirements(input, list),
    checkTasks(input, list),
    list.length === 0 ? ['There is no task to check yet.'] : checkOrder(list),
    input.plan === undefined ? ['plan.md does not exist yet.'] : checkConflicts(input),
    checkOpen(input),
    checkAlready(input, list),
    checkProof(input, list),
  ]
  return problems.map((found, at) => ({
    id: at + 1,
    title: CHECK_TITLES[at] ?? '',
    ok: found.length === 0 || waived.has(String(at + 1)),
    waived: found.length > 0 && waived.has(String(at + 1)),
    problems: found,
  }))
}
