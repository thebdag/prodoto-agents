// Reading requirements, and the PRD lint (RFC 2119 and RFC 8174 wording rules).

import { squash, unfinished, withoutComments } from './text'

export type Requirement = { id: string; line: number; statement: string; acceptance: string; isWithdrawn: boolean }

const KEYWORD =
  /\b(?:MUST NOT|SHALL NOT|SHOULD NOT|NOT RECOMMENDED|MUST|REQUIRED|SHALL|SHOULD|RECOMMENDED|MAY|OPTIONAL)\b/
const LOWERCASE_KEYWORD = /\b(?:must|shall|should|may|required|optional)\b/g
const VAGUE = /\b(?:etc\.|and so on|as fast as possible|as soon as possible|as appropriate)/gi

const SECTIONS: [string, RegExp][] = [
  ['Normative Language', /^#{1,3}\s+.*(?:Normative Language|RFC\s*2119)/im],
  ['Executive Summary or Problem Statement', /^#{1,3}\s+.*(?:Executive Summary|Problem Statement)/im],
  ['Goals & Success Metrics', /^#{1,3}\s+.*(?:(?<!Non-)Goals|Success Metrics)/im],
  ['Non-Goals', /^#{1,3}\s+.*(?:Non-Goals|Out of Scope)/im],
  ['Functional Requirements', /^#{1,3}\s+.*(?<!Non-)Functional Requirements/im],
  ['Non-Functional Requirements', /^#{1,3}\s+.*Non-Functional Requirements/im],
  ['Edge Cases & Failure Modes', /^#{1,3}\s+.*(?:Edge Cases|Failure Modes|Recovery)/im],
  ['Rollout & Verification', /^#{1,3}\s+.*(?:Rollout|Verification|Traceability)/im],
]

const BOILERPLATE = ['RFC2119', 'RFC8174', 'when, and only when, they appear in all capitals']

/** Every `- **REQ-…**` bullet with the acceptance criteria written under it. */
export function requirements(text: string): Requirement[] {
  const found: Requirement[] = []
  let open: Requirement | undefined
  let isAcceptance = false
  const lines = withoutComments(text).split(/\r?\n/)
  lines.forEach((line, at) => {
    const start = /^\s*[-*]\s+(?:~~)?\*\*(REQ-[A-Z0-9-]+)\*\*(.*)$/.exec(line)
    if (start?.[1]) {
      const statement = start[2] ?? ''
      open = {
        id: start[1],
        line: at + 1,
        statement,
        acceptance: '',
        isWithdrawn: /\[WITHDRAWN\]/i.test(statement),
      }
      found.push(open)
      isAcceptance = false
      return
    }
    if (!open) return
    if (/^#{1,6}\s/.test(line) || /^\S/.test(line)) {
      open = undefined
      return
    }
    const label = /^\s+[-*]\s+(?:\*{1,2}|_{1,2})([^*_]+?):?(?:\*{1,2}|_{1,2}):?\s*(.*)$/.exec(line) ?? /^\s+[-*]\s+(acceptance criteri\w+):\s*(.*)$/i.exec(line)
    if (label) {
      isAcceptance = /acceptance criteri/i.test(label[1] ?? '')
      if (isAcceptance) open.acceptance += ` ${label[2] ?? ''}`
    } else if (isAcceptance) {
      open.acceptance += ` ${line.trim()}`
    }
  })
  for (const one of found) one.acceptance = squash(one.acceptance)
  return found
}

/** What is wrong with each requirement's wording, whichever file it is in. */
export function lintRequirements(list: Requirement[]): string[] {
  const problems: string[] = []
  const seen = new Map<string, number>()
  for (const one of list) {
    const before = seen.get(one.id)
    if (before !== undefined) {
      problems.push(`${one.id} is used twice (lines ${before} and ${one.line}). An ID is never reused, even after it is withdrawn.`)
    }
    seen.set(one.id, one.line)
    if (one.isWithdrawn) continue
    const sentence = one.statement.replace(/^\s*\[[A-Z ]+\]/, '')
    const prose = sentence.replace(/`[^`]*`/g, ' ')
    if (!KEYWORD.test(prose)) problems.push(`${one.id} has no MUST, SHOULD or MAY in capitals in its sentence.`)
    const lower = [...new Set(prose.match(LOWERCASE_KEYWORD) ?? [])]
    if (lower.length > 0) {
      problems.push(`${one.id} uses "${lower.join('", "')}" in lower case. Use capitals if it is a rule, or other words if it is not.`)
    }
    const vague = [...new Set((prose.match(VAGUE) ?? []).map(word => word.toLowerCase()))]
    if (vague.length > 0) problems.push(`${one.id} says "${vague.join('", "')}", which nobody can test.`)
    const slot = unfinished(sentence)
    if (slot) problems.push(`${one.id} still has "${slot}" in it.`)
  }
  return problems
}

/** The whole-document rules a full PRD keeps. A small change has no PRD, so it skips these. */
export function lintSpec(text: string): string[] {
  const problems: string[] = []
  const packed = text.replaceAll('RFC 2119', 'RFC2119').replaceAll('RFC 8174', 'RFC8174')
  if (BOILERPLATE.some(part => !packed.includes(part))) {
    problems.push('spec.md lacks the standard paragraph that says what MUST, SHOULD and MAY mean (BCP 14).')
  }
  for (const [name, pattern] of SECTIONS) {
    if (!pattern.test(text)) problems.push(`spec.md has no "${name}" section.`)
  }
  const ids = requirements(text).filter(one => !one.isWithdrawn).map(one => one.id)
  if (ids.length > 0 && !ids.some(id => !id.includes('NFR') && !id.includes('ERR'))) {
    problems.push('spec.md has no functional requirement.')
  }
  if (ids.length > 0 && !ids.some(id => id.includes('NFR'))) {
    problems.push('spec.md has no non-functional requirement (REQ-NFR-001), such as speed or privacy.')
  }
  return problems
}
