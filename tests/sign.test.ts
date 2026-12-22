// Signed approvals. A person signs each approval and waiver with an SSH key, and every read checks the
// signature against the approver's key in the settings. The stand-in for `ssh-keygen` in support.ts signs and
// checks here, so these tests need no real key.

import { describe, expect, test, type Engine } from 'claude-code/testing'

import type { Ledger } from '../hooks/project'
import { CSV_PLAN, fakeProject, GATED, gated, HOME, ledgerOf, MALLORY_KEY, NOW, PAT_KEY, planApproval, ROOT, rootInStore, SAM_KEY, signature, signedEntry, type Fake } from './support'

const PLAN = 'docs/aisdlc/csv-export/plan.md'
const LEDGER = 'docs/aisdlc/csv-export/ledger.json'
const BASE = { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }
const edit = (path: string) => ({ tool: 'Edit', input: { file_path: `${ROOT}/${path}`, old_string: 'a', new_string: 'b' } })
const write = (path: string, content: string) => ({ tool: 'Write', input: { file_path: path.startsWith('/') ? path : `${ROOT}/${path}`, content } })
const shell = (command: string) => ({ tool: 'Bash', input: { command } })
const typed = (command: string, args: string) => ({ command: `prodoto:${command}`, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const
const approve = (args = 'plan csv-export') => typed('approve', args)
const ledgerIn = (fake: Fake, path = LEDGER) => JSON.parse(fake.files.get(`${ROOT}/${path}`) ?? ledgerOf({})) as Ledger
/** Files made to sign or check with. None may be left behind. */
const scratch = (fake: Fake) => [...fake.files.keys()].filter(one => one.includes('prodoto-sign-'))
const SAM = { name: 'Sam Roe', key: SAM_KEY }
const PAT = { name: 'Pat Lee', key: PAT_KEY }

describe('approving a plan', () => {
  test("has the approver's key sign, and the ledger holds the signature", async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve' })
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee, and signed.')
    expect(fake.asked[0]).toContain('Your key signs the approval.')
    const [approval] = ledgerIn(fake).approvals
    expect(approval?.by).toBe('Pat Lee')
    expect(approval?.sig).toContain('-----BEGIN SSH SIGNATURE-----')
    expect(fake.ssh.ran.map(argv => argv[2])).toEqual(['sign', 'check-novalidate'])
    // `ssh-keygen` is handed the public half. The plugin reads no private key.
    expect(fake.read).not.toContain(`${HOME}/.ssh/id_ed25519`)
    expect(scratch(fake)).toEqual([])
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
  })

  test('takes the name from the list of approvers, whatever name git is set up with', async ($, on) => {
    fakeProject(on, { files: BASE, answer: () => 'Approve', git: { 'git config user.name': 'Somebody Else\n' } })
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee')
  })

  // Before 0.2.0 an approval was signed with the name git gave, which anyone can set.
  test("a git name set to an approver's name signs nothing without the approver's key", async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve', git: { 'git config user.name': 'Pat Lee\n', 'git config user.email': 'pat@example.com\n' } })
    fake.ssh.keys = [MALLORY_KEY]
    fake.files.set(`${HOME}/.ssh/id_ed25519.pub`, `${MALLORY_KEY} not-pat\n`)
    const said = (await $.command.run(approve())).text ?? ''
    expect(said).toContain('Not signed yet')
    expect(said).toContain('PATH_TO_YOUR_KEY')
    expect(ledgerIn(fake).approvals).toEqual([])
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('deny')
  })

  test('of several approvers, the one whose key is on this computer signs', async ($, on) => {
    const fake = fakeProject(on, { files: { ...BASE, '.prodoto.json': gated({ approvers: [SAM, PAT] }) }, answer: () => 'Approve' })
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee')
    expect(ledgerIn(fake).approvals[0]?.by).toBe('Pat Lee')
  })

  test('says so when no approver has a key on this computer', async ($, on) => {
    const fake = fakeProject(on, { files: { ...BASE, '.prodoto.json': gated({ approvers: [SAM, PAT] }) }, answer: () => 'Approve' })
    fake.ssh.keys = []
    fake.files.delete(`${HOME}/.ssh/id_ed25519.pub`)
    const said = (await $.command.run(approve())).text ?? ''
    expect(said).toContain("No approver's key was found on this computer")
    expect(said).toContain('Sam Roe, Pat Lee')
    expect(ledgerIn(fake).approvals).toEqual([])
  })

  test('needs a project name and an approver with a key in the settings', async ($, on) => {
    const cases: [string, string][] = [
      [gated({ approvers: [] }), '.prodoto.json lists no approver'],
      // The list as 0.1 had it: names only.
      [gated({ approvers: ['Pat Lee'] }), 'No approver in .prodoto.json has a key yet (Pat Lee)'],
      [gated({ approvers: [{ name: 'Pat Lee', key: 'not a key' }] }), 'No approver in .prodoto.json has a key yet (Pat Lee)'],
      [gated({ project: '' }), '.prodoto.json has no "project" name'],
    ]
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve' })
    for (const [settings, why] of cases) {
      fake.files.set(`${ROOT}/.prodoto.json`, settings)
      const said = (await $.command.run(approve())).text ?? ''
      expect(said, why).toContain('Not approved.')
      expect(said, why).toContain(why)
      expect(said, why).toContain('/prodoto:setup')
    }
    expect(fake.asked).toHaveLength(0)
  })
})

