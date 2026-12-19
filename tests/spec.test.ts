import { describe, expect, test } from 'claude-code/testing'

import { lintRequirements, lintSpec, requirements } from '../hooks/spec'

const lint = (text: string) => lintRequirements(requirements(text))

describe('requirements', () => {
  test('reads each requirement with the acceptance criteria under it', () => {
    const text = [
      '- **REQ-001** [MUST]: The page MUST show the total.',
      '  - *Acceptance Criteria*: Given two orders of 5 EUR,',
      '    then the total reads 10 EUR.',
      '  - *Notes*: not part of it',
      '- ~~**REQ-002**~~ [WITHDRAWN]: was replaced.',
    ].join('\n')
    expect(requirements(text)).toEqual([
      { id: 'REQ-001', line: 1, statement: ' [MUST]: The page MUST show the total.', acceptance: 'Given two orders of 5 EUR, then the total reads 10 EUR.', isWithdrawn: false },
      { id: 'REQ-002', line: 5, statement: '~~ [WITHDRAWN]: was replaced.', acceptance: '', isWithdrawn: true },
    ])
  })

  test('skips requirements inside comments', () => {
    expect(requirements('<!-- - **REQ-009** [MUST]: example -->')).toEqual([])
  })
})

describe('lintRequirements', () => {
  test('a rule says MUST, SHOULD or MAY in capitals', () => {
    expect(lint('- **REQ-001** [MUST]: The page shows the total.')).toEqual(['REQ-001 has no MUST, SHOULD or MAY in capitals in its sentence.'])
    expect(lint('- **REQ-001** [MUST]: The page MUST show it and should be fast.')).toEqual([
      'REQ-001 uses "should" in lower case. Use capitals if it is a rule, or other words if it is not.',
    ])
  })

  test('words nobody can test are named', () => {
    expect(lint('- **REQ-001** [MUST]: It MUST load as fast as possible, with filters etc.')).toEqual([
      'REQ-001 says "as fast as possible", "etc.", which nobody can test.',
    ])
  })

  test('an ID is never used twice, also not after it was withdrawn', () => {
    const text = '- ~~**REQ-001**~~ [WITHDRAWN]: old.\n- **REQ-001** [MUST]: It MUST work.'
    expect(lint(text)).toEqual(['REQ-001 is used twice (lines 1 and 2). An ID is never reused, even after it is withdrawn.'])
  })

  test('a word in backticks is code, not a rule', () => {
    expect(lint('- **REQ-001** [MUST]: The flag `--may-fail` MUST be off.')).toEqual([])
  })
})

describe('lintSpec', () => {
  test('a full PRD has the standard paragraph, every section and both kinds of requirement', () => {
    const found = lintSpec('# Spec\n\n## Functional Requirements\n- **REQ-001** [MUST]: It MUST work.\n')
    expect(found).toContain('spec.md lacks the standard paragraph that says what MUST, SHOULD and MAY mean (BCP 14).')
    expect(found).toContain('spec.md has no "Non-Goals" section.')
    expect(found).toContain('spec.md has no non-functional requirement (REQ-NFR-001), such as speed or privacy.')
    expect(found).not.toContain('spec.md has no "Functional Requirements" section.')
  })
})
