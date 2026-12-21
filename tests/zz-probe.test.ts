// TEMPORARY. Prints how Claude Code's engine spells paths on the system the tests run on,
// to find out why the tests that use fakeProject fail on Windows. It fails on purpose, on
// every system, so the runner prints what was seen. Removed before the pull request is ready.

import { expect, mock, test } from 'claude-code/testing'

test('probe: how paths are spelled on this system', async ($, on) => {
  const seen: string[] = []
  const say = (what: string, value: unknown) => seen.push(`${what}: ${JSON.stringify(value)}`)
  let cwd = '/work'
  let files: Record<string, string> = {}
  const missing = (path: string) => ({ deny: `ENOENT: no such file or directory, '${path}'` })

  mock.store(on)
  mock.clock(on, { now: 0 })
  on('session.start', (_, e) => {
    say('  session.start got cwd', e.cwd)
    return { cwd: e.cwd }
  })
  on('session.cwd', () => ({ value: cwd }))
  on('session.root', () => ({ value: cwd }))
  on('fs.read', (_, e) => {
    const text = files[e.path]
    say(text === undefined ? '  fs.read got (not there)' : '  fs.read got (found)', e.path)
    return text === undefined ? missing(e.path) : { value: text }
  })
  on('fs.exists', (_, e) => {
    say('  fs.exists got', e.path)
    return { value: false }
  })
  on('fs.stat', (_, e) => {
    say('  fs.stat got', e.path)
    return missing(e.path)
  })
  on('fs.list', (_, e) => {
    say('  fs.list got', e.path)
    return { value: [] }
  })
  on('process.run', (_, e) => {
    say('  process.run got', [e.argv.join(' '), e.init?.cwd ?? null])
    return { value: { exitCode: 128, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__prodoto__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))

  const gated = JSON.stringify({ gates: true, recordsDir: 'docs/aisdlc', testCommand: 'npm test' })
  const edit = (path: string) => ({ tool: 'Edit', input: { file_path: path, old_string: 'a', new_string: 'b' } })

  files = { '/work/.prodoto.json': gated }
  say('1. the folder is /work, the settings are at /work/.prodoto.json, an edit of /work/src/app.ts', '')
  say('decision', (await $.tool.check(edit('/work/src/app.ts'))).decision)

  cwd = 'C:\\work'
  files = { 'C:/work/.prodoto.json': gated, 'C:\\work\\.prodoto.json': gated, 'C:\\work/.prodoto.json': gated }
  say('2. the folder is C:\\work, the settings are there in three spellings, an edit of C:\\work\\src\\app.ts', '')
  say('decision', (await $.tool.check(edit('C:\\work\\src\\app.ts'))).decision)
  say('3. the same folder, an edit of C:/work/src/app.ts', '')
  say('decision', (await $.tool.check(edit('C:/work/src/app.ts'))).decision)

  expect(seen.join('\n')).toBe('')
})