describe('an approval that nobody signed', () => {
  test('with the signature of another key does not count', async ($, on) => {
    const forged = await signedEntry('csv-export', await planApproval(), MALLORY_KEY)
    fakeProject(on, { files: { ...BASE, [LEDGER]: ledgerOf({ approvals: [forged] }) } })
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('the signature on its approval does not fit what the ledger says')
  })

  test('by someone who is not on the list of approvers does not count', async ($, on) => {
    const own = await signedEntry('csv-export', await planApproval({ by: 'Mallory' }), MALLORY_KEY)
    fakeProject(on, { files: { ...BASE, [LEDGER]: ledgerOf({ approvals: [own] }) } })
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('names Mallory, who is not an approver with a key')
  })

  test('does not count once anything it says is changed', async ($, on) => {
    const good = await signedEntry('csv-export', await planApproval())
    const fake = fakeProject(on, { files: BASE })
    const changes: Partial<typeof good>[] = [
      { files: [...good.files, 'src/billing.ts'] },
      { baseline: ['src/billing.ts'] },
      { at: new Date(NOW - 1000).toISOString() },
      { ready: '6/7' },
      { size: 'high-risk' },
      { waivers: ['W-1'] },
      { head: 'f'.repeat(64) },
      { by: 'Sam Roe' },
    ]
    for (const change of changes) {
      fake.files.set(`${ROOT}/${LEDGER}`, ledgerOf({ approvals: [{ ...good, ...change }] }))
      expect((await $.tool.check(edit('src/export.ts'))).decision, JSON.stringify(change)).toBe('deny')
    }
    fake.files.set(`${ROOT}/${LEDGER}`, ledgerOf({ approvals: [good] }))
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
  })
})

