// Signed approvals. A person signs an approval or a waiver with an SSH key, and
// every read checks that signature against the approver's public key in the
// settings. `ssh-keygen` signs and checks, as it does for git: the engine a hook
// runs in can hash a text but cannot check a signature. A private key is never
// read here. Only its path is handed to `ssh-keygen`.

import type { EngineInterface } from 'claude-code'

import { CONFIG, publicKey, readText, type Approval, type Approver, type Project, type Waiver } from './project'
import { sha256 } from './text'

/** The label a signature is made under, so that a signature on a git commit or a file is no approval. */
export const NAMESPACE = 'prodoto-approval'

/** How the line a person signs starts. The number goes up when what is signed changes. */
export const LINE = 'prodoto-v1'

/** Part of the name of every file made here to sign or check with. The gate keeps Claude away from them. */
export const SCRATCH = 'prodoto-sign-'

type Entry = Approval | Waiver

/** Which of the two an entry is taken as. The list it stands in decides, never the entry itself. */
export type Kind = 'approval' | 'waiver'

const isText = (value: unknown): value is string => typeof value === 'string'
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText)
const quiet = <T>(work: Promise<T>): Promise<T | undefined> => work.catch(() => undefined)

// ---------------------------------------------------------------- what is signed

/**
 * Everything an entry says, with the project and the feature it is for, in one fixed form. undefined when a part
 * is missing. Every field the plugin acts on is in it, so none can be added to a signed entry afterwards: an
 * approval that is given an end date and put among the waivers is read as a waiver, which nobody signed.
 */
function recordOf(project: string, feature: string, entry: Entry, kind: Kind): { gate: string; text: string } | undefined {
  const said: Partial<Approval & Waiver> = entry
  if (kind === 'approval') {
    const { gate, fingerprint, by, at, size, ready, files, baseline, head, waivers } = said
    if (!isText(gate) || !/^(?:plan|release)$/.test(gate) || ![fingerprint, by, at, size, ready, head].every(isText) || ![files, baseline, waivers].every(isTexts)) return undefined
    return { gate, text: JSON.stringify([1, project, feature, gate, fingerprint, by, at, size, ready, files, baseline, head, waivers]) }
  }
  const { id, item, reason, by, at, expires } = said
  if (![id, item, reason, by, at, expires].every(isText)) return undefined
  return { gate: 'waiver', text: JSON.stringify([1, project, feature, 'waiver', id, item, reason, by, at, expires]) }
}

/**
 * The one line a person signs: a hash of the entry's record. Change the project, the feature, the plan or code
 * fingerprint, the approver, the time or anything else the entry says, and the line is another one. '' when the
 * entry is not whole.
 */
export async function messageOf(project: Project, feature: string, entry: Entry, kind: Kind): Promise<string> {
  const record = recordOf(project.config.project, feature, entry, kind)
  return record ? `${LINE} ${record.gate} ${await sha256(record.text)}` : ''
}

