// A stop: a command that changes a file the plan does not name ends the build until a person looks at it.

import { expect, test } from 'claude-code/testing'

import { CSV_PLAN, fakeProject, GATED, ROOT } from './support'

const PLAN = 'docs/aisdlc/csv-export/plan.md'
const STATUS = 'git status --porcelain=v1 -z --untracked-files=all --no-renames -- .'
const approve = { command: 'prodoto:approve', args: 'plan csv-export', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const

test('a command that changes a file the plan does not name stops the build', async ($, on) => {
  const git: Record<string, string> = { [STATUS]: '', 'git rev-parse --show-prefix': '\n', 'git rev-parse -q --verify HEAD': `${'a'.repeat(64)}\n` }
  const fake = fakeProject(on, {
    files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN },
    answer: () => 'Approve',
    git,
    bash: () => {
      git[STATUS] = '?? src/other.ts\0'
      return { isError: false, text: '' }
    },
  })
  await $.command.run(approve)
  // The stop has to come later than the approval.
  await fake.clock.advance(60_000)
  const ran = await $.tool.call({ tool: 'Bash', command: 'node scripts/gen.js', tool_use_id: 'toolu_1' })
  expect(JSON.stringify(ran.context)).toContain('stopped the build')
  expect(fake.toasts.length).toBeGreaterThan(0)
  const said = await $.tool.check({ tool: 'Edit', input: { file_path: `${ROOT}/src/export.ts`, old_string: 'a', new_string: 'b' } })
  expect(said.decision).toBe('deny')
  expect(said.reason).toContain('work stopped')
})
