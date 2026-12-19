// The status panel beside the chat. It only shows; nothing in it can be pressed.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { FeatureView, Snapshot } from '../types'
import { sentence } from './text'

// Mid tones that read on a light and on a dark background: a drawing is an
// image, so it cannot follow the theme the way text does.
const GREEN = '#2da44e'
const BLUE = '#3b82f6'
const AMBER = '#d4881c'
const GREY = '#8b949e'
const TRACK = '#8b949e40'

const STAGES: [FeatureView['stage'], string][] = [
  ['intent', 'Intent'],
  ['prd', 'PRD'],
  ['plan', 'Plan'],
  ['build', 'Build'],
  ['verify', 'Verify'],
  ['ship', 'Ship'],
]

const SIZE_NAME: Record<FeatureView['size'], string> = { small: 'Small', standard: 'Standard', 'high-risk': 'High risk' }

function stageIndex(view: FeatureView): number {
  return view.stage === 'done' ? STAGES.length : STAGES.findIndex(([stage]) => stage === view.stage)
}

const FONT = 'font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"'

/** Six joined segments: done in green, the current one in blue with a dot over it. */
export function railSvg(view: FeatureView): string {
  const at = stageIndex(view)
  const width = 360
  const gap = 5
  const each = (width - gap * (STAGES.length - 1)) / STAGES.length
  const parts = STAGES.map(([, name], index) => {
    const x = index * (each + gap)
    const isNow = index === at
    const colour = index < at ? GREEN : isNow ? (view.stops.length > 0 ? AMBER : BLUE) : TRACK
    const label = index < at ? GREEN : isNow ? colour : GREY
    return (
      `<rect x="${x.toFixed(1)}" y="4" width="${each.toFixed(1)}" height="7" rx="3.5" fill="${colour}"/>` +
      (isNow ? `<circle cx="${(x + each / 2).toFixed(1)}" cy="7.5" r="6" fill="${colour}"/><circle cx="${(x + each / 2).toFixed(1)}" cy="7.5" r="2.4" fill="#fff"/>` : '') +
      `<text x="${(x + each / 2).toFixed(1)}" y="28" text-anchor="middle" font-size="11.5" ${FONT} font-weight="${isNow ? 700 : 500}" fill="${label}">${name}</text>`
    )
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 34">${parts.join('')}</svg>`
}

type Ring = { colours: string[]; count: string; label: string; isFull: boolean }

/** What the ring counts: the readiness checks, then the tasks, then the check results on the final code. */
export function ringOf(view: FeatureView): Ring {
  const of = (marks: boolean[], label: string, colour: string): Ring => {
    const done = marks.filter(Boolean).length
    return { colours: marks.map(isDone => (isDone ? GREEN : colour)), count: `${done}/${marks.length}`, label, isFull: done === marks.length }
  }
  if (view.stage === 'build' && view.tasks.length > 0) return of(view.tasks.map(task => task.isProven), 'tasks done', TRACK)
  if (view.stage === 'verify' && view.proofs.length > 0) return of(view.proofs.map(one => one.state === 'passed'), 'checks passed on this code', TRACK)
  const ring = of(view.checks.map(check => check.ok), 'ready', AMBER)
  return { ...ring, colours: view.checks.map((check, at) => (check.waived ? GREY : (ring.colours[at] ?? GREY))) }
}

/** One arc for each thing counted, with the count in the middle. */
export function ringSvg(ring: Ring): string {
  const radius = 34
  const around = 2 * Math.PI * radius
  const parts = ring.colours.length
  const gap = parts > 1 ? Math.min(7, around / parts / 2) : 0
  const each = around / parts - gap
  const width = parts > 12 ? 6 : 8
  const arcs = ring.colours.map((colour, index) => {
    const turn = (360 / parts) * index - 90
    return `<circle cx="44" cy="44" r="${radius}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="${parts > 12 ? 'butt' : 'round'}" stroke-dasharray="${each.toFixed(2)} ${(around - each).toFixed(2)}" transform="rotate(${turn.toFixed(2)} 44 44)"/>`
  })
  const colour = ring.isFull ? GREEN : ring.colours.includes(AMBER) ? AMBER : BLUE
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88">${arcs.join('')}` +
    `<text x="44" y="51" text-anchor="middle" font-size="${ring.count.length > 4 ? 17 : 21}" font-weight="700" ${FONT} fill="${colour}">${ring.count}</text></svg>`
  )
}

/** Claims proven against problems found, the fixed ones drawn solid. */
export function reviewSvg(proven: number, found: number, fixed: number): string {
  const width = 360
  const all = Math.max(1, proven + found)
  const green = (width * proven) / all
  const solid = (width * Math.min(fixed, found)) / all
  const open = Math.max(0, width - green - solid)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 10"><defs><clipPath id="r"><rect width="${width}" height="10" rx="5"/></clipPath></defs>` +
    `<g clip-path="url(#r)"><rect width="${green.toFixed(1)}" height="10" fill="${GREEN}"/>` +
    `<rect x="${green.toFixed(1)}" width="${solid.toFixed(1)}" height="10" fill="${BLUE}"/>` +
    `<rect x="${(green + solid).toFixed(1)}" width="${open.toFixed(1)}" height="10" fill="${found > fixed ? AMBER : TRACK}"/></g></svg>`
  )
}

