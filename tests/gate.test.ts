// The lock, judged through Claude Code's own engine: the plugin is loaded as in a
// session, and each tool call goes through its hooks before it would run.

import { describe, expect, test } from 'claude-code/testing'

import { CSV_PLAN, fakeProject, GATED, ROOT } from './support'

const PLAN = 'docs/aisdlc/csv-export/plan.md'
const edit = (path: string) => ({ tool: 'Edit', input: { file_path: `${ROOT}/${path}`, old_string: 'a', new_string: 'b' } })
const write = (path: string, content: string) => ({ tool: 'Write', input: { file_path: `${ROOT}/${path}`, content } })
const shell = (command: string) => ({ tool: 'Bash', input: { command } })
const approve = (args: string) => ({ command: 'prodoto:approve', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

describe('locked code', () => {
  test('with the gates off, nothing is blocked', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': '{ "gates": false }', 'src/app.ts': '' } })
    expect((await $.tool.check(edit('src/app.ts'))).decision).toBe('allow')
  })

  test('with no approved plan, an edit is refused and the next step is named', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, 'src/app.ts': '' } })
    const said = await $.tool.check(edit('src/app.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('no feature has an approved plan')
    expect(said.reason).toContain('/prodoto:next')
  })

  test('records such as a plan may be written while the code is locked', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED } })
    const said = await $.tool.check(write(PLAN, CSV_PLAN))
    expect(said.decision).toBe('allow')
  })

  test('the ledger is written only by the plugin', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN } })
    const said = await $.tool.check(edit('docs/aisdlc/csv-export/ledger.json'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('Only the plugin writes it')
  })

  test('a change to the settings needs a yes from the person', async ($, on) => {
    const fake = fakeProject(on, { files: { '.prodoto.json': GATED }, answer: () => "Don't allow" })
    const said = await $.tool.check(write('.prodoto.json', '{ "gates": false }'))
    expect(said.decision).toBe('deny')
    expect(fake.asked).toHaveLength(1)
    expect(fake.asked[0]).toContain('.prodoto.json')
  })

  test('the person can agree to a change to the settings', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED }, answer: () => 'Allow' })
    const said = await $.tool.check(write('.prodoto.json', '{ "gates": true }'))
    expect(said.decision).toBe('allow')
  })

  test('reading is never judged', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, 'src/app.ts': '' } })
    expect((await $.tool.check({ tool: 'Read', input: { file_path: `${ROOT}/src/app.ts` }, isReadOnly: true })).decision).toBe('allow')
  })
})

describe('the shell while the code is locked', () => {
  test('a command that reads may run', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, 'src/app.ts': '' } })
    expect((await $.tool.check(shell('cat src/app.ts | head -5'))).decision).toBe('allow')
  })

  test('a command that writes into the code is refused', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, 'src/app.ts': '' } })
    const said = await $.tool.check(shell('echo hi > src/app.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('it writes to `src/app.ts`')
  })

  test('the ledger cannot be removed from the shell', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN, 'docs/aisdlc/csv-export/ledger.json': '{}' } })
    const said = await $.tool.check(shell('rm docs/aisdlc/csv-export/ledger.json'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('are not changed from the shell')
  })

  test('tags and publishing are for a person', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED } })
    expect((await $.tool.check(shell('git tag v1.0.0'))).reason).toContain('a release tag is for a person')
    expect((await $.tool.check(shell('npm publish'))).reason).toContain('publishing a package is for a person')
  })

  // L-009: the gate once judged the whole line on the branch it started on.
  test('a merge after a switch to the default branch on the same line is checked', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED } })
    const said = await $.tool.check(shell('git switch main && git merge feature'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('is not the code a person approved for release')
  })
})

describe('an approved plan', () => {
  test('opens the files the plan names, and only those', async ($, on) => {
    const fake = fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    const approved = await $.command.run(approve('plan csv-export'))
    expect(approved.text).toContain('Approved by Pat Lee')
    expect(fake.asked[0]).toContain('Approve the plan for "csv-export"?')

    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('allow')
    const other = await $.tool.check(edit('src/billing.ts'))
    expect(other.decision).toBe('deny')
    expect(other.reason).toContain('`src/billing.ts` is not in the approved plan')
  })

  // macOS and Windows take `src/Orders.ts` for `src/orders.ts`. Git and the gate do not, so the plan has to match the disk.
  test('names each file as the disk spells it, on a disk that ignores letter case', async ($, on) => {
    const plan = CSV_PLAN.replace('`src/export.ts` (new)', '`src/Orders.ts`')
    const files = { '.prodoto.json': GATED, [PLAN]: plan, 'src/orders.ts': 'export {}\n' }
    const fake = fakeProject(on, { files, isCaseBlind: true, answer: () => 'Approve' })
    const refused = await $.command.run(approve('plan csv-export'))
    expect(refused.text).toContain('the plan has `src/Orders.ts` where the disk has `src/orders.ts`')
    expect(fake.asked).toHaveLength(0)

    fake.files.set(`${ROOT}/${PLAN}`, plan.replace('src/Orders.ts', 'src/orders.ts'))
    expect((await $.command.run(approve('plan csv-export'))).text).toContain('Approved by Pat Lee')
    expect((await $.tool.check(edit('src/orders.ts'))).decision).toBe('allow')
  })

  test('is not given when the person says not yet', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Not yet' })
    expect((await $.command.run(approve('plan csv-export'))).text).toBe('Not approved. The code stays locked.')
    expect((await $.tool.check(edit('src/export.ts'))).decision).toBe('deny')
  })

  test('is refused while a readiness check fails', async ($, on) => {
    const plan = CSV_PLAN.replace('## Needs a person\nnone\n', '')
    const fake = fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: plan } })
    const said = await $.command.run(approve('plan csv-export'))
    expect(said.text).toContain('Not approved. The plan for "csv-export" is not ready.')
    expect(said.text).toContain('no "Needs a person" section')
    expect(fake.asked).toHaveLength(0)
  })

  test('no longer counts once the plan changes', async ($, on) => {
    const fake = fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    fake.files.set(`${ROOT}/${PLAN}`, CSV_PLAN.replace('two rows', 'three rows'))
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('the plan, spec or intent changed after it was approved')
  })

  test('written into the ledger by hand does not count', async ($, on) => {
    const fake = fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    const ledger = `${ROOT}/docs/aisdlc/csv-export/ledger.json`
    fake.files.set(ledger, (fake.files.get(ledger) ?? '').replace('Pat Lee', 'Someone Else'))
    const said = await $.tool.check(edit('src/export.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('changed outside Prodoto')
  })
})
