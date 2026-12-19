// The panel beside the chat, drawn through the engine on the surfaces that show panes.

import { expect, test } from 'claude-code/testing'

import { CSV_PLAN, fakeProject, GATED, ROOT } from './support'

const PANE = {
  plugin: 'prodoto',
  component: 'Pane',
  requestId: 'prodoto',
  props: { title: 'Prodoto', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('the panel shows the feature, why the code is locked and how ready the plan is', async ($, on) => {
  const without = CSV_PLAN.replace('## Needs a person\nnone\n', '')
  fakeProject(on, { files: { '.prodoto.json': GATED, 'docs/aisdlc/csv-export/plan.md': without } })
  on('tool.register', (_, e) => ({ value: { tool: `mcp__prodoto__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'Export orders to CSV' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Code is locked' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Nobody has approved the plan yet.' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /No open question or person blocks the work/ })).toBeDefined()
    await ui.unmount()
  }
})

test('outside a Prodoto project, the panel says how to set it up', async ($, on) => {
  fakeProject(on, { files: {} })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /setup/ }))?.text).toBe('Type /prodoto:setup to choose where the records live and whether to turn the gates on.')
  await ui.unmount()
})
