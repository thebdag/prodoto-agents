import { describe, expect, test } from 'claude-code/testing'

import { canonical, fields, frontmatter, isBlank, section, sentence, sha256, short, tableRows, unfinished, withoutComments } from '../hooks/text'

describe('unfinished', () => {
  test('finds placeholders and template slots, but not inside code', () => {
    expect(unfinished('Decide this TODO')).toBe('TODO')
    expect(unfinished('Who pays? ???')).toBe('???')
    expect(unfinished('The [Actor/Subsystem] MUST act')).toBe('[Actor/Subsystem]')
    expect(unfinished('Run `grep TODO src` first')).toBe('')
    expect(unfinished('a todo list, and a [link](x.md)')).toBe('')
  })

  test('isBlank sees dashes, bars and emphasis as nothing', () => {
    expect(isBlank(' - | — **  ')).toBe(true)
    expect(isBlank('none')).toBe(false)
  })
})

describe('sentence', () => {
  test('ends a text with one full stop, however many it had', () => {
    expect(sentence('nobody has approved the plan yet')).toBe('nobody has approved the plan yet.')
    expect(sentence('work stopped: a key is needed (needs a new risk decision).')).toBe('work stopped: a key is needed (needs a new risk decision).')
    expect(sentence('two stops..')).toBe('two stops.')
    expect(sentence('spaces after it.  \n')).toBe('spaces after it.')
    expect(sentence('ends in code `npm test`')).toBe('ends in code `npm test`.')
  })

  test('keeps a question mark, an exclamation mark or an ellipsis', () => {
    expect(sentence('is the key needed?')).toBe('is the key needed?')
    expect(sentence('stop!')).toBe('stop!')
    expect(sentence('and more…')).toBe('and more…')
  })

  test('leaves nothing as nothing', () => {
    expect(sentence('')).toBe('')
    expect(sentence(' . ')).toBe('')
  })
})

describe('reading Markdown', () => {
  test('frontmatter reads key: value lines, quotes taken off', () => {
    expect(frontmatter('\uFEFF---\nSize: "small"\nfeature: csv\n---\n# Plan')).toEqual({ size: 'small', feature: 'csv' })
    expect(frontmatter('# No frontmatter')).toEqual({})
  })

  test('section ends at the next heading of its level, and a # in a code block is no heading', () => {
    const text = ['## Tasks', '### T1', '```sh', '# a comment', '```', '## Risks', 'none'].join('\n')
    expect(section(text, /^Tasks$/)).toBe(['### T1', '```sh', ' # a comment', '```'].join('\n'))
    expect(section(text, /^Missing$/)).toBeUndefined()
  })

  test('withoutComments drops HTML comments', () => {
    expect(withoutComments('a <!-- hidden\nlines --> b')).toBe('a  b')
  })

  test('fields reads bold bullets with the lines that follow them', () => {
    const text = '- **Do:**\n  1. First\n  2. Second\n- **Check:** `npm test`'
    expect(fields(text, ['do', 'check'])).toEqual({ do: '1. First\n  2. Second', check: '`npm test`' })
  })

  test('tableRows keys cells by column and keeps an escaped bar', () => {
    const text = '| Source | Overlap |\n| :--- | --- |\n| DEC-001 | a \\| b |'
    expect(tableRows(text)).toEqual([{ source: 'DEC-001', overlap: 'a \\| b' }])
  })
})

describe('fingerprints', () => {
  // L-007: a result counts only for the text it was about, so the fingerprint has to be steady.
  test('ticking a box, line endings and a formatter tidying the file change nothing', () => {
    const plan = '# Plan\n\n- [ ] Do _this_\n* Then __that__\n\n| A | B |\n|---|---|\n| 1 | 2 |\n'
    const tidied = '\uFEFF# Plan\r\n- [x] Do *this*\r\n- Then **that**\r\n|A|B|\r\n| :-- | --: |\r\n|  1 |  2  |\r\n'
    expect(canonical(tidied)).toBe(canonical(plan))
    expect(canonical(plan.replace('this', 'other'))).not.toBe(canonical(plan))
  })

  test('sha256 and short', async () => {
    const hash = await sha256('abc')
    expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(short(hash)).toBe('ba7816bf8f01')
  })
})