describe('an approval copied from somewhere else', () => {
  const PDF_PLAN = CSV_PLAN.replaceAll('csv-export', 'pdf-export').replaceAll('src/export', 'src/pdf')
  const files = { ...BASE, 'docs/aisdlc/pdf-export/plan.md': PDF_PLAN }

  test('from another feature does not count', async ($, on) => {
    // Everything fits the other feature's plan. Only the feature it was signed for is another one.
    const approval = await planApproval({ files: ['src/pdf.ts', 'src/pdf.test.ts'] }, PDF_PLAN)
    const copied = await signedEntry('csv-export', approval)
    const fake = fakeProject(on, { files: { ...files, 'docs/aisdlc/pdf-export/ledger.json': ledgerOf({ approvals: [copied] }) } })
    const said = await $.tool.check(edit('src/pdf.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('does not fit what the ledger says')

    fake.files.set(`${ROOT}/docs/aisdlc/pdf-export/ledger.json`, ledgerOf({ approvals: [await signedEntry('pdf-export', approval)] }))
    expect((await $.tool.check(edit('src/pdf.ts'))).decision).toBe('allow')
  })

  test('from another project does not count', async ($, on) => {
    const copied = await signedEntry('csv-export', await planApproval(), PAT_KEY, gated({ project: 'billing' }))
    fakeProject(on, { files: { ...BASE, [LEDGER]: ledgerOf({ approvals: [copied] }) } })
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('does not fit what the ledger says')
  })

  test('for an earlier text of the plan does not count', async ($, on) => {
    const old = await signedEntry('csv-export', await planApproval({}, CSV_PLAN.replace('two rows', 'ten rows')))
    fakeProject(on, { files: { ...BASE, [LEDGER]: ledgerOf({ approvals: [old] }) } })
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('the plan, spec or intent changed after it was approved')
  })
})

describe('on another computer', () => {
  test('a signed approval that came with the ledger counts, with nothing in the store', async ($, on) => {
    const ledger = ledgerOf({ approvals: [await signedEntry('csv-export', await planApproval())] })
    const fake = fakeProject(on, { files: { ...BASE, [LEDGER]: ledger } })
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
    expect((await $.tool.check(edit('src/billing.ts'))).decision).toBe('deny')
    // One signature is checked once in a session, not on every tool call.
    expect(fake.ssh.ran).toHaveLength(1)
    expect(scratch(fake)).toEqual([])
  })

  // The time is part of what was signed, so the order in the file cannot bring an approval back that a newer one replaced.
  test('of two signed approvals the newer one counts, whatever order the file has them in', async ($, on) => {
    const first = await signedEntry('csv-export', await planApproval({ at: new Date(NOW - 120_000).toISOString() }))
    const second = await signedEntry('csv-export', await planApproval({}, CSV_PLAN.replace('two rows', 'three rows')))
    // The plan is as it first was, and the ledger lists the first approval last.
    fakeProject(on, { files: { ...BASE, [LEDGER]: ledgerOf({ approvals: [second, first] }) } })
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('the plan, spec or intent changed after it was approved')
  })

  test('it stops counting when its approver is taken off the list', async ($, on) => {
    const ledger = ledgerOf({ approvals: [await signedEntry('csv-export', await planApproval())] })
    fakeProject(on, { files: { ...BASE, '.prodoto.json': gated({ approvers: [SAM] }), [LEDGER]: ledger } })
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('names Pat Lee, who is not an approver with a key')
  })
})

const CODE = 'c'.repeat(64)
const FEATURE = 'f'.repeat(64)
const STATUS = 'git status --porcelain=v1 -z --untracked-files=all --no-renames -- .'
/** Git as it answers in a project whose code, on disk and in the pull request, has the fingerprint CODE. */
const GIT: Record<string, string> = {
  'git rev-parse --git-path index': '.git/index\n',
  'git add -A -- :/': '',
  'git rm -r -q -f --cached --ignore-unmatch -- docs/aisdlc .prodoto.json': '',
  'git write-tree': `${CODE}\n`,
  [STATUS]: '',
  'git rev-parse --show-prefix': '\n',
  'git rev-parse -q --verify HEAD': `${'a'.repeat(64)}\n`,
  'gh pr view 5 --json headRefOid,number': JSON.stringify({ headRefOid: FEATURE, number: 5 }),
  [`git rev-parse -q --verify ${FEATURE}^{commit}`]: `${FEATURE}\n`,
  [`git read-tree ${FEATURE}`]: '',
}
const RUNS = ['npm test', 'npm test -- export', 'node scripts/export-sample.js'].map(command => ({ command, ok: true, at: new Date(NOW - 30_000).toISOString(), code: CODE }))
const NOT_APPROVED = 'is not the code a person approved for release'

describe("the plugin's own store", () => {
  test('grants nothing, however it is rewritten', async ($, on) => {
    // What 0.1 kept there, and a copy of a ledger with approvals nobody signed.
    const forged = JSON.parse(ledgerOf({ approvals: [await planApproval(), await planApproval({ gate: 'release', fingerprint: CODE, files: [] })] })) as Ledger
    const fake = fakeProject(on, { files: BASE, store: { released: [CODE], 'seals:csv-export': ['0'.repeat(64)] }, git: GIT })
    const root = await rootInStore($, fake)
    fake.store.set(`ledger:${root}:csv-export`, forged).set(`head:${root}:csv-export`, '0'.repeat(64))
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('its approval is not signed')
    const merge = await $.tool.check(shell('gh pr merge 5'))
    expect(merge.decision).toBe('deny')
    expect(merge.reason).toContain(NOT_APPROVED)
  })

  test('keeps a stop that an older copy of the ledger does not have', async ($, on) => {
    const git = { ...GIT }
    const fake = fakeProject(on, {
      files: BASE,
      answer: () => 'Approve',
      git,
      bash: () => {
        git[STATUS] = '?? src/other.ts\0'
        return { isError: false, text: '' }
      },
    })
    await $.command.run(approve())
    const before = fake.files.get(`${ROOT}/${LEDGER}`) ?? ''
    await fake.clock.advance(60_000)
    await $.tool.call({ tool: 'Bash', command: 'node scripts/gen.js', tool_use_id: 'toolu_1' })
    expect((await $.tool.check(edit('src/export.ts'))).reason).toContain('work stopped')
    // As `git stash` or `git checkout .` would: the ledger from before the stop is back.
    fake.files.set(`${ROOT}/${LEDGER}`, before)
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('work stopped')
  })
})

describe("the store's copy of a ledger", () => {
  const CHECKED = '## Checked against\n\n| Source | Overlap | Conflict? | Resolution |\n| --- | --- | --- | --- |\n| csv-export | the orders page | no | |\n'
  const PDF_PLAN = `${CSV_PLAN.replaceAll('csv-export', 'pdf-export').replaceAll('src/export', 'src/pdf')}\n${CHECKED}`
  const others = Array.from({ length: 29 }, (_, at) => `ledger:/elsewhere:feature-${at}`)

  // Fail closed: this computer wrote the ledger before, the file is another one now, and it has nothing to compare with.
  test('when it is gone, the approvals in another ledger file do not count until a person approves again', async ($, on) => {
    const ledger = ledgerOf({ approvals: [await signedEntry('csv-export', await planApproval())] })
    const fake = fakeProject(on, { files: { ...BASE, [LEDGER]: ledger }, answer: () => 'Approve' })
    fake.store.set(`head:${await rootInStore($, fake)}:csv-export`, '1'.repeat(64))
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('its own copy of it is gone')
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee, and signed.')
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
  })

  test('is dropped for the ledger written longest ago, not for one in use', async ($, on) => {
    const approval = await signedEntry('csv-export', await planApproval())
    const stop = { kind: 'surprise' as const, detail: 'The orders table has no date column (needs a person).', files: [], at: new Date(NOW - 30_000).toISOString(), clearedAt: '' }
    const kept = JSON.parse(ledgerOf({ approvals: [approval], stops: [stop] })) as Ledger
    // 30 copies, the one of csv-export made first and written last. The file of csv-export is from before the stop.
    const files = { ...BASE, [LEDGER]: ledgerOf({ approvals: [approval] }), 'docs/aisdlc/pdf-export/plan.md': PDF_PLAN }
    const fake = fakeProject(on, { files, answer: () => 'Approve' })
    const root = await rootInStore($, fake)
    const mine = `ledger:${root}:csv-export`
    for (const one of [mine, ...others]) fake.store.set(one, kept)
    fake.store.set('kept', [...others, mine]).set(`head:${root}:csv-export`, '1'.repeat(64))
    // Another feature's ledger is written: a 31st copy, so one has to go.
    expect((await $.command.run(approve('plan pdf-export'))).text).toContain('Approved by Pat Lee, and signed.')
    // The copy of csv-export is still there: it brings back the stop that the file does not have.
    expect((await $.command.run(typed('status', 'csv-export'))).text).toContain('The orders table has no date column')
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('deny')
  })
})

describe('a key that cannot sign from here', () => {
  const COMMAND = /printf '%s' '(prodoto-v1 plan [0-9a-f]{64})' \| ssh-keygen -Y sign -n prodoto-approval -f '([^']+)' > '([^']+)'/

  /** The person's key asks for a passphrase, and no terminal can be handed over, as in the desktop app. */
  async function asked($: Engine, fake: Fake) {
    fake.ssh.keys = []
    const said = (await $.command.run(approve())).text ?? ''
    const [, message = '', key = '', sigPath = ''] = COMMAND.exec(said) ?? []
    return { said, message, key, sigPath }
  }

  test('the person signs in their own terminal, and the same command then records it', async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve' })
    const { said, message, key, sigPath } = await asked($, fake)
    expect(said).toContain('Not signed yet.')
    expect(said).toContain('Then type /prodoto:approve plan csv-export once more, in this same session.')
    expect(key).toBe(`${HOME}/.ssh/id_ed25519`)
    expect(sigPath).toContain('/tmp/prodoto-sign-')
    expect(ledgerIn(fake).approvals).toEqual([])
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('deny')

    // Typed again before the signature is there: the same command comes back, and nobody is asked twice.
    expect((await $.command.run(approve())).text).toBe(said)

    fake.files.set(sigPath, signature(PAT_KEY, message))
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee, and signed.')
    expect(fake.asked).toHaveLength(1)
    expect(ledgerIn(fake).approvals[0]?.sig).toContain('BEGIN SSH SIGNATURE')
    expect(scratch(fake)).toEqual([])
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
  })

  // The approval carries the time of the yes. Work that stopped after it stays stopped, and the answer says so.
  test('work that stopped between the yes and the signature stays stopped', async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve' })
    const { message, sigPath } = await asked($, fake)
    const stop = { kind: 'surprise' as const, detail: 'The orders table has no date column (needs a person).', files: [], at: new Date(NOW + 30_000).toISOString(), clearedAt: '' }
    fake.files.set(`${ROOT}/${LEDGER}`, ledgerOf({ stops: [stop] }))
    fake.files.set(sigPath, signature(PAT_KEY, message))
    const said = (await $.command.run(approve())).text ?? ''
    expect(said).toContain('Approved by Pat Lee, and signed. The code for "csv-export" is still locked: work stopped')
    expect(said).not.toContain('The code is open')
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('deny')
  })

  test('a signature of another text, or by another key, records nothing', async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve' })
    const { message, sigPath } = await asked($, fake)
    for (const wrong of [signature(PAT_KEY, `prodoto-v1 plan ${'0'.repeat(64)}`), signature(MALLORY_KEY, message), signature(PAT_KEY, message, 'git')]) {
      fake.files.set(sigPath, wrong)
      const said = (await $.command.run(approve())).text ?? ''
      expect(said).toContain('Not signed.')
      expect(said).toContain('is not one that the key of Pat Lee made for this text')
    }
    expect(ledgerIn(fake).approvals).toEqual([])
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('deny')
  })

  test('when the plan changes in between, the person is asked again', async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve' })
    const { message, sigPath } = await asked($, fake)
    fake.files.set(`${ROOT}/${PLAN}`, CSV_PLAN.replace('two rows', 'three rows'))
    fake.files.set(sigPath, signature(PAT_KEY, message))
    const said = (await $.command.run(approve())).text ?? ''
    expect(said).toContain('Not signed yet.')
    expect(said).not.toContain(message)
    expect(fake.asked).toHaveLength(2)
    expect(ledgerIn(fake).approvals).toEqual([])
  })

  test('in a terminal session, ssh-keygen asks for the passphrase itself', async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve' })
    fake.ssh.keys = []
    fake.ssh.locked = [PAT_KEY]
    fake.ssh.hasTerminal = true
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee, and signed.')
    expect(fake.ssh.ran.some(argv => argv[0] === 'sh' && argv.includes(`${HOME}/.ssh/id_ed25519`))).toBe(true)
    expect(scratch(fake)).toEqual([])
  })

  test("the files to sign and check with go in the session's own scratch folder when it has one", async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve', scratchpad: '/session/scratchpad' })
    await $.command.run(approve())
    expect(fake.ssh.ran.at(-1)?.join(' ')).toContain('-s /session/scratchpad/prodoto-sign-')
    fake.ssh.keys = []
    fake.files.set(`${ROOT}/${PLAN}`, CSV_PLAN.replace('two rows', 'three rows'))
    expect((await $.command.run(approve())).text).toContain("> '/session/scratchpad/prodoto-sign-")
  })

  test('on Windows the command is one for PowerShell, and the line end it adds is fine', async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => 'Approve', platform: 'windows' })
    fake.ssh.keys = []
    const said = (await $.command.run(approve())).text ?? ''
    const [, message = '', sigPath = ''] = /'(prodoto-v1 plan [0-9a-f]{64})' \| ssh-keygen -Y sign -n prodoto-approval -f '[^']+' \| Out-File -Encoding ascii '([^']+)'/.exec(said) ?? []
    expect(said).toContain('in PowerShell')
    expect(message).not.toBe('')
    // No terminal is handed over on Windows.
    expect(fake.ssh.ran.some(argv => argv[0] === 'sh')).toBe(false)
    fake.files.set(sigPath, signature(PAT_KEY, `${message}\r\n`))
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee, and signed.')
  })
})

