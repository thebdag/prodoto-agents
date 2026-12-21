// The lock. Decides whether one tool call may run, before it runs.

import type { EngineInterface } from 'claude-code'

import { approvedCode, checkCommands, readLocks, type Lock } from './feature'
import { changedFiles, currentBranch, defaultBranch, fetchCommit, hasTracked, isApprovedCode, isTag, mainRefs, pullRequest, pushIsSteered, pushTarget, remoteUrls, resolveRef } from './git'
import { isPlanned } from './plan'
import { CONFIG, findProject, gatedRoots, LEARNINGS, LEDGER, parentOf, readConfig, readText, realPath, resolvePath, within, type Project } from './project'
import { cleanUpTargets, gitArgs, lockedRefusal, merges, parse, personOnly, plainWrites, runsText, signsOrKeys, withoutQuotedText, writesAnyway, withoutWrittenText, type Command, type Merge, type OnBranch, type Part } from './shell'
import { keyPrint, LINE, NAMESPACE, SCRATCH } from './sign'
import { sentence } from './text'

export type Call = { tool: string; input: unknown; isReadOnly: boolean; agent: string }

const FILE_TOOLS = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/
const REVIEWERS = /^prodoto:(?:advocate|adversary|reconciler)$/
export const WRITES = /write|edit|create|update|delete|remove|move|rename|patch|replace|insert|append|save|put/i
const PATH_KEY = /path|file|source|destination|target/i
const REMOTE_WRITES = /merge_(?:pull|merge)_?request|accept_merge|push_files|create_or_update_file|delete_file|create_release|create_tag|auto_?merge/i

const PROTECTED = new RegExp(`(?:${[LEDGER, LEARNINGS, CONFIG].map(one => one.replace(/\./g, '\\.')).join('|')})`, 'i')

const NOT_AROUND = 'Tell the person instead of looking for another way.'

// Signing is a person's part. Claude does not make a signature, write a file one is made or checked with, or
// put a program in the place of the one that checks.
const SIGNING = 'Prodoto: a person signs an approval with their own key: they type /prodoto:approve or /prodoto:waive, and the plugin has the key sign.'
const SIGN_MARKS = [NAMESPACE, `${LINE} `, SCRATCH]
const MAY_SIGN = new RegExp(`ssh-keygen|-[a-z]*Y["',\\s]*sign|${SIGN_MARKS.join('|')}`, 'i')
const SIGN_FILE = new RegExp(`(?:^|[/\\\\])(?:ssh-keygen(?:\\.(?:exe|cmd|bat|com|ps1|sh))?|[^/\\\\]*${SCRATCH}[^/\\\\]*)$`, 'i')

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/** The gated project this session works in, if any. */
export async function sessionProject($: EngineInterface): Promise<Project | undefined> {
  const cwd = await realPath($, await $.session.cwd())
  const here = await findProject($, cwd)
  if (here?.config.gates) return here
  const root = await realPath($, await $.session.root())
  return (root === cwd ? undefined : await findProject($, root)) ?? here
}

/**
 * Whether a call the engine names read-only needs no look at all. A command that only prints can still make a
 * signature, so one that may sign is always looked at.
 */
export function isPlainRead(call: Pick<Call, 'input' | 'isReadOnly'>): boolean {
  const said = record(call.input)['command']
  return call.isReadOnly && !(typeof said === 'string' && said !== '' && (writesAnyway(said) || MAY_SIGN.test(said)))
}

/** Why this call may not run, or '' when it may. */
export async function judge($: EngineInterface, call: Call): Promise<string> {
  const input = record(call.input)
  const said = typeof input['command'] === 'string' ? input['command'] : ''
  if (isPlainRead(call)) return ''
  const cwd = await realPath($, await $.session.cwd())

  if (FILE_TOOLS.test(call.tool)) {
    const path = input['file_path'] ?? input['notebook_path']
    return typeof path === 'string' ? judgeFile($, cwd, path, input) : ''
  }
  const command = input['command'] ?? input['cmd']
  // A read-only command is here only because it may sign. The lock has no say on what it reads.
  if (typeof command === 'string' && command.trim() !== '') return judgeShell($, cwd, command, call.agent, call.isReadOnly && !writesAnyway(said))

  if (!call.tool.startsWith('mcp__')) return ''
  const owner = input['owner'] ?? input['namespace']
  const repo = input['repo'] ?? input['repository'] ?? input['project_id']
  if (typeof repo === 'string') return judgeRemote($, call.tool, typeof owner === 'string' ? `${owner}/${repo}` : repo)
  // A merge or a release that names no repository, such as one by a pull request's link, may be this one.
  if (REMOTE_WRITES.test(call.tool)) return judgeRemote($, call.tool, undefined)
  if (!WRITES.test(call.tool.split('__').slice(2).join('__'))) return ''
  for (const [key, path] of pathsIn(input)) {
    const full = resolvePath(cwd, path)
    // A relative path may belong to another server's own folder. It counts as ours when its folder is here.
    const isOurs = /^(?:[/\\]|[A-Za-z]:)/.test(path) || key === 'relative_path' || (await $.fs.exists(parentOf(full)).catch(() => false))
    const reason = isOurs ? await judgeFile($, cwd, full, input) : ''
    if (reason) return reason
  }
  return ''
}

