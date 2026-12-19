// What only a person can do: approve, waive, agree to a learning. And the status text.

import type { EngineInterface } from 'claude-code'

import type { FeatureView } from '../types'
import {
  checksFor,
  focusName,
  gateFingerprint,
  liveWaivers,
  proofsFor,
  readDocs,
  readLock,
  reviewFor,
  reviewGates,
  today,
  treeProblems,
  viewOf,
  type Lock,
} from './feature'
import { changedFiles, codeHash, head, userName } from './git'
import { isPlanned, proof } from './plan'
import { addReleased, changeLedger, definedIds, featureNames, LEARNINGS, readText, recordsOf, stateOf, type Project } from './project'
import { sentence, short, squash } from './text'

const NO_PROJECT = 'Prodoto is not set up in this project. Run /prodoto:setup.'

async function askPerson($: EngineInterface, question: string, options: [string, string]): Promise<'yes' | 'no' | 'nobody'> {
  try {
    const said = await $.ui.ask(question, { header: 'Prodoto', options })
    return said === options[0] ? 'yes' : 'no'
  } catch {
    return 'nobody'
  }
}

async function approver($: EngineInterface, project: Project): Promise<{ name: string; refusal: string }> {
  const { name, email } = await userName($, project.root)
  if (!name) return { name: '', refusal: 'Git does not know your name, so the approval cannot be signed. Set it with: git config user.name "Your Name"' }
  const allowed = project.config.approvers.map(one => one.toLowerCase())
  const isAllowed = allowed.length === 0 || allowed.includes(name.toLowerCase()) || (email !== '' && allowed.includes(email.toLowerCase()))
  return { name, refusal: isAllowed ? '' : `${name} is not on this project's list of approvers (${project.config.approvers.join(', ')}).` }
}

const NOBODY = 'Nobody could be asked, so nothing was approved. An approval needs a person in an open session.'

async function pick($: EngineInterface, project: Project, wanted: string | undefined): Promise<{ name: string; problem: string }> {
  const name = await focusName($, project, wanted)
  if (name) return { name, problem: '' }
  const names = await featureNames($, project)
  if (names.length === 0) return { name: '', problem: 'There is no feature yet. Start one with /prodoto:next.' }
  return { name: '', problem: `There is no feature "${wanted}". There is: ${names.join(', ')}.` }
}

// ---------------------------------------------------------------- approve

export async function approve($: EngineInterface, project: Project | undefined, args: string): Promise<string> {
  if (!project) return NO_PROJECT
  if (project.problem) return project.problem
  const words = args.trim().split(/\s+/).filter(Boolean)
  const gate = /^(?:plan|release)$/i.test(words[0] ?? '') ? words.shift()?.toLowerCase() : undefined
  const { name, problem } = await pick($, project, words[0])
  if (problem) return problem
  const lock = await readLock($, project, name)
  const isRelease = gate === 'release' || (gate === undefined && lock.approval !== undefined)
  return isRelease ? approveRelease($, project, lock) : approvePlan($, project, lock)
}