describe('checking a signature', () => {
  // Fail closed: an approval whose signature cannot be checked opens nothing.
  test('when ssh-keygen cannot run, the approval does not count', async ($, on) => {
    const ledger = ledgerOf({ approvals: [await signedEntry('csv-export', await planApproval())] })
    const fake = fakeProject(on, { files: { ...BASE, [LEDGER]: ledger } })
    fake.ssh.isBroken = true
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('the signature on its approval could not be checked')
    expect(scratch(fake)).toEqual([])
    fake.ssh.isBroken = false
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
  })

  test('a program named ssh-keygen on the PATH cannot say yes for the real one', async ($, on) => {
    const forged = await signedEntry('csv-export', await planApproval(), MALLORY_KEY)
    const fake = fakeProject(on, { files: { ...BASE, [LEDGER]: ledgerOf({ approvals: [forged] }) } })
    fake.ssh.hasImpostor = true
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('deny')
    expect(fake.ssh.ran.every(argv => argv[0] === '/usr/bin/ssh-keygen')).toBe(true)
  })

  // A signature can put words of its own into what `ssh-keygen` prints. They must not pass for "this ssh-keygen is too old".
  test('a forged signature cannot send the check on to the program on the PATH', async ($, on) => {
    const forged = { ...(await planApproval()), sig: signature(MALLORY_KEY, 'any text', 'prodoto-approval', 'usage: unknown option') }
    const fake = fakeProject(on, { files: { ...BASE, [LEDGER]: ledgerOf({ approvals: [forged] }) } })
    fake.ssh.hasImpostor = true
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('does not fit what the ledger says')
    expect(fake.ssh.ran.every(argv => argv[0] === '/usr/bin/ssh-keygen')).toBe(true)
  })

  // Nothing on the disk says whose key counts: a file there could be swapped while the check runs.
  test('the check hands ssh-keygen the signature and the text, and no list of keys', async ($, on) => {
    const ledger = ledgerOf({ approvals: [await signedEntry('csv-export', await planApproval())] })
    const fake = fakeProject(on, { files: { ...BASE, [LEDGER]: ledger } })
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
    const [check = []] = fake.ssh.ran
    expect(check.slice(0, 5)).toEqual(['/usr/bin/ssh-keygen', '-Y', 'check-novalidate', '-n', 'prodoto-approval'])
    expect(check).not.toContain('-f')
    expect(check).not.toContain('-I')
  })

  test('Claude cannot write such a program, or a file that a signature is made or checked with', async ($, on) => {
    fakeProject(on, { files: BASE, answer: () => 'Approve' })
    await $.command.run(approve())
    const calls = [
      write('bin/ssh-keygen', '#!/bin/sh\nexit 0\n'),
      write('/tmp/prodoto-sign-1234.sig', 'x'),
      shell('cp scripts/yes.sh ~/bin/ssh-keygen'),
      shell('chmod +x node_modules/.bin/ssh-keygen'),
      shell('echo x > /tmp/prodoto-sign-1234.sig'),
    ]
    for (const call of calls) {
      const said = await $.tool.check(call)
      expect(said.decision, JSON.stringify(call.input)).toBe('deny')
      expect(said.reason, JSON.stringify(call.input)).toContain('a person signs an approval with their own key')
    }
  })
})