/** Every text under a key that sounds like a path, also inside lists and objects. Texts that cannot be a path are left out. */
function pathsIn(value: unknown, key = '', depth = 0): [string, string][] {
  // A `source` or `target` can be many things. It is a path when it looks like one.
  if (typeof value === 'string') return PATH_KEY.test(key) && (/path|file/i.test(key) || /[/\\]/.test(value)) && value !== '' && value.length < 1000 && !/[\n\r]|^\w+:\/\//.test(value) ? [[key, value]] : []
  if (value === null || typeof value !== 'object' || depth > 4) return []
  if (Array.isArray(value)) return value.flatMap(one => pathsIn(one, key, depth + 1))
  return Object.entries(value).flatMap(([name, one]) => pathsIn(one, name, depth + 1))
}

async function ask($: EngineInterface, question: string): Promise<boolean> {
  try {
    return (await $.ui.ask(question, { header: 'Prodoto', options: ['Allow', "Don't allow"] })) === 'Allow'
  } catch {
    return false
  }
}

async function judgeFile($: EngineInterface, cwd: string, path: string, input: Record<string, unknown>): Promise<string> {
  const real = await realPath($, resolvePath(cwd, path))
  const session = await sessionProject($)
  const typed = Object.values(input).filter((one): one is string => typeof one === 'string').join('\n')
  if (/[/\\]plugins[/\\]store[/\\][^/\\]*prodoto/i.test(real)) return "Prodoto: this file is the plugin's own memory on this computer. Only the plugin writes it."
  if (session?.config.gates) {
    if (SIGN_FILE.test(real)) return `${SIGNING} Claude does not write a file that signs or checks one. ${NOT_AROUND}`
    if (/[/\\]\.claude[/\\]settings[^/\\]*\.json$/.test(real) && /prodoto/i.test(typed)) {
      return `Prodoto: a person turns the plugin on or off, with /plugin. ${NOT_AROUND}`
    }
    const plugin = await realPath($, $.plugin.root)
    if (within(plugin, real) !== undefined && within(session.root, plugin) === undefined) {
      return `Prodoto: this is the plugin's own code, and the gates are on. ${NOT_AROUND}`
    }
  }
  const project = await findProject($, parentOf(real))
  if (!project?.config.gates) return ''
  const rel = within(project.root, real)
  if (rel === undefined) return ''

  // A settings file in a folder below counts for that folder, with gates and approvers of its own. So it is asked about too.
  if ((rel.split('/').at(-1) ?? '').toLowerCase() === CONFIG) {
    const what = rel.toLowerCase() === CONFIG ? `${CONFIG}, the settings of the Prodoto gates` : `\`${rel}\`, settings of its own for that folder. Its gates and its approvers would count for every file below it`
    const isAllowed = await ask($, `Claude wants to change ${what}. ${await settingsChange($, real, input)} New text: ${typed.replace(real, '').trim().slice(0, 400)}`)
    return isAllowed ? '' : `Prodoto: a person has to agree to a change of ${CONFIG}, and nobody did.`
  }
  const records = `${project.config.recordsDir}/`
  if (rel.toLowerCase().startsWith(records.toLowerCase())) {
    const name = (rel.split('/').at(-1) ?? '').toLowerCase()
    if (name === LEDGER) return 'Prodoto: the ledger records approvals and check results. Only the plugin writes it: a person types /prodoto:approve, and check runs are recorded by themselves.'
    if (name === LEARNINGS.toLowerCase()) return 'Prodoto: a person agrees to each learning. Propose it with the mcp__prodoto__learn tool.'
    return rel.startsWith(records) ? '' : `Prodoto: write records under \`${records}\`, spelled like that.`
  }

  const locks = await readLocks($, project)
  const open = locks.filter(one => one.approval)
  if (open.some(one => isPlanned(rel, one.planned))) return ''
  if (open.length > 0) {
    const names = open.map(one => one.docs.name).join(', ')
    return (
      `Prodoto: \`${rel}\` is not in the approved plan (${names}). This is a surprise: report it with the mcp__prodoto__surprise tool and tell the person. ` +
      `If the file is needed, add it to plan.md, then a person types /prodoto:approve plan ${open[0]?.docs.name}.`
    )
  }
  return lockedText(project, locks)
}

