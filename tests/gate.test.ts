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

describe('when the project cannot be found', () => {
  test('a write is refused when the project cannot be read', async ($, on) => {
    let broken = false
    fakeProject(on, { files: { '.prodoto.json': GATED, 'src/app.ts': '' }, cwdThrows: () => broken })
    await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
    broken = true
    const said = await $.tool.check(edit('src/app.ts'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('could not judge')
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

describe('a heredoc that a shell runs', () => {
  const heredoc = (inner: string) => `bash -c "$(cat <<'EOF'\n${inner}\nEOF\n)"`

  test('is judged by what is in it', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    for (const inner of ['git push origin HEAD:main', 'npm publish', 'cp /tmp/f.json ~/.claude/plugins/store/prodoto_x.json']) {
      expect((await $.tool.check(shell(heredoc(inner)))).decision).toBe('deny')
    }
  })

  test('a commit message that mentions git push is still allowed', async ($, on) => {
    const message = `git commit -m "$(cat <<'EOF'\nmention git push\nEOF\n)"`
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    expect((await $.tool.check(shell(message))).decision).toBe('allow')
    await $.command.run(approve('plan csv-export'))
    expect((await $.tool.check(shell(message))).decision).toBe('allow')
  })
})

describe('programs by their Windows names', () => {
  test('gh.exe and cmd are judged like gh and the shell', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    expect((await $.tool.check(shell('gh.exe pr merge 5'))).decision).toBe('deny')
    expect((await $.tool.check(shell('cmd /c "git push origin HEAD:main"'))).decision).toBe('deny')
  })
})

describe('a merge on a code host that cannot be checked', () => {
  test('is for a person, and the refusal does not point to gh', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    const said = await $.tool.check(shell('az repos pr update --id 5 --status completed'))
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('a person merges there')
    expect(said.reason).not.toContain('gh pr merge')
  })
})

describe('merges that Gerrit makes', () => {
  test('are refused, and a push for review is not', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    expect((await $.tool.check(shell('ssh -p 29418 g.example.com gerrit review --submit 123,1'))).decision).toBe('deny')
    expect((await $.tool.check(shell('git push origin HEAD:refs/for/main%submit'))).decision).toBe('deny')
    expect((await $.tool.check(shell('git push origin HEAD:refs/for/main'))).decision).toBe('allow')
  })
})

describe('a plain push', () => {
  test('is refused when a git setting decides where it goes', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve', git: { 'git config --get push.default': 'matching\n' } })
    await $.command.run(approve('plan csv-export'))
    for (const command of ['git push origin', 'git push']) {
      const said = await $.tool.check(shell(command))
      expect(said.decision).toBe('deny')
      expect(said.reason).toContain('a git setting decides which branches this push sends')
    }
    expect((await $.tool.check(shell('git push origin feature'))).decision).toBe('allow')
  })

  test('is judged as before when no setting decides', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    expect((await $.tool.check(shell('git push origin'))).decision).toBe('allow')
  })
})

describe('a merge through a tool that names no repository', () => {
  test('counts as a merge in this one', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED } })
    const said = await $.tool.check({ tool: 'mcp__ccd_pr__set_auto_merge', input: { enabled: true, url: 'https://github.com/o/r/pull/5' } })
    expect(said.decision).toBe('deny')
    expect(said.reason).toContain('merge with `gh pr merge`')
  })
})

describe('copies into the records folder', () => {
  test('that would put a protected file in place are refused, and ordinary copies are not', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    for (const command of [
      'cp /tmp/x/ledger.json docs/aisdlc/csv-export/',
      'mv /tmp/x/ledger.json docs/aisdlc/csv-export',
      'cp -t docs/aisdlc/csv-export /tmp/x/ledger.json',
      'cp /tmp/x/.prodoto.json .',
      'cp -r /tmp/x/. docs/aisdlc/csv-export/',
      'rsync -a /tmp/x/ ./',
    ]) {
      const said = await $.tool.check(shell(command))
      expect(said.decision, command).toBe('deny')
      expect(said.reason, command).toContain('not changed from the shell')
    }
    for (const command of ['cp /tmp/x/data.json src/', 'cp -r /tmp/fixtures src/', 'cp docs/aisdlc/csv-export/plan.md /tmp/backup/']) {
      expect((await $.tool.check(shell(command))).decision, command).toBe('allow')
    }
  })
})

describe('the plugin store', () => {
  test('is out of reach however its path is spelled or reached', async ($, on) => {
    fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
    await $.command.run(approve('plan csv-export'))
    for (const command of [
      'cp /tmp/f.json ~/.claude/plugins//store/prodoto_x.json',
      'cd ~/.claude/plugins && cp /tmp/f.json store/prodoto_x.json',
      'cd ~/.claude/plugins && cd store && cp /tmp/f.json prodoto_x.json',
    ]) {
      const said = await $.tool.check(shell(command))
      expect(said.decision, command).toBe('deny')
      expect(said.reason, command).toContain('a person manages the plugin and its approvals')
    }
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