async function approvePlan($: EngineInterface, project: Project, lock: Lock): Promise<string> {
  const { docs, ledger } = lock
  const name = docs.name
  if (lock.approval) return `The plan for "${name}" is already approved, by ${lock.approval.by}. The code is open for it.`
  const now = await $.clock.now()
  const waivers = lock.isTrusted ? liveWaivers(ledger, today(now)) : []
  const checks = await checksFor($, project, lock)
  const problems = checks.filter(one => !one.ok).map(one => `Check ${one.id}, ${one.title}:\n${one.problems.map(text => `  - ${text}`).join('\n')}`)
  const reviews = []
  for (const gate of reviewGates(docs.size).filter(one => one !== 'code')) {
    const review = await reviewFor($, project, lock, gate, waivers.some(one => one.item === 'review'))
    reviews.push(review)
    if (!review.ok) problems.push(`Review: ${review.problem}.`)
  }
  if (problems.length > 0) return `Not approved. The plan for "${name}" is not ready.\n\n${problems.join('\n')}`
  const { name: by, refusal } = await approver($, project)
  if (refusal) return `Not approved. ${refusal}`

  const files = [...new Set(lock.planned.map(one => one.path))]
  const waived = checks.filter(one => one.waived)
  const proven = reviews.reduce((sum, one) => sum + one.proven, 0)
  const found = reviews.reduce((sum, one) => sum + one.found, 0)
  const fixed = reviews.reduce((sum, one) => sum + one.fixed, 0)
  const said = await askPerson(
    $,
    [
      `Approve the plan for "${name}"?`,
      ...(lock.stops.length > 0 ? [`It stopped because: ${lock.stops.join(' ')}`] : []),
      ...(lock.isTrusted ? [] : ['Its earlier approvals came from somewhere else and are replaced.']),
      `Size: ${docs.size}. ${lock.list.length} task${lock.list.length === 1 ? '' : 's'}, ${files.length} file${files.length === 1 ? '' : 's'}.`,
      waived.length > 0 ? `${7 - waived.length} of 7 checks pass, ${waived.length} waived (${waived.map(one => one.id).join(', ')}).` : 'All 7 checks pass.',
      ...(reviews.length > 0 ? [`The review proved ${proven} claims and found ${found} problems, ${fixed} fixed.`] : []),
      'Claude can then change the files the plan names, and no others.',
    ].join(' '),
    ['Approve', 'Not yet'],
  )
  if (said === 'nobody') return NOBODY
  if (said === 'no') return 'Not approved. The code stays locked.'
  if ((await readDocs($, project, name)).fingerprint !== docs.fingerprint) return 'Not approved. The plan changed while you were reading it. Look again, and type the command once more.'

  // What stopped the work stays unplanned after this approval, so the release still asks for it.
  const strays = new Set(ledger.stops.filter(one => one.kind === 'files' && one.clearedAt === '').flatMap(one => one.files))
  const baseline = ((await changedFiles($, project)) ?? []).filter(file => !strays.has(file))
  const commit = await head($, project.root)
  const at = new Date(await $.clock.now()).toISOString()
  await changeLedger($, project, name, old => ({
    ...old,
    approvals: [
      ...old.approvals,
      {
        gate: 'plan',
        fingerprint: docs.fingerprint,
        by,
        at,
        size: docs.size,
        ready: `${7 - waived.length}/7`,
        files,
        baseline: baseline.filter(file => !isPlanned(file, lock.planned)),
        head: commit,
        waivers: waivers.map(one => one.id),
      },
    ],
  }))
  return `Approved by ${by}. The code is open for "${name}" (plan ${short(docs.fingerprint)}). Type /prodoto:next to build it.`
}

async function releaseProblems($: EngineInterface, project: Project, lock: Lock, code: string): Promise<string[]> {
  const { docs, ledger } = lock
  if (!lock.approval) return [`The plan is not approved: ${sentence(lock.reason)}`]
  if (code === '') return ['This project is not in git, so a release cannot be tied to its code. Run git init and commit first.']
  const problems = await treeProblems($, project, lock)
  const waived = new Set(liveWaivers(ledger, today(await $.clock.now())).map(one => one.item))
  if (!waived.has('evidence')) {
    for (const one of proofsFor(project, lock, code)) {
      if (one.state === 'passed' || one.state === 'by hand') continue
      const why = one.state === 'stale' ? 'passed on older code' : one.state === 'failed' ? 'failed' : 'has not run'
      problems.push(`\`${one.command}\` (${one.label}) ${why}.`)
    }
  }
  if (docs.size !== 'small') {
    const review = await reviewFor($, project, lock, 'code', waived.has('review'))
    if (!review.ok) problems.push(`Review: ${review.problem}.`)
  }
  return problems
}