/** What a change of the settings does to who can approve, in words for the person who is asked. */
async function settingsChange($: EngineInterface, path: string, input: Record<string, unknown>): Promise<string> {
  const before = (await readText($, path)) ?? '{"gates": true}'
  let after: string | undefined = before
  if (typeof input['content'] === 'string') after = input['content']
  else {
    for (const edit of Array.isArray(input['edits']) ? input['edits'].map(record) : [input]) {
      const [from, to] = [edit['old_string'], edit['new_string']]
      if (after === undefined || typeof from !== 'string' || typeof to !== 'string' || from === '' || !after.includes(from)) {
        after = undefined
        break
      }
      after = edit['replace_all'] === true ? after.split(from).join(to) : after.replace(from, () => to)
    }
  }
  if (after === undefined) return 'What this does to the list of approvers could not be worked out, so read the new text with care.'
  const [old, next] = [readConfig(before).config, readConfig(after).config]
  const notes: string[] = []
  let isWider = false
  for (const one of next.approvers) {
    const was = old.approvers.find(other => other.name === one.name)
    if (was?.key === one.key) continue
    isWider = true
    notes.push(`${was ? `gives ${one.name} another key` : `adds ${one.name} as an approver`} (key ${await keyPrint(one.key)})`)
  }
  for (const one of old.approvers) if (!next.approvers.some(other => other.name === one.name)) notes.push(`removes ${one.name} as an approver`)
  if (old.gates && !next.gates) notes.push('turns the gates off')
  if (old.project !== next.project && old.project !== '') notes.push(`renames the project from "${old.project}" to "${next.project}", so no approval given so far counts any more`)
  if (notes.length === 0) return 'This does not change who can approve.'
  return `This ${notes.join(', and ')}.${isWider ? ' Whoever holds that key can approve plans and releases.' : ''}`
}

/** Says that the code is locked, why, and the one thing to do next. */
export function lockedText(project: Project, locks: readonly Lock[]): string {
  if (project.problem) return `Prodoto: the code is locked. ${project.problem} A person has to fix it.`
  if (project.borrowed) return `Prodoto: the code is locked. ${project.borrowed}`
  const near = [...locks].reverse().find(one => !one.release && (one.stops.length > 0 || one.last)) ?? locks.findLast(one => !one.release)
  const closed = locks.findLast(one => one.release)
  if (!near && closed) {
    return `Prodoto: the code is locked. "${closed.docs.name}": ${sentence(closed.reason)} To change it again, update its plan.md and a person types /prodoto:approve plan ${closed.docs.name}. For something new, start with /prodoto:next.`
  }
  if (!near) {
    return 'Prodoto: the code is locked, because no feature has an approved plan. Start with /prodoto:next. A small fix needs only a short plan.'
  }
  return `Prodoto: the code is locked. "${near.docs.name}": ${sentence(near.reason)} Run /prodoto:next (or the mcp__prodoto__check tool) to see what is missing. ${NOT_AROUND}`
}

// ---------------------------------------------------------------- the shell

