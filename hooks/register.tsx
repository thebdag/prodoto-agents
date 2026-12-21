import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { NO_PROJECT, gateFingerprint, readDocs, snapshotOf } from './feature'
import { isPlainRead, judge, sessionProject, WRITES } from './gate'
import { lookAfter, lookBefore } from './evidence'
import { draw } from './panel'
import { approve, check, learn, status, surprise, waive } from './people'
import { changeLedger, featureNames } from './project'

const PANE = 'prodoto'
const snapshot = atom({ plugin: 'prodoto', key: 'snapshot' } as const, NO_PROJECT, { shape: 'snapshot-1' })

/** Which agent type runs in each loop, so a reviewer can be held to reading. */
const agentTypes = new Map<string, string>()

async function refresh($: EngineInterface): Promise<void> {
  const now = await snapshotOf($, await sessionProject($))
  await update($, snapshot, () => now)
}

async function agentType($: EngineInterface, id: string | undefined): Promise<string> {
  if (id === undefined) return ''
  const known = agentTypes.get(id)
  if (known !== undefined) return known
  const type = (await $.agent.list()).find(one => one.id === id)?.type ?? ''
  if (type) agentTypes.set(id, type)
  return type
}

function word(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const project = await sessionProject($)
    const isDeferred = project === undefined
    await $.tool.register({
      name: 'check',
      description:
        'Shows where a Prodoto feature stands: its stage, the seven readiness checks with what is missing, reviews, recorded check results, the fingerprints a review has to carry, and the next step. Changes nothing.',
      inputSchema: {
        type: 'object',
        properties: { feature: { type: 'string', description: 'Folder name of the feature. Left out, the one worked on last.' } },
        additionalProperties: false,
      },
      isDeferred,
    })
    await $.tool.register({
      name: 'surprise',
      description:
        'Reports something the approved plan did not expect, during a Prodoto build. The person is told at once. Use it for every surprise. With "needs" other than "nothing", the build stops until a person approves the changed plan.',
      inputSchema: {
        type: 'object',
        properties: {
          feature: { type: 'string', description: 'Folder name of the feature.' },
          task: { type: 'string', description: 'The task it came up in, such as T2.' },
          what: { type: 'string', description: 'What was found, in one plain sentence.' },
          needs: { type: 'string', enum: ['nothing', 'new file', 'new requirement', 'new risk decision'], description: 'What the plan would need to take in.' },
        },
        required: ['what', 'needs'],
        additionalProperties: false,
      },
      isDeferred,
    })
    await $.tool.register({
      name: 'learn',
      description:
        'Proposes one learning for the project: something a build or an incident showed that an earlier step should have caught. The person is asked, and it is written to LEARNINGS.md only if they agree.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'The learning in a few words.' },
          missed: { type: 'string', description: 'What was missed, as a fact.' },
          step: { type: 'string', description: 'The stage or readiness check that should have caught it.' },
          why: { type: 'string', description: 'Why it was missed.' },
          apply: { type: 'string', description: 'What every later plan does differently.' },
        },
        required: ['title', 'missed', 'step', 'why', 'apply'],
        additionalProperties: false,
      },
      isDeferred,
    })
    if (project) {
      await refresh($)
      if (e.isInteractive) void $.ui.open({ id: PANE, title: 'Prodoto' })
    }
    return started
  })

  // ------------------------------------------------------------ the lock

  on('tool.check', async ($, e, next) => {
    if (e.tool.startsWith('mcp__prodoto__')) return { decision: 'allow' }
    const reason = await judge($, { tool: e.tool, input: e.input, isReadOnly: e.isReadOnly === true, agent: await agentType($, e.agentId) })
    return reason === '' ? next(e) : { decision: 'deny', reason }
  }).catch(async ($, e, next) => {
    // Something broke while judging. In a project with gates that means no; elsewhere the lock has no say.
    // When even the project cannot be found, it means no too: a handler that throws is skipped, which would let the call run.
    const project = await sessionProject($).catch(() => 'unknown' as const)
    if (isPlainRead({ input: e.input, isReadOnly: e.isReadOnly === true }) || (project !== 'unknown' && !project?.config.gates)) return next(e)
    return { decision: 'deny', reason: 'Prodoto could not judge this call, so it was refused. Tell the person, and say what you were trying to run.' }
  })

  on('tool.call', async ($, e, next) => {
    const call: Record<string, unknown> = { ...e }
    const command = word(call['command'])
    const isEditor = e.tool.startsWith('mcp__') && !e.tool.startsWith('mcp__prodoto__') && WRITES.test(e.tool)
    const before = command !== '' || isEditor ? await lookBefore($) : undefined
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    if (before && ran.isReadOnly !== true) {
      const notes = await lookAfter($, before, command, { isError: ran.isError === true, text: ran.text ?? '', result: ran.result })
      await refresh($)
      if (notes.length > 0) return { ...ran, context: [...(ran.context ?? []), ...notes] }
      return ran
    }
    if (/^(?:Edit|Write|MultiEdit|NotebookEdit)$/.test(e.tool) && ran.isError !== true && (await sessionProject($))) await refresh($)
    return ran
  })

  // ------------------------------------------------------------ reviewers

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.agentId !== undefined) agentTypes.set(started.agentId, e.subagentType)
    const agent = /^prodoto:(advocate|adversary|reconciler)$/.exec(e.subagentType)?.[1]
    const feature = /^\s*Feature:\s*`?([^\s`]+)/im.exec(e.prompt)?.[1]
    const gate = /^\s*Gate:\s*`?(intent|spec|plan|code)\b/im.exec(e.prompt)?.[1]?.toLowerCase()
    if (started.deny !== undefined || !agent || !feature || !gate) return started
    const project = await sessionProject($)
    if (!project || !(await featureNames($, project)).includes(feature)) return started
    const fingerprint = await gateFingerprint($, project, await readDocs($, project, feature), gate)
    const at = new Date(await $.clock.now()).toISOString()
    await changeLedger($, project, feature, old => ({ ...old, agents: [...old.agents, { agent, gate, fingerprint, at }] }))
    return started
  })

  // ------------------------------------------------------------ the tools

  on('tool.run', { tool: 'mcp__prodoto__check' }, async ($, e) => {
    const project = await sessionProject($)
    const text = await check($, project, word(e['feature']) || undefined)
    await refresh($)
    return { result: text }
  })

  on('tool.run', { tool: 'mcp__prodoto__surprise' }, async ($, e) => {
    const project = await sessionProject($)
    const text = await surprise($, project, {
      feature: word(e['feature']) || undefined,
      task: word(e['task']),
      what: word(e['what']),
      needs: word(e['needs']) || 'new risk decision',
    })
    await refresh($)
    return { result: text }
  })

  on('tool.run', { tool: 'mcp__prodoto__learn' }, async ($, e) => {
    const one = { title: word(e['title']), missed: word(e['missed']), step: word(e['step']), why: word(e['why']), apply: word(e['apply']) }
    return { result: await learn($, await sessionProject($), one) }
  })

  // ------------------------------------------------------------ the person's commands

  on('command.run', { command: 'prodoto:approve' }, async ($, e) => {
    const text = await approve($, await sessionProject($), e.args)
    await refresh($)
    return { text }
  })

  on('command.run', { command: 'prodoto:waive' }, async ($, e) => {
    const text = await waive($, await sessionProject($), e.args)
    await refresh($)
    return { text }
  })

  on('command.run', { command: 'prodoto:status' }, async ($, e) => {
    const project = await sessionProject($)
    await refresh($)
    void $.ui.open({ id: PANE, title: 'Prodoto' })
    return { text: await status($, project, e.args) }
  })

  // ------------------------------------------------------------ the panel

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && (await sessionProject($))) await refresh($)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => draw($, e, await read($, snapshot)))
}