/** The key's fingerprint as `ssh-keygen -l` shows it, or '' when the key cannot be read. */
export async function keyPrint(key: string): Promise<string> {
  try {
    const bytes = Uint8Array.from(atob(key.split(' ')[1] ?? ''), letter => letter.charCodeAt(0))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return `SHA256:${btoa(String.fromCharCode(...digest)).replace(/=+$/, '')}`
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------- checking

const ARMOR = /-----BEGIN SSH SIGNATURE-----[A-Za-z0-9+/=\s]+?-----END SSH SIGNATURE-----/

/** The signature in a text, as `ssh-keygen` writes it, or ''. A file that PowerShell wrote in 16-bit letters is read too. */
export function signatureIn(text: string): string {
  const found = ARMOR.exec(text.replace(/[\u0000\uFEFF\uFFFD]/g, ''))?.[0] ?? ''
  return found.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n')
}

/** A new name for a temporary file: in the session's own scratch folder, or else the computer's. Nobody can guess it beforehand. */
async function scratch($: EngineInterface): Promise<string> {
  const own = (await quiet($.session.info()))?.scratchpadDir
  const dir = own || (await quiet($.env.get('TMPDIR'))) || (await quiet($.env.get('TEMP'))) || (await quiet($.env.get('TMP'))) || '/tmp'
  return `${dir.replace(/[/\\]+$/, '')}/${SCRATCH}${crypto.randomUUID()}`
}

async function remove($: EngineInterface, ...paths: string[]): Promise<void> {
  for (const path of paths) await quiet($.fs.remove(path))
}

/**
 * The programs that may check a signature. The computer's own `ssh-keygen` comes first, where a program dropped
 * on the PATH cannot stand in for it. The one on the PATH is asked only when that one is missing or too old.
 */
async function checkers($: EngineInterface): Promise<string[]> {
  const windows = (await quiet($.env.get('SystemRoot'))) || 'C:\\Windows'
  for (const path of ['/usr/bin/ssh-keygen', `${windows}\\System32\\OpenSSH\\ssh-keygen.exe`]) {
    if (await quiet($.fs.exists(path))) return [path, 'ssh-keygen']
  }
  return ['ssh-keygen']
}

export type Checked = 'valid' | 'invalid' | 'unchecked'

// What each check found, for as long as this session runs. It is never kept in the store: a store that says
// "checked" would be a way to grant an approval.
const seen = new Map<string, boolean>()

function remember(id: string, isValid: boolean): Checked {
  if (seen.size > 5000) seen.clear()
  seen.set(id, isValid)
  return isValid ? 'valid' : 'invalid'
}

// What `ssh-keygen` prints for a true signature: the label it was made under, and the fingerprint of the key that made it.
const GOOD = new RegExp(`^Good "${NAMESPACE}" signature with \\S+ key (SHA256:[A-Za-z0-9+/]+)$`)
// It could not read the file it was handed, so it has said nothing about the signature.
const NOT_READ = /(?:couldn't|could not|cannot) (?:read|open|load)|no such file|permission denied/i
// What OpenSSH 10 prints for a signature that is wrong, of another text, under another label or not a signature at all.
const NOT_GOOD = /could not verify|verification failed|incorrect signature|does not match|invalid format|couldn't parse/i
// OpenSSH before 8.1 does not know `-Y`.
const TOO_OLD = /unknown option|illegal option|invalid option|unsupported operation|usage:/i

/**
 * Whether `sig` is the signature of `message` by `key`. 'unchecked' when `ssh-keygen` could not say: then it does
 * not count.
 *
 * `ssh-keygen -Y check-novalidate` says whether the signature is a true one of the text, and which key made it.
 * The plugin compares that key with the approver's itself. So no file on the disk says whose key counts: the
 * text goes in through a pipe, and the one file is the signature, which is what is being judged anyway.
 */
export async function checkSignature($: EngineInterface, key: string, message: string, sig: string): Promise<Checked> {
  const signature = signatureIn(sig)
  if (signature === '' || message === '' || publicKey(key) !== key) return 'invalid'
  const id = `${key}\n${message}\n${signature}`
  const known = seen.get(id)
  if (known !== undefined) return known ? 'valid' : 'invalid'
  const print = await keyPrint(key)
  if (print === '') return 'invalid'
  const name = await scratch($)
  try {
    await $.fs.write(`${name}.sig`, `${signature}\n`)
    for (const program of await checkers($)) {
      const ran = await $.process.run([program, '-Y', 'check-novalidate', '-n', NAMESPACE, '-s', `${name}.sig`], { stdin: message, timeoutMs: 20_000 })
      if (ran.exitCode === 0) {
        const made = GOOD.exec(ran.stdout.trim())
        return made ? remember(id, made[1] === print) : 'unchecked'
      }
      const said = `${ran.stdout}\n${ran.stderr}`
      if (NOT_READ.test(said)) return 'unchecked'
      // Its "no" comes first. A signature can put words of its own into what is printed, and those must not send the check on to another program.
      if (NOT_GOOD.test(said)) return remember(id, false)
      if (TOO_OLD.test(said)) continue
      return 'unchecked'
    }
    return 'unchecked'
  } catch {
    return 'unchecked'
  } finally {
    await remove($, `${name}.sig`)
  }
}

export type Standing = 'valid' | 'unsigned' | 'unlisted' | 'invalid' | 'unchecked'

/** Whether an approval or a waiver counts: its signature checks against the key of the approver it names. */
export async function standing($: EngineInterface, project: Project, feature: string, entry: Entry, kind: Kind): Promise<Standing> {
  if (!isText(entry.sig) || entry.sig.trim() === '') return 'unsigned'
  const message = await messageOf(project, feature, entry, kind)
  if (message === '' || project.config.project === '') return 'invalid'
  const approver = project.config.approvers.find(one => one.name === entry.by)
  if (!approver) return 'unlisted'
  // A shell may have added a line end to the text it handed over, when the person signed by hand.
  for (const text of [message, `${message}\n`, `${message}\r\n`]) {
    const said = await checkSignature($, approver.key, text, entry.sig)
    if (said !== 'invalid') return said
  }
  return 'invalid'
}

/** The entries whose signature checks, each read as the kind its list holds. */
export async function signedOnes<T extends Entry>($: EngineInterface, project: Project, feature: string, entries: readonly T[], kind: Kind): Promise<T[]> {
  const out: T[] = []
  for (const entry of entries) if ((await standing($, project, feature, entry, kind)) === 'valid') out.push(entry)
  return out
}

const TROUBLE: Record<Exclude<Standing, 'valid'>, (by: string) => string> = {
  unsigned: () => 'its approval is not signed, so it does not count. Approvals from before Prodoto 0.2.0 have to be given again',
  unlisted: by => `its approval names ${by || 'someone'}, who is not an approver with a key in ${CONFIG}`,
  invalid: () => 'the signature on its approval does not fit what the ledger says, so it does not count',
  unchecked: () => 'the signature on its approval could not be checked. That needs `ssh-keygen` from OpenSSH 8.1 or later',
}

/** The newest of these approvals whose signature checks. When none does, why the newest does not count. */
export async function lastSigned(
  $: EngineInterface,
  project: Project,
  feature: string,
  approvals: readonly Approval[],
): Promise<{ approval: Approval | undefined; trouble: string }> {
  let trouble = ''
  // The newest by the time that was signed, whatever the order in the file.
  const time = (approval: Approval) => (isText(approval.at) ? approval.at : '')
  const newestLast = approvals.map((approval, place) => ({ approval, place })).sort((a, b) => (time(a.approval) < time(b.approval) ? -1 : time(a.approval) > time(b.approval) ? 1 : a.place - b.place))
  for (const { approval } of newestLast.reverse()) {
    const said = await standing($, project, feature, approval, 'approval')
    if (said === 'valid') return { approval, trouble: '' }
    if (trouble === '') trouble = TROUBLE[said](isText(approval.by) ? approval.by : '')
  }
  return { approval: undefined, trouble }
}

// ---------------------------------------------------------------- signing

/** Why nobody can sign in this project yet, or ''. */
export function cannotSign(project: Project): string {
  const { approvers, unkeyed, project: name } = project.config
  if (approvers.length === 0) {
    const who = unkeyed.length > 0 ? `No approver in ${CONFIG} has a key yet (${unkeyed.join(', ')})` : `${CONFIG} lists no approver`
    return `${who}. Since Prodoto 0.2.0 a person signs each approval with an SSH key. Run /prodoto:setup to list yours.`
  }
  if (name === '') return `${CONFIG} has no "project" name. Every signed approval carries it, so it counts in this project only. Run /prodoto:setup to add one.`
  return ''
}

async function home($: EngineInterface): Promise<string> {
  return ((await quiet($.env.get('HOME'))) || (await quiet($.env.get('USERPROFILE'))) || '').replace(/\\/g, '/').replace(/\/+$/, '')
}

async function gitSetting($: EngineInterface, root: string, name: string): Promise<string> {
  const ran = await quiet($.process.run(['git', 'config', '--get', name], { cwd: root, timeoutMs: 20_000 }))
  return ran?.exitCode === 0 ? ran.stdout.trim() : ''
}

type Holder = {
  approver: Approver
  /** A file on this computer that holds the approver's public key, or ''. */
  pub: string
  /** The private key beside it, or ''. Its path goes to `ssh-keygen`, and it is never read here. */
  file: string
}

/** The approvers, those whose key is on this computer first. Only `.pub` files are read. */
async function holders($: EngineInterface, project: Project, signingKey: string): Promise<Holder[]> {
  const base = await home($)
  const pubs = new Map<string, string>()
  const note = async (path: string) => {
    const key = publicKey(((await readText($, path)) ?? '').split(/\r?\n/)[0] ?? '')
    if (key !== undefined && !pubs.has(key)) pubs.set(key, path)
  }
  // The key git itself signs with comes first, when it is a file.
  const literal = publicKey(signingKey)
  if (signingKey !== '' && literal === undefined) {
    const path = signingKey.replace(/^~(?=[/\\])/, base)
    await note(/\.pub$/.test(path) ? path : `${path}.pub`)
  }
  if (base !== '') {
    const names = ((await quiet($.fs.list(`${base}/.ssh`))) ?? []).filter(one => one.kind !== 'dir' && /\.pub$/.test(one.name)).map(one => one.name)
    for (const name of names.sort().slice(0, 40)) await note(`${base}/.ssh/${name}`)
  }
  const out: Holder[] = []
  for (const approver of project.config.approvers) {
    const pub = pubs.get(approver.key) ?? ''
    const file = pub.replace(/\.pub$/, '')
    out.push({ approver, pub, file: pub !== '' && file !== pub && (await quiet($.fs.exists(file))) ? file : '' })
  }
  const rank = (one: Holder) => (one.approver.key === literal ? 0 : one.pub !== '' ? 1 : 2)
  return out.sort((a, b) => rank(a) - rank(b))
}

const OWN = /(?:^|[/\\])ssh-keygen(?:\.exe)?$/i

// A second guard, should an `ssh-keygen` open the key's file all the same: it then asks through a window, never in the terminal.
const NO_TERMINAL = { SSH_ASKPASS_REQUIRE: 'force' }

/**
 * Signs with a key that an SSH agent holds. The agent may ask the person itself, with a window, a touch or a
 * fingerprint. `-U` keeps `ssh-keygen` to the agent: it never opens the key's file, so it never asks for a
 * passphrase in the terminal Claude Code draws in. '' when the agent does not have the key.
 */
async function signWithAgent($: EngineInterface, program: string, holder: Holder, message: string): Promise<string> {
  const name = await scratch($)
  const key = holder.pub || `${name}.pub`
  try {
    if (holder.pub === '') await $.fs.write(`${name}.pub`, `${holder.approver.key}\n`)
    if (OWN.test(program)) {
      const ran = await $.process.run([program, '-Y', 'sign', '-n', NAMESPACE, '-f', key, '-U'], { stdin: message, env: NO_TERMINAL, timeoutMs: 120_000 })
      return ran.exitCode === 0 ? signatureIn(ran.stdout) : ''
    }
    // Another signing program, such as a password manager's, is called as git calls it: with the text in a file.
    await $.fs.write(`${name}.txt`, message)
    const ran = await $.process.run([program, '-Y', 'sign', '-n', NAMESPACE, '-f', key, '-U', `${name}.txt`], { env: NO_TERMINAL, timeoutMs: 120_000 })
    return ran.exitCode === 0 ? signatureIn((await readText($, `${name}.txt.sig`)) ?? '') : ''
  } catch {
    return ''
  } finally {
    await remove($, `${name}.pub`, `${name}.txt`, `${name}.txt.sig`)
  }
}

/** Signs with the key's file, the terminal handed to `ssh-keygen` so it can ask for the passphrase. '' where no terminal can be handed over. */
async function signInTerminal($: EngineInterface, program: string, holder: Holder, message: string, what: string): Promise<string> {
  const name = await scratch($)
  try {
    // The text goes in as an argument and through a pipe, never through a file that could be changed on the way.
    const script = 'printf "%s\\n" "$6" >&2; printf %s "$1" | "$2" -Y sign -n "$3" -f "$4" > "$5"'
    const notice = `Prodoto: the key of ${holder.approver.name} signs ${what}. ssh-keygen asks for its passphrase if it has one.`
    await $.process.run(['sh', '-c', script, 'prodoto', message, program, NAMESPACE, holder.file, `${name}.sig`, notice], { terminal: true })
    return signatureIn((await readText($, `${name}.sig`)) ?? '')
  } catch {
    return ''
  } finally {
    await remove($, `${name}.sig`)
  }
}

export type ByHand = {
  by: string
  message: string
  /** Where the person's command leaves the signature. */
  sigPath: string
  /** What to tell the person. */
  text: string
}

export type Signing = { by: string; sig: string } | { byHand: ByHand } | { problem: string }

/**
 * Has one of the approvers sign. `messageFor` gives the line for an approver's name, since the name is part of
 * what is signed. When no key signs from here, the answer is the command for the person to run themselves.
 * `what` says what is signed, and `again` is what the person types afterwards.
 */
export async function sign($: EngineInterface, project: Project, messageFor: (by: string) => Promise<string>, what: string, again: string): Promise<Signing> {
  const refusal = cannotSign(project)
  if (refusal) return { problem: refusal }
  const { root } = project
  const isSsh = (await gitSetting($, root, 'gpg.format')).toLowerCase() === 'ssh'
  const program = (isSsh && (await gitSetting($, root, 'gpg.ssh.program'))) || 'ssh-keygen'
  const list = await holders($, project, isSsh ? await gitSetting($, root, 'user.signingkey') : '')
  const isWindows = (await quiet($.session.info()))?.platform === 'windows'
  const good = async (holder: Holder, message: string, sig: string) => sig !== '' && (await checkSignature($, holder.approver.key, message, sig)) === 'valid'

  for (const holder of list) {
    const message = await messageFor(holder.approver.name)
    const sig = await signWithAgent($, program, holder, message)
    if (await good(holder, message, sig)) return { by: holder.approver.name, sig }
  }
  if (!isWindows && OWN.test(program)) {
    for (const holder of list.filter(one => one.file !== '')) {
      const message = await messageFor(holder.approver.name)
      const sig = await signInTerminal($, program, holder, message, what)
      if (await good(holder, message, sig)) return { by: holder.approver.name, sig }
    }
  }

  const holder = list.find(one => one.file !== '') ?? list.find(one => one.pub !== '') ?? (list.length === 1 ? list[0] : undefined)
  if (!holder) {
    const names = project.config.approvers.map(one => one.name).join(', ')
    return {
      problem:
        `No approver's key was found on this computer: not in the SSH agent, and not in the .ssh folder. The approvers are: ${names}. ` +
        'If you are one of them, add your key to the agent with `ssh-add`, or run `git config gpg.format ssh` and `git config user.signingkey` with the file of your key. Then type the command again.',
    }
  }
  const message = await messageFor(holder.approver.name)
  const sigPath = `${await scratch($)}.sig`
  // The folder has to be there for the person's command. The empty file is no signature.
  await quiet($.fs.write(sigPath, ''))
  const key = holder.file || holder.pub || 'PATH_TO_YOUR_KEY'
  const quote = (text: string) => (isWindows ? `'${text.replace(/'/g, "''")}'` : `'${text.replace(/'/g, "'\\''")}'`)
  const command = isWindows
    ? `${quote(message)} | ssh-keygen -Y sign -n ${NAMESPACE} -f ${quote(key)} | Out-File -Encoding ascii ${quote(sigPath)}`
    : `printf '%s' ${quote(message)} | ssh-keygen -Y sign -n ${NAMESPACE} -f ${quote(key)} > ${quote(sigPath)}`
  const text = [
    `Not signed yet. The key of ${holder.approver.name} could not sign from inside Claude Code, so it needs you.`,
    '',
    `1. Run this in your own terminal${isWindows ? ', in PowerShell' : ''}. It signs ${what} as ${holder.approver.name}:`,
    '',
    `   ${command}`,
    '',
    `2. Then type ${again} once more, in this same session. After a restart the command is a new one.`,
    '',
    `${key === 'PATH_TO_YOUR_KEY' ? 'Put the file of your private key in place of PATH_TO_YOUR_KEY. ' : ''}Claude cannot run this command for you: the gate refuses it.`,
  ].join('\n')
  return { byHand: { by: holder.approver.name, message, sigPath, text } }
}