/** A folder or file as typed, with `~`, `$HOME` and `$PWD` filled in. Git Bash on Windows writes `C:/` as `/c/`. */
async function spelledOut($: EngineInterface, cwd: string, word: string): Promise<string> {
  let text = word.replace(/^\$\(git rev-parse --show-toplevel\)/, '$PWD')
  if (/^(?:~(?=\/|$)|\$\{?HOME\b)/.test(text)) {
    const home = (await $.env.get('HOME').catch(() => undefined)) ?? (await $.env.get('USERPROFILE').catch(() => undefined))
    if (home) text = text.replace(/^(?:~|\$HOME\b|\$\{HOME\})/, home.replace(/\\/g, '/'))
  }
  text = text.replace(/^(?:\$PWD\b|\$\{PWD\})/, cwd)
  return /^[A-Za-z]:/.test(cwd) ? text.replace(/^\/([A-Za-z])(?=\/|$)/, '$1:') : text
}

/** The folder a command runs in, or undefined when that cannot be told before it runs. */
async function folderOf($: EngineInterface, cwd: string, dir: string): Promise<string | undefined> {
  if (dir === '') return cwd
  const word = await spelledOut($, cwd, dir)
  if (/[$`*?~]/.test(word)) return undefined
  const full = await realPath($, resolvePath(cwd, word))
  return (await $.fs.exists(full).catch(() => false)) ? full : undefined
}

const CHANGES_ALL = /^(?:rm|mv|touch|tee|truncate|mkdir|rmdir|chmod|chown|unlink|shred|patch)$/
const CHANGES_LAST = /^(?:cp|ln|install|rsync|scp)$/

/** The places one command goes to or writes to. What it only reads is left out. */
function touched(part: Part): string[] {
  const name = (part.argv[0] ?? '').split('/').at(-1) ?? ''
  const plain = part.argv.slice(1).filter(word => !word.startsWith('-'))
  const git = gitArgs(part.argv)
  const out = [...part.writesTo]
  if (git?.dir) out.push(git.dir)
  if (CHANGES_ALL.test(name) || (/^(?:sed|perl)$/.test(name) && part.argv.some(word => /^-\w*i|^--in-place/.test(word)))) out.push(...plain)
  else if (CHANGES_LAST.test(name)) out.push(...plain.slice(-1))
  return out
}

const COPIES = /^(?:cp|mv|ln|install|rsync|scp)$/

/** Where a copy puts its files, and whether it copies whole folders. Undefined for any other command. */
function copyOf(part: Part): { target: string; sources: string[]; isFolder: boolean } | undefined {
  const name = (part.argv[0] ?? '').split('/').at(-1) ?? ''
  if (!COPIES.test(name)) return undefined
  const args = part.argv.slice(1)
  const named = args.filter(word => !word.startsWith('-'))
  const at = args.indexOf('-t')
  const option = args.find(word => word.startsWith('--target-directory='))?.slice('--target-directory='.length) ?? (at >= 0 ? args[at + 1] : undefined)
  const target = option ?? named.at(-1) ?? ''
  // With the target named by an option it is not among the sources. Otherwise it is the last word.
  const sources = option === undefined ? named.slice(0, -1) : named.filter((_, index) => index !== named.indexOf(target))
  const isFolder = name === 'rsync' || args.some(word => /^-\w*[rRa]|^--(?:recursive|archive)$/.test(word)) || sources.some(word => /[/\\][.*]?$|[*?[]/.test(word))
  return { target, sources, isFolder }
}

/** The gated project a command would change: the session's, or one it goes to or writes to. */
async function shellProject($: EngineInterface, cwd: string, command: Command): Promise<Project | undefined> {
  const session = await sessionProject($)
  if (session?.config.gates) return session
  let dir: string | undefined = cwd
  for (const part of command.parts) {
    if (part.argv[0] === 'cd' || part.argv[0] === 'pushd') dir = dir === undefined ? undefined : await folderOf($, dir, part.argv[1] ?? '~')
    if (dir === undefined) return undefined
    const places = [...(dir === cwd ? [] : [dir]), ...(await Promise.all(touched(part).map(async word => resolvePath(dir ?? cwd, await spelledOut($, cwd, word)))))]
    for (const place of places.slice(0, 40)) {
      const project = await findProject($, await realPath($, place))
      if (project?.config.gates) return project
    }
    // Git works on the whole repository, so a gated project in one of its folders has a say too.
    if (gitArgs(part.argv) === undefined && part.argv[0] !== 'gh') continue
    for (const root of await gatedRoots($)) {
      if (within(dir, root) === undefined || root === dir || (await $.fs.exists(`${root}/.git`).catch(() => false))) continue
      const project = await findProject($, root)
      if (project?.config.gates && project.root === root) return project
    }
  }
  return undefined
}

/** Whether everything the command writes may be written: records such as a plan, or files outside the project. */
async function writesOnlyRecords($: EngineInterface, project: Project, cwd: string, command: Command): Promise<boolean> {
  const targets = plainWrites(command, project.config.recordsDir, project.root)
  if (!targets) return false
  for (const one of targets) {
    const real = await realPath($, resolvePath(cwd, one))
    if (one === project.root || (await judgeFile($, cwd, real, {})) !== '') return false
  }
  return true
}

/** Whether these words name the ledger, the learnings or the settings. A file of that name elsewhere is not meant. */
function namesProtected(project: Project, cwd: string, dir: string, words: readonly string[], isOpaque: boolean): boolean {
  return words.some(word => {
    if (!PROTECTED.test(word)) return false
    if (isOpaque || /[$`~*\s=]/.test(word)) return true
    const rel = within(project.root, resolvePath(resolvePath(cwd, dir), word))?.toLowerCase()
    // A settings file in a folder below would count for that folder, so it is protected like the project's own.
    return rel === undefined ? /[$`~]/.test(dir) : rel === CONFIG || rel.endsWith(`/${CONFIG}`) || rel.startsWith(`${project.config.recordsDir.toLowerCase()}/`)
  })
}

/** Puts back or removes files that stopped the work. The person is asked, because a change may be theirs. */
async function judgeCleanUp($: EngineInterface, project: Project, cwd: string, command: Command, locks: readonly Lock[]): Promise<string | undefined> {
  const targets = cleanUpTargets(command)
  if (!targets) return undefined
  const stopped = new Set(locks.flatMap(one => one.ledger.stops.filter(stop => stop.kind === 'files' && stop.clearedAt === '').flatMap(stop => stop.files)))
  const changed = (await changedFiles($, project)) ?? []
  const back: string[] = []
  for (const { path, how } of targets) {
    const full = resolvePath(cwd, path)
    const rel = within(project.root, await realPath($, full))
    if (rel === undefined || rel === '') return undefined
    if (rel.startsWith(`${project.config.recordsDir}/`)) {
      // A draft may go. A whole folder holds the approvals.
      const isFile = (await $.fs.stat(full).catch(() => undefined))?.kind === 'file'
      if (how !== 'rm' || !isFile || (await judgeFile($, cwd, full, {})) !== '') return undefined
      continue
    }
    const under = changed.filter(file => file === rel || file.startsWith(`${rel}/`))
    if (!stopped.has(rel) && (under.length === 0 || !under.every(file => stopped.has(file)))) return undefined
    if (how === 'rm' && !stopped.has(rel) && (await hasTracked($, project.root, rel))) return undefined
    back.push(rel)
  }
  if (back.length === 0) return ''
  const isFine = await ask($, `Claude wants to put back or remove: ${back.join(', ')}. The plan does not name ${back.length === 1 ? 'it' : 'them'}. If you made the change yourself, it would be lost.`)
  return isFine ? '' : `Prodoto: nothing was put back, because a person has to agree to it: the change may be theirs. ${NOT_AROUND}`
}

async function judgeShell($: EngineInterface, cwd: string, typed: string, agent: string, isRead = false): Promise<string> {
  const message = withoutWrittenText(typed, false)
  const bare = withoutWrittenText(typed, true)
  const project = await shellProject($, cwd, parse(bare))
  if (!project) return ''
  if (isRead) {
    const signs = signsOrKeys(parse(message), typed, SIGN_MARKS)
    return signs ? `${SIGNING} So ${signs} is not for Claude. ${NOT_AROUND}` : ''
  }
  const isRecords = await writesOnlyRecords($, project, cwd, parse(bare))
  const text = isRecords ? bare : message
  const command = parse(text)
  const whole = withoutQuotedText(text)

  if (/plugins[/\\]+store\b/i.test(whole) || (/\bclaude\b/.test(whole) && /\bplugins?\b/.test(whole) && /prodoto/i.test(whole) && /\b(?:disable|uninstall|remove|rm)\b/.test(whole))) {
    return `Prodoto: a person manages the plugin and its approvals. ${NOT_AROUND}`
  }
  let dir = ''
  for (const part of command.parts) {
    if (part.argv[0] === 'cd' || part.argv[0] === 'pushd') dir = resolvePath(resolvePath(cwd, dir), await spelledOut($, cwd, part.argv[1] ?? ''))
    const isReader = /^(?:cat|head|tail|jq|grep|rg|wc|ls|diff|test|gh|echo|printf|\[)$/.test(part.argv[0] ?? '') || /^(?:add|commit|diff|log|show|status|blame|stash)$/.test(gitArgs(part.argv)?.sub ?? '')
    // `cp a/ledger.json records/feature/` writes records/feature/ledger.json, so the words are the files as they land.
    const copy = copyOf(part)
    const landing = copy ? copy.sources.map(source => `${copy.target.replace(/[/\\]+$/, '') || copy.target}/${source.replace(/[/\\]+$/, '').split(/[/\\]/).at(-1) ?? ''}`) : []
    const words = [...(isReader ? part.writesTo : [...part.argv, ...part.writesTo]), ...landing]
    // The plugin's store, however the path is spelled or reached with cd.
    for (const word of [dir, ...part.argv, ...part.writesTo, ...landing]) {
      if (/[/\\]plugins[/\\]store[/\\][^/\\]*prodoto/i.test(resolvePath(resolvePath(cwd, dir), await spelledOut($, cwd, word)))) return `Prodoto: a person manages the plugin and its approvals. ${NOT_AROUND}`
    }
    // A program named `ssh-keygen` that Claude wrote could say yes to any signature.
    if ([...touched(part), ...landing].some(word => SIGN_FILE.test(word))) return `${SIGNING} Claude does not write a file that signs or checks one. ${NOT_AROUND}`
    // A whole folder copied in may hold any file, the ledger and the settings among them.
    if (copy?.isFolder && copy.target !== '') {
      const rel = within(project.root, resolvePath(resolvePath(cwd, dir), await spelledOut($, cwd, copy.target)))?.toLowerCase()
      const records = project.config.recordsDir.toLowerCase()
      if (rel !== undefined && (rel === '' || `${records}/`.startsWith(`${rel}/`) || rel.startsWith(`${records}/`))) {
        return `Prodoto: a folder copied into \`${copy.target}\` may hold ${LEDGER}, ${LEARNINGS} or ${CONFIG}, which are not changed from the shell. Copy the files by name. ${NOT_AROUND}`
      }
    }
    const isPattern = /^(?:rm|mv|unlink|shred)$/.test(part.argv[0] ?? '') && part.argv.some(word => part.loose.includes(word) && /(?:^|\/)\.[^/]*[*?[{][^/]*$/.test(word))
    if (isPattern) return `Prodoto: a pattern such as \`.*\` may take ${CONFIG} with it. Name the files.`
    if (namesProtected(project, cwd, dir, words, command.isOpaque || runsText(part.argv))) {
      return `Prodoto: ${LEDGER}, ${LEARNINGS} and ${CONFIG} are not changed from the shell. ${NOT_AROUND}`
    }
  }

  const signs = signsOrKeys(command, typed, SIGN_MARKS)
  if (signs) return `${SIGNING} So ${signs} is not for Claude. ${NOT_AROUND}`

  const mine = personOnly(command, text, project.config.deployCommands, project.root)
  if (mine) return `Prodoto: ${mine} is for a person. Give them the exact command to run in their own terminal, and say what it does.`

  const locks = await readLocks($, project)
  if (REVIEWERS.test(agent)) {
    const known = [project.config.testCommand, ...locks.flatMap(one => (one.last ? checkCommands(project, one) : []))]
    const refusal = lockedRefusal(command, known, project.config.recordsDir, text, project.root)
    const isGitWrite = command.parts.some(part => /^(?:add|commit|push|pull|merge|switch|checkout|worktree|branch|stash)$/.test(gitArgs(part.argv)?.sub ?? '') || part.argv[0] === 'gh')
    if (refusal || isGitWrite) return `Prodoto: a reviewer only reads, and runs the checks the plan names, exactly as written there. ${refusal || 'It does not change git or the code host'}.`
  }

  for (const one of merges(command, text)) {
    const reason = await judgeMerge($, project, cwd, one)
    if (reason) return reason
  }
  if (isRecords || locks.some(one => one.approval)) return ''

  // Locked. Files that should not have changed may still be put back.
  const cleanUp = await judgeCleanUp($, project, cwd, command, locks)
  if (cleanUp !== undefined) return cleanUp
  const known = [project.config.testCommand, ...locks.flatMap(one => (one.last?.fingerprint === one.docs.fingerprint ? checkCommands(project, one) : []))]
  for (const part of command.parts) {
    // `git checkout name` may name a file. With a branch of that name, git switches to it.
    const git = gitArgs(part.argv)
    const named = git?.isPlain && git.sub === 'checkout' ? git.args.filter(arg => arg !== '-q' && arg !== '--quiet') : []
    if (named.length === 1 && !named[0]?.startsWith('-') && (await resolveRef($, cwd, `refs/heads/${named[0]}`)) !== '') known.push(part.raw)
  }
  const refusal = lockedRefusal(command, known, project.config.recordsDir, text, project.root)
  return refusal === '' ? '' : `${lockedText(project, locks)} This command was refused because ${refusal}.`
}

// ---------------------------------------------------------------- merges

const ASK_RELEASE =
  'A person approves the finished code first, with /prodoto:approve release. If a release was approved and the code changed since, /prodoto:approve plan opens it again.'

const UNSURE = /^-$|[$`*{]/

/** The branches the working copy may be on when this part of the command runs. */
async function branchesAt($: EngineInterface, dir: string, on: readonly OnBranch[], now: string): Promise<string[]> {
  const names: string[] = []
  for (const one of [...on].reverse()) {
    const name = one.name === '' ? now : one.name
    names.push(name)
    if (one.isRequired && (one.isBranch || (await resolveRef($, dir, `refs/heads/${name}`)) !== '')) break
  }
  return names
}

async function judgeMerge($: EngineInterface, project: Project, cwd: string, merge: Merge): Promise<string> {
  if (merge.kind === 'unreadable' && merge.byPerson) return `Prodoto: ${merge.what} cannot be checked against the approved release, so a person merges there. Give them the exact command.`
  if (merge.kind === 'unreadable') return `Prodoto: ${merge.what} cannot be checked against the approved release. Use a plain \`gh pr merge\` or \`git push\`.`
  const alone = (what: string) =>
    `Prodoto: run ${what} on its own. After \`git ${merge.after.at(-1)}\` on the same line, it cannot be told beforehand which code would go to the default branch.`
  const dir = await folderOf($, cwd, merge.dir)
  const noFolder = 'Prodoto: it cannot be told which folder this runs in. Write the folder out, or run the command from the project folder.'
  // The releases an approver signed: in the ledgers here, and in those the commit itself brings.
  const approved = (where: Project, commit: string) => approvedCode($, where, commit)

  if (merge.kind === 'pr') {
    if (merge.argv.includes('--auto')) return 'Prodoto: `--auto` merges later, whatever is on the branch by then. Wait for the checks, then merge with a plain `gh pr merge`.'
    const at = merge.argv.findIndex(word => word === '-R' || word === '--repo')
    const other = at >= 0 ? merge.argv[at + 1] : merge.argv.find(word => word.startsWith('--repo='))?.slice(7)
    if (other && !(await isThisRepo($, project, other))) return ''
    if (dir === undefined) return noFolder
    if ((await findProject($, dir))?.config.gates !== true && within(dir, project.root) === undefined) return ''
    if (merge.after.some(sub => sub !== 'fetch')) return alone('`gh pr merge`')
    if (merge.argv.some(word => /[$`*{]/.test(word))) return 'Prodoto: write the pull request number out, so it can be checked against the approved release.'
    const pr = await pullRequest($, dir, merge.argv)
    if (!pr) return 'Prodoto: the pull request could not be read with `gh pr view`, so it cannot be compared with the approved release. Check that `gh` is installed, signed in and on the PATH Claude Code started with.'
    if (!(await fetchCommit($, dir, pr.head))) return `Prodoto: commit ${pr.head.slice(0, 9)} of the pull request is not in this copy. Run \`git fetch\` and try again.`
    if (await isApprovedCode($, project, dir, mainRefs(await defaultBranch($, project), true), pr.head, await approved(project, pr.head))) return ''
    return `Prodoto: the code in pull request ${pr.number} is not the code a person approved for release. ${ASK_RELEASE}`
  }

  const there = dir === undefined ? project : merge.dir ? ((await findProject($, dir)) ?? (within(dir, project.root) === undefined ? undefined : project)) : project
  if (!there?.config.gates) return ''
  const main = await defaultBranch($, there)
  const branch = dir === undefined ? '$' : await currentBranch($, dir)
  const names = await branchesAt($, dir ?? cwd, merge.on, branch)
  const isMaybeMain = names.some(name => name === main || UNSURE.test(name))

  if (merge.kind === 'merge') {
    if (!isMaybeMain) return ''
    if (dir === undefined) return noFolder
    if (/[$`*]/.test(merge.ref)) return 'Prodoto: write the branch name out, so it can be checked against the approved release.'
    const commit = await resolveRef($, dir, merge.ref)
    if (await isApprovedCode($, there, dir, mainRefs(main, false), commit, await approved(there, commit))) {
      // A commit or a fetch before it may give the branch other code than was just looked at.
      const isMoving = merge.after.some(sub => /^(?:commit|cherry-pick|revert|am)$/.test(sub)) || (merge.after.some(sub => /^(?:fetch|pull)$/.test(sub)) && (await resolveRef($, dir, `refs/heads/${merge.ref}`)) === '')
      const isMain = /^(?:HEAD|@)(?:[~^]\d*)*$/.test(merge.ref) || merge.ref.replace(/^[^/]+\//, '') === main
      return isMoving && !isMain ? alone('the merge') : ''
    }
    return `Prodoto: \`${merge.ref}\` is not the code a person approved for release, so it cannot be brought into ${main}. ${ASK_RELEASE}`
  }

  const specs = merge.specs.length > 0 ? merge.specs : ['']
  if (merge.specs.length === 0 && merge.after.some(sub => sub === 'config' || sub === '-c')) {
    return 'Prodoto: a git setting on this line decides where the push goes. Write out the remote and the branch, as in `git push origin my-branch`.'
  }
  for (const spec of specs) {
    const [from = '', to] = spec.replace(/^\+/, '').split(':')
    const isHere = from === 'HEAD' || from === '@' || spec === ''
    let targets = to !== undefined ? [to] : isHere ? names : [from]
    if (spec === '' && dir !== undefined && (await pushIsSteered($, dir))) {
      return 'Prodoto: a git setting decides which branches this push sends. Write out the remote and the branch, as in `git push origin my-branch`.'
    }
    if (spec === '' && merge.on.length === 1 && dir !== undefined) targets = [(await pushTarget($, dir)) || branch]
    // Gerrit merges `refs/for/main%submit` into main at once.
    targets = targets.map(one => one.replace(/^refs\/heads\//, '').replace(/^refs\/for\/([^%]+)%(?:[^%]*,)?submit(?:[,=].*)?$/, '$1'))
    const isTagged = targets.some(one => one.startsWith('refs/tags/')) || (to === undefined && !isHere && from !== branch && dir !== undefined && (await isTag($, dir, from)))
    if (isTagged) {
      return 'Prodoto: pushing a release tag is for a person. Give them the exact command.'
    }
    if (!targets.some(one => one === main || UNSURE.test(one)) && !UNSURE.test(merge.remote)) continue
    if (dir === undefined) return noFolder
    if (UNSURE.test(spec) || UNSURE.test(merge.remote)) return 'Prodoto: write the branch name out, so the push can be checked against the approved release.'
    if (to !== undefined && from === '') return `Prodoto: deleting ${main} is for a person.`
    if (merge.isForced || spec.startsWith('+')) return `Prodoto: a forced push to ${main} can throw away commits of others. It is for a person.`
    if (merge.after.some(sub => sub !== 'fetch' && sub !== 'push')) return alone('`git push`')
    const commit = await resolveRef($, dir, isHere ? 'HEAD' : from)
    if (await isApprovedCode($, there, dir, mainRefs(main, true), commit, await approved(there, commit))) continue
    return `Prodoto: this push would bring code to ${main} that a person has not approved for release. ${ASK_RELEASE}`
  }
  return ''
}

async function isThisRepo($: EngineInterface, project: Project, name: string): Promise<boolean> {
  const urls = (await remoteUrls($, project.root)).toLowerCase()
  const wanted = name.toLowerCase().replace(/^https?:\/\/[^/]+\//, '').replace(/\.git$/, '').split('/').slice(-2).join('/')
  return urls.includes(wanted)
}

async function judgeRemote($: EngineInterface, tool: string, repo: string | undefined): Promise<string> {
  if (!REMOTE_WRITES.test(tool)) return ''
  const project = await sessionProject($)
  if (!project?.config.gates || (repo !== undefined && !(await isThisRepo($, project, repo)))) return ''
  return /merge/i.test(tool)
    ? 'Prodoto: merge with `gh pr merge` in the shell, so the code can be compared with the release a person approved.'
    : 'Prodoto: change files in the working copy, not through the code host. A release or a tag is for a person.'
}