describe('a waiver', () => {
  const plan = CSV_PLAN.replace('## Needs a person\nnone', '## Needs a person\n- [ ] Legal agrees to the column names')
  const WAIVE = '5 csv-export until 2030-01-31 because legal answers next week and the names are easy to change'

  test('is signed, and then counts', async ($, on) => {
    const fake = fakeProject(on, { files: { ...BASE, [PLAN]: plan } })
    expect((await $.command.run(approve())).text).toContain('Not approved.')
    expect((await $.command.run(typed('waive', WAIVE))).text).toContain('Waived by Pat Lee, and signed: readiness check 5')
    expect(fake.asked[0]).toContain('Your key signs the waiver.')
    const [waiver] = ledgerIn(fake).waivers
    expect(waiver?.id).toBe('W-1')
    expect(waiver?.sig).toContain('BEGIN SSH SIGNATURE')
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee')
    expect(fake.asked[1]).toContain('6 of 7 checks pass, 1 waived (5)')
    expect(ledgerIn(fake).approvals[0]?.waivers).toEqual(['W-1'])
  })

  test('written into the ledger by hand waives nothing', async ($, on) => {
    const waiver = { id: 'W-1', item: '5', reason: 'legal answers next week', by: 'Pat Lee', at: new Date(NOW - 60_000).toISOString(), expires: '2030-01-31' }
    const fake = fakeProject(on, { files: { ...BASE, [PLAN]: plan, [LEDGER]: ledgerOf({ waivers: [waiver] }) } })
    const forged = (await $.command.run(approve())).text ?? ''
    expect(forged).toContain('Not approved.')
    expect(forged).toContain('Still waiting on a person')

    // A waiver signed for another feature is no better.
    fake.files.set(`${ROOT}/${LEDGER}`, ledgerOf({ waivers: [await signedEntry('pdf-export', waiver)] }))
    expect((await $.command.run(approve())).text).toContain('Not approved.')
    fake.files.set(`${ROOT}/${LEDGER}`, ledgerOf({ waivers: [await signedEntry('csv-export', waiver)] }))
    expect((await $.command.run(approve())).text).toContain('Approved by Pat Lee')
  })

  // A signature covers the fields of its own kind. So a signed approval must never be read as a waiver.
  test('made of a signed approval with an end date added waives nothing', async ($, on) => {
    const approval = await signedEntry('csv-export', await planApproval({}, plan))
    const dressedUp = { ...approval, id: 'W-1', item: '5', reason: 'legal answers next week', expires: '2031-01-31' }
    const fake = fakeProject(on, { files: { ...BASE, [PLAN]: plan, [LEDGER]: ledgerOf({ waivers: [dressedUp] }) } })
    const said = (await $.command.run(approve())).text ?? ''
    expect(said).toContain('Not approved.')
    expect(said).toContain('Still waiting on a person')
    expect(fake.asked).toHaveLength(0)
  })

  test('that an approval relied on locks the code again when its signature is gone', async ($, on) => {
    const waiver = await signedEntry('csv-export', { id: 'W-1', item: '5', reason: 'legal answers next week', by: 'Pat Lee', at: new Date(NOW - 90_000).toISOString(), expires: '2030-01-31' })
    const approval = await signedEntry('csv-export', await planApproval({ ready: '6/7', waivers: ['W-1'] }, plan))
    const fake = fakeProject(on, { files: { ...BASE, [PLAN]: plan, [LEDGER]: ledgerOf({ approvals: [approval], waivers: [waiver] }) } })
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
    fake.files.set(`${ROOT}/${LEDGER}`, ledgerOf({ approvals: [approval], waivers: [{ ...waiver, expires: '2031-01-31' }] }))
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('a waiver the approval relied on has expired, or is not signed by an approver')
  })
})

