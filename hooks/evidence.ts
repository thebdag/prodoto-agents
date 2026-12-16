// After a command ran: write down check results, and catch files the plan does not name.

import type { EngineInterface } from 'claude-code'

import { checkCommands, readLocks, type Lock } from './feature'
import { changedFiles, codeHash, committedFiles, head } from './git'
import { isPlanned } from './plan'
import { changeLedger, findProject, realPath, resolvePath, type Project } from './project'
import { checkRun } from './shell'
import { squash } from './text'

export type Before = { project: Project; locks: Lock[]; stamps: Map<string, string>; head: string }

async function stampsOf($: EngineInterface, project: Project, locks: readonly Lock[]): Promise<Map<string, string>> {
  const stamps = new Map<string, string>()
  for (const file of (await changedFiles($, project)) ?? []) {
    if (locks.some(lock => lock.approval && isPlanned(file, lock.planned))) continue
    const stat = await $.fs.stat(`${project.root}/${file}`).catch(() => undefined)
    stamps.set(file, stat ? `${stat.size}:${stat.mtimeMs}` : 'gone')
  }
  return stamps
}

/** Looks at the working copy before a command that may change it. undefined when no build is open here. */
export async function lookBefore($: EngineInterface): Promise<Before | undefined> {
  const project = await findProject($, await realPath($, await $.session.cwd()))
  if (!project) return undefined
  const locks = await readLocks($, project)
  if (!locks.some(lock => lock.last && !lock.release)) return undefined
  return { project, locks, stamps: await stampsOf($, project, locks), head: await head($, project.root) }
}

export type Ran = { isError: boolean; text: string; result: unknown }

/** 'passed' or 'failed' only when the exit code is known. Anything else is no evidence. */
export function outcome(ran: Ran): 'passed' | 'failed' | undefined {
  if (ran.isError) return /^(?:Error:\s*)?Exit code \d+/.test(ran.text) ? 'failed' : undefined
  const result = ran.result
  if (result === null || typeof result !== 'object') return undefined
  const said = result as Record<string, unknown>
  if (said['interrupted'] === true || said['backgroundTaskId'] !== undefined || said['timedOut'] === true) return undefined
  return typeof said['stdout'] === 'string' ? 'passed' : undefined
}

/** Whether the task this check belongs to still has files nobody changed since the approval: then the check is meant to fail. */
async function hasUntouchedFiles($: EngineInterface, project: Project, lock: Lock, check: string): Promise<boolean> {
  const files = lock.list.filter(task => task.checks.map(squash).includes(check)).flatMap(task => task.files)
  if (files.length === 0 || !lock.approval) return false
  const now = await head($, project.root)
  const touched = [...((await changedFiles($, project)) ?? []), ...(lock.approval.head && now ? await committedFiles($, project, lock.approval.head, now) : [])]
  return files.some(file => !touched.some(one => isPlanned(one, [file])))
}

const MOVES_HISTORY = /\bgit\b[^|;&]*\b(?:pull|merge|rebase|switch|checkout|reset|cherry-pick|am|bisect)\b/