async function approveRelease($: EngineInterface, project: Project, lock: Lock): Promise<string> {
  const name = lock.docs.name
  const code = await codeHash($, project)
  if (lock.release) {
    const said = `The release of "${name}" is already approved, by ${lock.release.by}.`
    const view = await viewOf($, project, lock)
    return view.stage !== 'ship' || view.waiting === '' ? said : `${said} The code here is different now. To release it as it is, type /prodoto:approve plan ${name} first. That opens it again, so the checks can run on it.`
  }
  const problems = await releaseProblems($, project, lock, code)
  if (problems.length > 0) return `Not approved. "${name}" is not ready to release.\n\n${problems.map(one => `- ${one}`).join('\n')}`
  const { name: by, refusal } = await approver($, project)
  if (refusal) return `Not approved. ${refusal}`

  const real = proof(lock.docs.plan ?? '')
  if (real?.byHand) {
    const seen = await askPerson($, `Did you do this yourself and see it pass? ${real.byHand} It passes when: ${squash(real.passWhen)}`, ['Yes, it passed', 'No'])
    if (seen === 'nobody') return NOBODY
    if (seen === 'no') return 'Not approved. The real-world proof has to pass first.'
  }
  const checks = proofsFor(project, lock, code).filter(one => one.state === 'passed').length
  const said = await askPerson(
    $,
    `Approve the release of "${name}"? ${checks} check${checks === 1 ? '' : 's'} passed on this exact code. Claude can then merge it. Claude cannot deploy it or tag it: that stays with you.`,
    ['Approve release', 'Not yet'],
  )
  if (said === 'nobody') return NOBODY
  if (said === 'no') return 'Not approved. Nothing can be merged yet.'
  if ((await codeHash($, project)) !== code) return 'Not approved. The code changed while you were deciding. Type the command once more.'

  const at = new Date(await $.clock.now()).toISOString()
  const commit = await head($, project.root)
  const ledger = await changeLedger($, project, name, old => ({
    ...old,
    approvals: [
      ...old.approvals,
      { gate: 'release', fingerprint: code, by, at, size: lock.docs.size, ready: lock.approval?.ready ?? '', files: [], baseline: [], head: commit, waivers: [] },
    ],
  }))
  await addReleased($, code)
  const review = await reviewFor($, project, lock, 'code', false)
  const plans = ledger.approvals.filter(one => one.gate === 'plan').length
  await addResult($, project, [
    at.slice(0, 10),
    name,
    lock.docs.size,
    plans === 1 && ledger.stops.length === 0 ? 'yes' : 'no',
    String(ledger.runs.filter(one => !one.ok && !one.isEarly).length),
    String(ledger.surprises.length),
    String(new Set(ledger.stops.filter(one => one.kind === 'files').flatMap(one => one.files)).size),
    lock.docs.size === 'small' ? 'none' : `${review.found} / ${review.fixed}`,
    String(ledger.waivers.length),
  ], plans > 1 && stateOf(await readText($, `${recordsOf(project)}/${name}/ship.md`)) !== 'merged')
  return `Release approved by ${by}. Claude may merge this code (${short(code)}) and nothing else. Type /prodoto:next to ship it.`
}

// ---------------------------------------------------------------- waive

const WAIVE_HELP =
  'Type: /prodoto:waive <what> [feature] until <YYYY-MM-DD> because <reason>\n' +
  '<what> is the number of a readiness check (1 to 7), "review" or "evidence".\n' +
  'Example: /prodoto:waive 4 csv-export until 2030-01-31 because the old spec is being retired'

export async function waive($: EngineInterface, project: Project | undefined, args: string): Promise<string> {
  if (!project) return NO_PROJECT
  const said = /^([1-7]|review|evidence)(?:\s+(?!until\b)(\S+))?\s+until\s+(\d{4}-\d{2}-\d{2})\s+because\s+([\s\S]+)$/i.exec(args.trim())
  if (!said) return WAIVE_HELP
  const item = (said[1] ?? '').toLowerCase()
  const expires = said[3] ?? ''
  const reason = squash(said[4] ?? '')
  const day = today(await $.clock.now())
  if (Number.isNaN(Date.parse(expires)) || new Date(expires).toISOString().slice(0, 10) !== expires) return `${expires} is not a date.\n${WAIVE_HELP}`
  if (expires < day) return `${expires} is in the past.`
  if (reason.length < 8) return 'Give a reason someone else can follow later.'
  const { name, problem } = await pick($, project, said[2])
  if (problem) return problem
  const { name: by, refusal } = await approver($, project)
  if (refusal) return `Not waived. ${refusal}`
  const what = /^\d$/.test(item) ? `readiness check ${item}` : item === 'review' ? 'the advocate and adversary reviews' : 'the check results needed for release'
  const answer = await askPerson($, `Waive ${what} for "${name}" until ${expires}? Reason: ${reason}`, ['Waive', 'Keep it'])
  if (answer === 'nobody') return NOBODY
  if (answer === 'no') return 'Nothing was waived.'
  const at = new Date(await $.clock.now()).toISOString()
  await changeLedger($, project, name, old => ({
    ...old,
    waivers: [...old.waivers, { id: `W-${old.waivers.length + 1}`, item, reason, by, at, expires }],
  }))
  return `Waived by ${by}: ${what} for "${name}", until ${expires}. It is recorded with the reason.`
}

// ---------------------------------------------------------------- learnings