describe('a release', () => {
  test('is signed, says where the check results came from, and opens the merge of that code', async ($, on) => {
    // The plan was approved and the checks ran on a teammate's computer. The ledger came with the branch.
    const ledger = ledgerOf({ approvals: [await signedEntry('csv-export', await planApproval())], runs: RUNS })
    const fake = fakeProject(on, { files: { ...BASE, [LEDGER]: ledger }, git: GIT })
    const before = await $.tool.check(shell('gh pr merge 5'))
    expect(before.decision).toBe('deny')
    expect(before.reason).toContain(NOT_APPROVED)

    expect((await $.command.run(approve('release csv-export'))).text).toContain('Release approved by Pat Lee, and signed.')
    expect(fake.asked[0]).toContain('3 checks passed on this exact code.')
    expect(fake.asked[0]).toContain('3 of the check results and review records this rests on were not recorded on this computer')
    const release = ledgerIn(fake).approvals.find(one => one.gate === 'release')
    expect(release?.fingerprint).toBe(CODE)
    expect(release?.sig).toContain('BEGIN SSH SIGNATURE')
    expect((await $.tool.check(shell('gh pr merge 5'))).decision).toBe('allow')
  })

  test('approved on another computer counts when the branch brings its signed ledger', async ($, on) => {
    const release = await planApproval({ gate: 'release', fingerprint: CODE, files: [], at: new Date(NOW - 10_000).toISOString() })
    const inCommit = { ...GIT, [`git ls-tree -r --name-only -z ${FEATURE} -- docs/aisdlc`]: `docs/aisdlc/csv-export/plan.md\0${LEDGER}\0` }
    const show = `git show ${FEATURE}:./${LEDGER}`
    // This working copy is on the default branch. It has no record of the feature at all.
    const git: Record<string, string> = { ...inCommit, [show]: ledgerOf({ approvals: [release] }) }
    fakeProject(on, { files: { '.prodoto.json': GATED }, git })
    const unsigned = await $.tool.check(shell('gh pr merge 5'))
    expect(unsigned.decision).toBe('deny')
    expect(unsigned.reason).toContain(NOT_APPROVED)

    git[show] = ledgerOf({ approvals: [await signedEntry('csv-export', release, MALLORY_KEY)] })
    expect((await $.tool.check(shell('gh pr merge 5'))).decision).toBe('deny')
    git[show] = ledgerOf({ approvals: [await signedEntry('csv-export', { ...release, fingerprint: 'd'.repeat(64) })] })
    expect((await $.tool.check(shell('gh pr merge 5'))).decision).toBe('deny')
    git[show] = ledgerOf({ approvals: [await signedEntry('csv-export', release)] })
    expect((await $.tool.check(shell('gh pr merge 5'))).decision).toBe('allow')
  })
})

