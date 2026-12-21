import { describe, expect, test } from 'claude-code/testing'

import { isPlanned, proof, readiness, tasks, type ReadinessInput } from '../hooks/plan'
import { CSV_PLAN } from './support'

const input = (changes: Partial<ReadinessInput> = {}): ReadinessInput => ({
  size: 'small',
  badSize: '',
  intent: undefined,
  spec: undefined,
  plan: CSV_PLAN,
  testCommand: 'npm test',
  sources: [],
  duplicateDecisions: [],
  existing: new Set(),
  spelled: new Map(),
  ours: new Set(),
  ...changes,
})

/** The problems of one readiness check, by its number. */
const problems = (changes: Partial<ReadinessInput>, id: number) => readiness(input(changes), new Set())[id - 1]?.problems ?? []

describe('tasks', () => {
  test('reads each task with its files, order and check', () => {
    const [one] = tasks(CSV_PLAN)
    expect(one?.id).toBe('T1')
    expect(one?.title).toBe('Add the exporter')
    expect(one?.covers).toEqual(['REQ-001'])
    expect(one?.files).toEqual([
      { path: 'src/export.ts', isNew: true },
      { path: 'src/export.test.ts', isNew: true },
    ])
    expect(one?.hasDependsOn).toBe(true)
    expect(one?.dependsOn).toEqual([])
    expect(one?.checks).toEqual(['npm test -- export'])
  })

  test('refuses paths that are outside the project, a folder, or too wide', () => {
    const plan = '### T1: x\n- **Files:** `../secrets.env`, `/etc/hosts`, `src/`, `src/*/index.ts`, `*`, `src/*.ts`\n'
    expect(tasks(plan)[0]?.badFiles).toEqual([
      '`../secrets.env` is outside the project',
      '`/etc/hosts` is outside the project',
      '`src/` is a folder; name the files',
      '`src/*/index.ts` covers too much; name the files',
      '`*` covers too much; name the files',
    ])
    expect(tasks(plan)[0]?.files).toEqual([{ path: 'src/*.ts', isNew: false }])
  })
})

describe('isPlanned', () => {
  const planned = [
    { path: 'src/export.ts', isNew: true },
    { path: 'src/formats/*.ts', isNew: false },
  ]

  test('matches a named file exactly', () => {
    expect(isPlanned('src/export.ts', planned)).toBe(true)
    expect(isPlanned('src/export.tsx', planned)).toBe(false)
    expect(isPlanned('src/billing.ts', planned)).toBe(false)
  })

  test('lets * stand for one part of a name, never for a folder', () => {
    expect(isPlanned('src/formats/csv.ts', planned)).toBe(true)
    expect(isPlanned('src/formats/deep/csv.ts', planned)).toBe(false)
    expect(isPlanned('src/formats/csv.js', planned)).toBe(false)
  })
})

describe('proof', () => {
  test('reads the command and what counts as a pass', () => {
    expect(proof(CSV_PLAN)).toEqual({
      commands: ['node scripts/export-sample.js'],
      byHand: '',
      passWhen: 'The file it writes opens in a spreadsheet with two rows of orders.',
    })
  })

  test('reads steps a person follows by hand', () => {
    const plan = '## Real-world proof\n- **Run:** by hand: open the app and export.\n- **Pass when:** a file is saved.\n'
    expect(proof(plan)?.byHand).toBe('open the app and export.')
  })
})