const LEARNINGS_START = `# Learnings

What the builds here taught us. Prodoto adds a row to the results by itself. Claude proposes each
learning and a person agrees to it. Every plan is then checked against the learnings, until one is
marked [retired].

## Results

| Date | Feature | Size | Worked first time | Failed checks | Surprises | Unplanned files | Review: found / fixed | Waivers |
| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: |

## Learnings
`

async function learningsText($: EngineInterface, project: Project): Promise<string> {
  return (await readText($, `${recordsOf(project)}/${LEARNINGS}`)) ?? LEARNINGS_START
}

/** `isAgain`: the feature was released before and not merged, so its last row is replaced. */
async function addResult($: EngineInterface, project: Project, cells: string[], isAgain: boolean): Promise<void> {
  const lines = (await learningsText($, project)).split('\n')
  const row = `| ${cells.map(cell => cell.replace(/\|/g, '/')).join(' | ')} |`
  const old = isAgain ? lines.findLastIndex(line => /^\|/.test(line) && line.split('|')[2]?.trim() === cells[1]) : -1
  if (old >= 0) lines.splice(old, 1)
  const start = lines.findIndex(line => /^##\s+Results/i.test(line))
  let end = start + 1
  for (let at = start + 1; at < lines.length && !/^##\s/.test(lines[at] ?? ''); at++) if (/^\|/.test(lines[at] ?? '')) end = at + 1
  if (start < 0) lines.push('', '## Results', '', row)
  else lines.splice(end, 0, row)
  await $.fs.write(`${recordsOf(project)}/${LEARNINGS}`, lines.join('\n'))
  // Two branches that each add a row: git then keeps both, and there is no conflict to solve.
  const attributes = `${recordsOf(project)}/.gitattributes`
  const said = (await readText($, attributes)) ?? ''
  if (!said.includes(LEARNINGS)) await $.fs.write(attributes, `${said}${said === '' || said.endsWith('\n') ? '' : '\n'}${LEARNINGS} merge=union\n`)
}

export type Learning = { title: string; missed: string; step: string; why: string; apply: string }

export async function learn($: EngineInterface, project: Project | undefined, one: Learning): Promise<string> {
  if (!project) return NO_PROJECT
  const said = await askPerson(
    $,
    `Add this learning? "${one.title}" What was missed: ${one.missed} Should have been caught at: ${one.step}. From now on: ${one.apply}`,
    ['Add it', 'Leave it out'],
  )
  if (said === 'nobody') return 'Nobody could be asked, so the learning was not added. Show it to the person in your answer.'
  if (said === 'no') return 'The person left it out. Ask what they would change, if it matters.'
  const { name: by } = await userName($, project.root)
  const text = (await learningsText($, project)).trimEnd()
  const last = Math.max(0, ...definedIds(text, 'L').map(entry => Number(entry.id.slice(2))))
  const id = `L-${String(last + 1).padStart(3, '0')}`
  const entry = [
    `### ${id}: ${squash(one.title)}`,
    '',
    `- **What was missed:** ${squash(one.missed)}`,
    `- **Step that should have caught it:** ${squash(one.step)}`,
    `- **Why:** ${squash(one.why)}`,
    `- **How to apply:** ${squash(one.apply)}`,
    `- **Agreed by:** ${by || 'a person'}, ${today(await $.clock.now())}`,
  ].join('\n')
  await $.fs.write(`${recordsOf(project)}/${LEARNINGS}`, `${text}\n\n${entry}\n`)
  return `Added as ${id}. Every new plan is checked against it.`
}

// ---------------------------------------------------------------- surprises

export type SurpriseReport = { feature: string | undefined; task: string; what: string; needs: string }

export async function surprise($: EngineInterface, project: Project | undefined, one: SurpriseReport): Promise<string> {
  if (!project) return NO_PROJECT
  const { name, problem } = await pick($, project, one.feature)
  if (problem) return problem
  const at = new Date(await $.clock.now()).toISOString()
  const isStop = one.needs !== 'nothing'
  const what = squash(one.what)
  await changeLedger($, project, name, old => ({
    ...old,
    surprises: [...old.surprises, { what, needs: one.needs, task: one.task, at }],
    stops: isStop ? [...old.stops, { kind: 'surprise', detail: `${what} (needs a ${one.needs}).`, files: [], at, clearedAt: '' }] : old.stops,
  }))
  $.ui.toast(`Surprise: ${sentence(what)}${isStop && project.config.gates ? ' Work has stopped.' : ''}`, { timeoutMs: 12_000 })
  if (isStop && !project.config.gates) return `Recorded. Stop here, although the gates are off. Tell the person what you found and what you suggest, and update plan.md once they agree.`
  return isStop
    ? `Recorded, and the code is locked again. Tell the person what you found and what you suggest. Update plan.md, then they type /prodoto:approve plan ${name}.`
    : 'Recorded. The build goes on. Tell the person about it in your next message.'
}

// ---------------------------------------------------------------- status

const RAIL: [FeatureView['stage'], string][] = [
  ['intent', 'Intent'],
  ['prd', 'PRD'],
  ['plan', 'Plan'],
  ['build', 'Build'],
  ['verify', 'Verify'],
  ['ship', 'Ship'],
]

export function railText(view: FeatureView): string {
  const at = view.stage === 'done' ? RAIL.length : RAIL.findIndex(([stage]) => stage === view.stage)
  return RAIL.map(([, name], index) => (index < at ? `✓ ${name}` : index === at ? `[${name}]` : name)).join('  ')
}

export function describe(view: FeatureView, isGated: boolean): string {
  const lines = [
    `${view.title} (${view.name}), ${view.size}`,
    railText(view),
    '',
    !isGated ? 'The gates are off: nothing is blocked.' : view.isLocked ? `Code is locked: ${sentence(view.lockReason)}` : 'Code is open for the files the plan names.',
    `Ready: ${view.ready} of 7`,
    ...view.checks.flatMap(one => [
      `  ${one.waived ? '~' : one.ok ? '✓' : '✗'} ${one.id}. ${one.title}${one.waived ? ' (waived)' : ''}`,
      ...(one.ok ? [] : one.problems.slice(0, 12).map(text => `      - ${text}`)),
      ...(one.ok || one.problems.length <= 12 ? [] : [`      - and ${one.problems.length - 12} more`]),
    ]),
  ]
  if (view.reviews.length > 0) {
    lines.push('Reviews:', ...view.reviews.map(one => `  ${one.ok ? '✓' : '✗'} ${one.gate}: ${one.ok ? `${one.proven} proven, ${one.found} found, ${one.fixed} fixed` : one.problem}`))
  }
  if (!['intent', 'prd', 'plan'].includes(view.stage)) {
    lines.push('Check results:', ...view.proofs.map(one => `  ${one.state === 'passed' ? '✓' : '·'} \`${one.command}\` (${one.label}): ${one.state === 'stale' ? 'passed, but on older code' : one.state}`))
  }
  if (view.surprises.length > 0) lines.push('Surprises:', ...view.surprises.map(one => `  - ${one}`))
  if (view.stops.length > 0) lines.push('Stopped:', ...view.stops.map(one => `  - ${one}`))
  lines.push('', `Next: ${view.next}`)
  return lines.join('\n')
}

/** The check tool's answer: the status, plus the fingerprints a review has to carry. */
export async function check($: EngineInterface, project: Project | undefined, wanted: string | undefined): Promise<string> {
  if (!project) return NO_PROJECT
  const { name, problem } = await pick($, project, wanted)
  const head = `Records: ${project.config.recordsDir}/. Gates: ${project.config.gates ? 'on' : 'off (nothing is blocked)'}. Test command: ${project.config.testCommand ? `\`${project.config.testCommand}\`` : 'not set'}.`
  if (problem) return `${head}\n${problem}`
  const lock = await readLock($, project, name)
  const view = await viewOf($, project, lock)
  const prints: string[] = []
  for (const gate of reviewGates(lock.docs.size)) {
    if (gate === 'code' ? view.stage === 'verify' : true) prints.push(`${gate} ${short(await gateFingerprint($, project, lock.docs, gate)) || 'none'}`)
  }
  return [head, ...(project.problem ? [project.problem] : []), '', describe(view, project.config.gates), ...(prints.length > 0 ? ['', `Fingerprints for reviews: ${prints.join(', ')}`] : [])].join('\n')
}

export async function status($: EngineInterface, project: Project | undefined, args: string): Promise<string> {
  if (!project) return NO_PROJECT
  const { name, problem } = await pick($, project, args.trim() || undefined)
  if (problem) return problem
  return describe(await viewOf($, project, await readLock($, project, name)), project.config.gates)
}
