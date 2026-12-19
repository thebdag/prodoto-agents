// What a person and Claude read about a stopped build: the status, the refusal and the panel.

import type { On } from 'claude-code'
import { expect, test, type Engine } from 'claude-code/testing'

import { CSV_PLAN, fakeProject, GATED, ROOT, type Fake } from './support'

const PLAN = 'docs/aisdlc/csv-export/plan.md'
const command = (name: string, args: string) => ({ command: `prodoto:${name}`, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const
const STOP = 'work stopped: The orders API needs a key (needs a new risk decision).'

/** A plan that was approved, then a surprise during the build that needs a new decision. */
async function stopped($: Engine, on: On): Promise<Fake> {
  const fake = fakeProject(on, { files: { '.prodoto.json': GATED, [PLAN]: CSV_PLAN }, answer: () => 'Approve' })
  await $.command.run(command('approve', 'plan csv-export'))
  await fake.clock.advance(60_000)
  const report = { feature: 'csv-export', task: 'T1', what: 'The orders API needs a key', needs: 'new risk decision' }
  await $.tool.run({ tool: 'mcp__prodoto__surprise', tool_use_id: 'toolu_1', ...report })
  return fake
}

const PANE = {
  plugin: 'prodoto',
  component: 'Pane',
  requestId: 'prodoto',
  props: { title: 'Prodoto', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('the person is told at once, in whole sentences', async ($, on) => {
  const fake = await stopped($, on)
  expect(fake.toasts).toEqual(['Surprise: The orders API needs a key. Work has stopped.'])
})

test('the panel says why work stopped in one sentence', async ($, on) => {
  await stopped($, on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'Work has stopped' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^Work stopped:/ }))?.text).toBe(`W${STOP.slice(1)}`)
    await ui.unmount()
  }
})

test('the status says why the code is locked in one sentence', async ($, on) => {
  await stopped($, on)
  const said = (await $.command.run(command('status', 'csv-export'))).text ?? ''
  expect(said).toContain(`Code is locked: ${STOP}\n`)
  expect(said).not.toContain('..')
})

test('a refused edit says why in one sentence', async ($, on) => {
  await stopped($, on)
  const said = await $.tool.check({ tool: 'Edit', input: { file_path: `${ROOT}/src/export.ts`, old_string: 'a', new_string: 'b' } })
  expect(said.decision).toBe('deny')
  expect(said.reason).toContain(`"csv-export": ${STOP} Run /prodoto:next`)
  expect(said.reason).not.toContain('..')
})