describe('the seven readiness checks', () => {
  test('a complete small plan passes all seven', () => {
    const results = readiness(input(), new Set())
    expect(results.map(one => [one.id, one.ok, one.problems])).toEqual([1, 2, 3, 4, 5, 6, 7].map(id => [id, true, []]))
  })

  test('1: every requirement has acceptance criteria', () => {
    const plan = CSV_PLAN.replace(/\n {2}- \*Acceptance Criteria\*.*\n/, '\n')
    expect(problems({ plan }, 1)).toEqual(['REQ-001 has no acceptance criteria.'])
  })

  test('2: every task names its check', () => {
    const plan = CSV_PLAN.replace('- **Check:** `npm test -- export`\n', '')
    expect(problems({ plan }, 2)).toEqual(['T1 has no check command (put it in backticks).'])
  })

  test('2: a planned file that is not marked new has to exist', () => {
    const plan = CSV_PLAN.replace('`src/export.ts` (new)', '`src/export.ts`')
    expect(problems({ plan }, 2)).toEqual(['T1: `src/export.ts` does not exist. Fix the path, or mark it (new).'])
    expect(problems({ plan, existing: new Set(['src/export.ts']) }, 2)).toEqual([])
  })

  test('2: a planned path spells its names as the disk does', () => {
    const plan = CSV_PLAN.replace('`src/export.ts` (new)', '`src/Export.ts`')
    expect(problems({ plan, spelled: new Map([['src/Export.ts', 'src/export.ts']]) }, 2)).toEqual([
      "T1: the plan has `src/Export.ts` where the disk has `src/export.ts`. Git tells the two apart; macOS and Windows do not. Use the disk's spelling, or another name.",
    ])
    const folder = CSV_PLAN.replace('`src/export.ts` (new)', '`Src/export.ts` (new)')
    expect(problems({ plan: folder, spelled: new Map([['Src/export.ts', 'src']]) }, 2)).toEqual([
      "T1: the plan has `Src` where the disk has `src`. Git tells the two apart; macOS and Windows do not. Use the disk's spelling, or another name.",
    ])
  })

  // L-002: two requirements that each waited for the other.
  test('3: tasks that wait for each other are a loop', () => {
    const plan = `${CSV_PLAN}\n### T2: Second\n- **Depends on:** T1\n`.replace('- **Depends on:** none', '- **Depends on:** T2')
    expect(problems({ plan }, 3)).toEqual(['Loop: T1 → T2 → T1.'])
  })

  test('3: two tasks may change one file only in a set order', () => {
    const second = '\n### T2: Also export totals\n- **Files:** `src/export.ts`\n- **Depends on:** none\n'
    expect(problems({ plan: `${CSV_PLAN}${second}` }, 3)).toEqual([
      'T1 and T2 both change `src/export.ts` with no order between them. Make one depend on the other.',
    ])
    expect(problems({ plan: `${CSV_PLAN}${second.replace('none', 'T1')}` }, 3)).toEqual([])
  })

  // L-003 and L-004: a new plan answers for every earlier decision, and an ID means one thing.
  test('4: the plan answers for every earlier decision and learning', () => {
    const sources = [{ id: 'DEC-001', what: 'Dates are stored in UTC' }]
    expect(problems({ sources }, 4)).toEqual(['plan.md has no "Checked against" table. It has to cover: DEC-001.'])
    const table = '## Checked against\n\n| Source | Overlap | Conflict? | Resolution |\n| --- | --- | --- | --- |\n| DEC-001 | order dates | no | |\n'
    expect(problems({ sources, plan: `${CSV_PLAN}\n${table}` }, 4)).toEqual([])
    expect(problems({ duplicateDecisions: ['DEC-002'] }, 4)).toEqual(['DEC-002 is used for two different decisions. Give one of them a new number.'])
  })

  // L-006: "ready" while waiting for a person.
  test('5: an open question that blocks work holds up the plan', () => {
    const plan = CSV_PLAN.replace('## Tasks', '- **OQ-1** Which separator? (Blocking: T1)\n\n## Tasks')
    expect(problems({ plan }, 5)).toEqual(['OQ-1 is still open and blocks T1.'])
    expect(problems({ plan: plan.replace('**OQ-1**', '[x] **OQ-1**') }, 5)).toEqual([])
  })

  test('5: a person still has to do something first', () => {
    const plan = CSV_PLAN.replace('## Needs a person\nnone', '## Needs a person\n- [ ] Legal agrees to the column names')
    expect(problems({ plan }, 5)).toEqual(['Still waiting on a person: Legal agrees to the column names'])
  })

  // L-005: work that was already done.
  test('6: a file marked new must not be there yet', () => {
    expect(problems({ existing: new Set(['src/export.ts']) }, 6)).toEqual(['T1: `src/export.ts` is marked (new) but it is already there.'])
    expect(problems({ existing: new Set(['src/export.ts']), ours: new Set(['src/export.ts']) }, 6)).toEqual([])
  })

  // L-001: passing tests are not a working product.
  test('7: the final check runs the real thing, not the tests again', () => {
    const plan = CSV_PLAN.replace('`node scripts/export-sample.js`', '`npm test`')
    expect(problems({ plan }, 7)).toEqual([
      '"Real-world proof" only repeats the tests. Run what the user gets: the built app, the command, the generated file.',
    ])
  })

  test('a waived check counts as passed and keeps its problems on show', () => {
    const results = readiness(input({ sources: [{ id: 'DEC-001', what: 'x' }] }), new Set(['4']))
    expect(results[3]).toMatchObject({ id: 4, ok: true, waived: true })
    expect(results[3]?.problems).toHaveLength(1)
  })
})