function bar(filled: number, all: number, width: number): string {
  const cells = Math.round((width * filled) / Math.max(1, all))
  return '█'.repeat(cells) + '░'.repeat(Math.max(0, width - cells))
}

export function draw($: EngineInterface, e: RenderInput<'Pane'>, now: Snapshot) {
  const table = $.ui.resolve(e)
  const { Box, Text } = table
  const Svg = 'Svg' in table ? table.Svg : undefined
  const view = now.feature

  if (!now.isProject) {
    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Text weight="semibold">Prodoto is not set up here</Text>
        <Text dimColor>Type /prodoto:setup to choose where the records live and whether to turn the gates on.</Text>
      </Box>
    )
  }
  if (!view) {
    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Text weight="semibold">{now.isGated ? 'Code is locked' : 'Gates are off'}</Text>
        {now.problem !== '' && <Text color="warning">{now.problem}</Text>}
        <Text dimColor>No feature yet. Type /prodoto:next and say what you want.</Text>
      </Box>
    )
  }

  const at = stageIndex(view)
  const ring = ringOf(view)
  const areAllReady = view.checks.every(check => check.ok)
  const proven = view.reviews.reduce((sum, one) => sum + one.proven, 0)
  const found = view.reviews.reduce((sum, one) => sum + one.found, 0)
  const fixed = view.reviews.reduce((sum, one) => sum + one.fixed, 0)
  const isOpen = !view.isLocked
  const reason = sentence(view.lockReason)
  const isBuilding = !['intent', 'prd', 'plan'].includes(view.stage)
  const state = !now.isGated ? 'Gates are off' : isOpen ? 'Code is open' : view.stage === 'done' ? 'Merged' : view.stage === 'ship' ? 'Release approved' : 'Code is locked'
  const lock = (
    <Box flexDirection="column" flexShrink={1}>
      <Text weight="bold" size="heading" color={view.stops.length > 0 ? 'warning' : isOpen || view.stage === 'ship' || view.stage === 'done' ? 'success' : 'text'}>
        {view.stops.length > 0 ? 'Work has stopped' : state}
      </Text>
      <Text dimColor>{isOpen ? 'Only for the files the plan names.' : `${reason.charAt(0).toUpperCase()}${reason.slice(1)}`}</Text>
    </Box>
  )

  return (
    <Box flexDirection="column" gap={1} padding={1}>
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text weight="bold" size="title" wrap="truncate-end">
          {view.title}
        </Text>
        <Text color={view.size === 'high-risk' ? 'warning' : 'suggestion'} weight="semibold">
          {SIZE_NAME[view.size]}
        </Text>
      </Box>

      {Svg ? (
        <Svg source={railSvg(view)} alt={`Stage: ${STAGES[at]?.[1] ?? 'Merged'}`} />
      ) : (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          {STAGES.map(([, name], index) => (
            <Text color={index < at ? 'success' : index === at ? 'suggestion' : 'inactive'} weight={index === at ? 'bold' : 'regular'}>
              {index < at ? '●' : index === at ? '◉' : '○'} {name}
            </Text>
          ))}
        </Box>
      )}

      {Svg ? (
        <Box flexDirection="row" gap={2} alignItems="center">
          <Svg source={ringSvg(ring)} width={88} height={88} alt={`${ring.count} ${ring.label}`} />
          {lock}
        </Box>
      ) : (
        <Box flexDirection="column">
          {lock}
          <Text color={ring.isFull ? 'success' : ring.colours.includes(AMBER) ? 'warning' : 'suggestion'}>
            {bar(ring.colours.filter(colour => colour === GREEN || colour === GREY).length, ring.colours.length, 14)} {ring.count} {ring.label}
          </Text>
        </Box>
      )}

      {view.waiting !== '' && (
        <Box flexDirection="column" borderStyle="round" borderColor="warning" paddingX={1}>
          <Text weight="semibold" color="warning">
            Waiting on you
          </Text>
          <Text>{view.waiting}</Text>
        </Box>
      )}

      {isBuilding && areAllReady ? (
        <Text>
          <Text color="success">✓</Text> Ready before the build: 7 of 7{view.checks.some(check => check.waived) ? ', some waived' : ''}
        </Text>
      ) : (
        <Box flexDirection="column">
          <Text weight="semibold">Ready to build?</Text>
          {view.checks.map(check => (
            <Box flexDirection="column">
              <Text color={check.waived ? 'inactive' : check.ok ? 'success' : 'warning'}>
                {check.waived ? '~' : check.ok ? '✓' : '!'} <Text color={check.ok ? 'text' : 'warning'}>{check.title}</Text>
                {check.waived ? ' (waived)' : ''}
              </Text>
              {!check.ok && (
                <Text dimColor size="footnote" wrap="truncate-end">
                  {'  '}
                  {check.problems[0] ?? ''}
                  {check.problems.length > 1 ? ` (+${check.problems.length - 1})` : ''}
                </Text>
              )}
            </Box>
          ))}
        </Box>
      )}

      {isBuilding && view.tasks.length > 0 && (
        <Box flexDirection="column">
          <Text weight="semibold">
            Tasks {view.tasks.filter(task => task.isProven).length}/{view.tasks.length}
          </Text>
          {view.tasks.map(task => (
            <Text color={task.isProven ? 'success' : 'inactive'} wrap="truncate-end">
              {task.isProven ? '✓' : '·'} <Text color="text">{`${task.id} ${task.title}`}</Text>
            </Text>
          ))}
        </Box>
      )}

      {proven + found > 0 && (
        <Box flexDirection="column">
          <Text weight="semibold">Advocate against Adversary</Text>
          {Svg ? (
            <Svg source={reviewSvg(proven, found, fixed)} alt={`${proven} proven, ${found} found, ${fixed} fixed`} />
          ) : (
            <Text>
              <Text color="success">{bar(proven, proven + found, 20).replace(/░/g, '')}</Text>
              <Text color="warning">{bar(found, proven + found, 20).replace(/░/g, '')}</Text>
            </Text>
          )}
          <Text dimColor>
            {proven} proven · {found} found · {fixed} fixed
          </Text>
        </Box>
      )}

      {view.surprises.length > 0 && (
        <Box flexDirection="column">
          <Text weight="semibold">Surprises {view.surprises.length}</Text>
          {view.surprises.slice(-3).map(one => (
            <Text dimColor>· {one}</Text>
          ))}
        </Box>
      )}

      {now.others.length > 0 && (
        <Box flexDirection="column">
          <Text weight="semibold">Other features</Text>
          {now.others.slice(0, 8).map(one => (
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text wrap="truncate-end">{one.name}</Text>
              <Text dimColor>{one.note}</Text>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}