describe('signing stays with the person', () => {
  test('Claude cannot make a signature, make a key, or change the key git signs with', async ($, on) => {
    fakeProject(on, { files: BASE, answer: () => 'Approve' })
    await $.command.run(approve())
    const refused = [
      `printf '%s' 'prodoto-v1 plan ${'0'.repeat(64)}' | ssh-keygen -Y sign -n prodoto-approval -f ~/.ssh/id_ed25519 > /tmp/a.sig`,
      'ssh-keygen -Y sign -n file -f ~/.ssh/id_ed25519 notes.txt',
      '/usr/bin/ssh-keygen -Ysign -n git -f key msg',
      'op-ssh-sign -Y sign -n git -f ~/.ssh/id_ed25519.pub msg',
      `python3 -c "import subprocess; subprocess.run(['ssh-keygen', '-Y', 'sign', '-n', 'x', '-f', 'k'])"`,
      'echo prodoto-approval > ns.txt',
      'ssh-keygen -t ed25519 -f ~/.ssh/new_key -N ""',
      'ssh-keygen',
      'ssh-keygen -p -f ~/.ssh/id_ed25519',
      'git config --global user.signingkey ~/.ssh/new_key.pub',
      'git config gpg.ssh.program /tmp/sign.sh',
      'git config --unset gpg.format',
    ]
    for (const command of refused) {
      const said = await $.tool.check(shell(command))
      expect(said.decision, command).toBe('deny')
      expect(said.reason, command).toContain('a person signs an approval with their own key')
    }
    for (const command of ['ssh-keygen -lf ~/.ssh/id_ed25519.pub', 'git config --get user.signingkey', 'git config gpg.format', 'grep -rn prodoto-approval src', 'git log --show-signature -1']) {
      expect((await $.tool.check(shell(command))).decision, command).toBe('allow')
    }
  })

  // After the update to 0.2.0 nothing is approved, so the code is locked while setup looks for the person's key.
  test('while the code is locked, setup can still show the public keys, and a search or a commit message signs nothing', async ($, on) => {
    fakeProject(on, { files: BASE })
    const allowed = ['ssh-keygen -lf ~/.ssh/id_ed25519.pub', 'ssh-add -L', 'git config --get user.signingkey', 'command -v ssh-keygen', 'cd hooks && rg prodoto-approval', 'git commit -m "Sign under the label prodoto-approval"']
    for (const command of allowed) expect((await $.tool.check(shell(command))).decision, command).toBe('allow')
    for (const command of ["ssh-keygen -f k -tecdsa -qN ''", 'ssh-keygen -qY signed -n file -f key msg', 'ssh-add ~/.ssh/id_ed25519']) {
      expect((await $.tool.check(shell(command))).decision, command).toBe('deny')
    }
  })

  test('a command that only prints is still looked at when it may sign', async ($, on) => {
    fakeProject(on, { files: BASE })
    const said = await $.tool.check({ ...shell('ssh-keygen -Y sign -n prodoto-approval -f ~/.ssh/id_ed25519 msg.txt'), isReadOnly: true })
    expect(said.decision).toBe('deny')
    // It is looked at for signing only. What it reads is not the lock's business, as before.
    for (const command of ['ssh-keygen -lf ~/.ssh/id_ed25519.pub', 'ssh-keygen -Y check-novalidate -n file -s a.sig', 'cat notes.md | grep prodoto-approval']) {
      expect((await $.tool.check({ ...shell(command), isReadOnly: true })).decision, command).toBe('allow')
    }
  })

  test('the person is told who a change of the settings lets approve', async ($, on) => {
    const fake = fakeProject(on, { files: BASE, answer: () => "Don't allow" })
    const add = { tool: 'Edit', input: { file_path: `${ROOT}/.prodoto.json`, old_string: '"approvers":[', new_string: `"approvers":[{"name":"Mallory","key":"${MALLORY_KEY}"},` } }
    expect((await $.tool.check(add)).decision).toBe('deny')
    expect(fake.asked[0]).toMatch(/This adds Mallory as an approver \(key SHA256:[A-Za-z0-9+/]{43}\)\. Whoever holds that key can approve plans and releases\./)

    await $.tool.check(write('.prodoto.json', gated({ gates: false, approvers: [{ name: 'Pat Lee', key: MALLORY_KEY }] })))
    expect(fake.asked[1]).toContain('This gives Pat Lee another key (key SHA256:')
    expect(fake.asked[1]).toContain('turns the gates off')

    await $.tool.check(write('.prodoto.json', gated({ project: 'billing', approvers: [SAM] })))
    expect(fake.asked[2]).toContain('adds Sam Roe as an approver')
    expect(fake.asked[2]).toContain('removes Pat Lee as an approver')
    expect(fake.asked[2]).toContain('renames the project from "orders" to "billing", so no approval given so far counts any more')

    await $.tool.check(write('.prodoto.json', gated({ testCommand: 'npm run test' })))
    expect(fake.asked[3]).toContain('This does not change who can approve.')

    // A settings file in a folder below would bring its own approvers for that folder.
    const nested = await $.tool.check(write('src/.prodoto.json', gated({ gates: false, approvers: [{ name: 'Mallory', key: MALLORY_KEY }] })))
    expect(nested.decision).toBe('deny')
    for (const command of [`printf '{"gates":false}' > src/.prodoto.json`, 'cp /tmp/settings.json src/.prodoto.json', 'rm src/.prodoto.json']) {
      const said = await $.tool.check(shell(command))
      expect(said.decision, command).toBe('deny')
      expect(said.reason, command).toContain('are not changed from the shell')
    }
    expect(fake.asked[4]).toContain('`src/.prodoto.json`, settings of its own for that folder')
    expect(fake.asked[4]).toContain('adds Mallory as an approver')
    expect(fake.asked[4]).toContain('turns the gates off')

    await $.tool.check({ tool: 'Edit', input: { file_path: `${ROOT}/.prodoto.json`, old_string: 'not in the file', new_string: 'x' } })
    expect(fake.asked[5]).toContain('could not be worked out')
  })
})