/** What to tell Claude about the run, as facts. The person gets a toast for whatever stops the work. */
export async function lookAfter($: EngineInterface, before: Before, command: string, ran: Ran): Promise<string[]> {
  const { project } = before
  const notes: string[] = []
  const at = new Date(await $.clock.now()).toISOString()
  const open = before.locks.filter(lock => lock.approval)
  // A released feature is finished: its records are left alone.
  const mine = open.length > 0 ? open : before.locks.filter(lock => lock.last && !lock.release)

  // Files the plan does not name.
  if (project.config.gates && open.length > 0) {
    const after = await stampsOf($, project, before.locks)
    const fresh = [...after].filter(([file, stamp]) => before.stamps.get(file) !== stamp).map(([file]) => file)
    const now = await head($, project.root)
    if (before.head && now && now !== before.head && !MOVES_HISTORY.test(command)) {
      for (const file of await committedFiles($, project, before.head, now)) {
        if (!open.some(lock => isPlanned(file, lock.planned)) && !before.stamps.has(file)) fresh.push(file)
      }
    }
    const known = new Set(open.flatMap(lock => lock.approval?.baseline ?? []))
    const files = [...new Set(fresh)].filter(file => !known.has(file))
    if (files.length > 0) {
      const listed = files.slice(0, 5).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '')
      const detail = `${files.length === 1 ? 'A file' : 'Files'} the plan does not name changed while a command ran: ${listed}.`
      for (const lock of open) {
        await changeLedger($, project, lock.docs.name, old => ({ ...old, stops: [...old.stops, { kind: 'files', detail, files, at, clearedAt: '' }] }))
      }
      $.ui.toast(`${detail} Work has stopped.`, { timeoutMs: 12_000 })
      notes.push(
        `Prodoto stopped the build. ${detail} The command may have done it, or the person, who can edit files at any time. Tell the person, and ask which it was. ` +
          `If the command did it, put ${files.length === 1 ? 'it' : 'them'} back (git restore, or rm for a new file), or add ${files.length === 1 ? 'it' : 'them'} to plan.md and a person approves the plan again.`,
      )
    }
  }

  // Check results.
  const result = outcome(ran)
  let code: string | undefined
  for (const lock of mine) {
    const run = checkRun(command, checkCommands(project, lock))
    if (!run) continue
    const cwd = await realPath($, await $.session.cwd())
    const place = run.dir ? await realPath($, resolvePath(cwd, run.dir)) : cwd
    if (place !== project.root) {
      notes.push(`Prodoto did not record \`${run.check}\`: it ran in another folder than the project's own (${project.root}).`)
      continue
    }
    if (result === undefined) {
      notes.push(`Prodoto did not record \`${run.check}\`: it did not run to an end that shows whether it passed.`)
      continue
    }
    if (!run.isExact) {
      notes.push(`Prodoto did not record \`${run.check}\`, because the exit code may be that of another command on the same line. Only the check on its own counts.`)
      continue
    }
    code ??= await codeHash($, project)
    const hash = code
    const limit = project.config.maxFailedTries
    let tries = 0
    const isUnwritten = result === 'failed' && (await hasUntouchedFiles($, project, lock, run.check))
    await changeLedger($, project, lock.docs.name, old => {
      const since = [...old.approvals].reverse().find(one => one.gate === 'plan')?.at ?? ''
      const isEarly = result === 'failed' && isUnwritten && !old.runs.some(one => one.command === run.check && one.at > since)
      const runs = [...old.runs, { command: run.check, ok: result === 'passed', at, code: hash, ...(isEarly ? { isEarly } : {}) }]
      const same = runs.filter(one => one.command === run.check && one.at > since && !one.isEarly)
      tries = same.length - 1 - same.findLastIndex(one => one.ok)
      const isNew = tries >= limit && !old.stops.some(stop => stop.kind === 'tries' && stop.clearedAt === '' && stop.at > since)
      const detail = `\`${run.check}\` failed ${tries} times in a row.`
      return { ...old, runs, stops: isNew ? [...old.stops, { kind: 'tries', detail, files: [], at, clearedAt: '' }] : old.stops }
    })
    if (result === 'passed') notes.push(`Prodoto recorded \`${run.check}\` as passed for "${lock.docs.name}".`)
    else if (tries >= limit) {
      $.ui.toast(`\`${run.check}\` failed ${tries} times in a row.${project.config.gates ? ' Work has stopped.' : ''}`, { timeoutMs: 12_000 })
      notes.push(`${project.config.gates ? 'Prodoto stopped the build' : 'Prodoto'}: \`${run.check}\` failed ${tries} times in a row. The person decides how to go on. Tell them what was tried and what each try showed.`)
    } else if (tries === 0) notes.push(`Prodoto recorded \`${run.check}\` as failed. The task is not written yet, so this does not count as a try.`)
    else notes.push(`Prodoto recorded \`${run.check}\` as failed (try ${tries} of ${limit}).`)
  }
  return notes
}
