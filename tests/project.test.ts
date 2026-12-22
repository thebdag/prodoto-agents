import { describe, expect, test } from 'claude-code/testing'

import { definedIds, parentOf, publicKey, readConfig, resolvePath, stateOf, within } from '../hooks/project'

describe('readConfig', () => {
  test('reads the settings and fills in what is left out', () => {
    expect(readConfig('{ "gates": true, "recordsDir": "./records/", "testCommand": " npm test " }')).toEqual({
      config: {
        project: '',
        recordsDir: 'records',
        gates: true,
        approvers: [],
        unkeyed: [],
        testCommand: 'npm test',
        deployCommands: [],
        otherSpecs: [],
        defaultBranch: '',
        maxFailedTries: 3,
      },
      problem: '',
    })
  })

  test('reads each approver with the public key they sign with', () => {
    const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'
    const approvers = [
      { name: ' Pat  Lee ', key: `${key} pat@laptop` },
      { name: 'Sam Roe', key: `key::${key}` },
      // The same name twice counts once, so a second entry cannot bring a second key in under it.
      { name: 'Pat Lee', key: key.replace('IOMq', 'IXXX') },
      { name: 'No Key' },
      { name: 'Bad Key', key: 'ssh-ed25519 short' },
      'Old Style',
      { key },
    ]
    const { config } = readConfig(JSON.stringify({ project: ' orders ', approvers }))
    expect(config.project).toBe('orders')
    expect(config.approvers).toEqual([{ name: 'Pat Lee', key }, { name: 'Sam Roe', key }])
    expect(config.unkeyed).toEqual(['No Key', 'Bad Key', 'Old Style'])
  })

  test('a public key is one line with a type and a body, and nothing that could start another line', () => {
    const body = 'AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'
    expect(publicKey(`ssh-ed25519 ${body} a comment with spaces`)).toBe(`ssh-ed25519 ${body}`)
    expect(publicKey(`sk-ssh-ed25519@openssh.com ${body}`)).toBe(`sk-ssh-ed25519@openssh.com ${body}`)
    expect(publicKey(`ecdsa-sha2-nistp256 ${body}`)).toBe(`ecdsa-sha2-nistp256 ${body}`)
    for (const bad of ['', body, `ssh-ed25519 ${body}\nmallory ssh-ed25519 ${body}`, `ssh-ed25519\n${body}`, `-----BEGIN OPENSSH PRIVATE KEY-----`, `ssh-ed25519 ${body.slice(0, 20)}`]) {
      expect(publicKey(bad), bad).toBeUndefined()
    }
  })

  // A broken settings file must never open the lock.
  test('a file that cannot be read leaves the gates on', () => {
    expect(readConfig('{ gates: false')).toMatchObject({ config: { gates: true }, problem: '.prodoto.json is not valid JSON.' })
    expect(readConfig('[]')).toMatchObject({ config: { gates: true } })
    expect(readConfig('{ "gates": "no" }')).toMatchObject({ config: { gates: true }, problem: '.prodoto.json: "gates" has to be true or false.' })
  })

  test('records stay inside the project', () => {
    for (const dir of ['../elsewhere', '/etc', '~/notes', 'C:/records', '.', 'docs/../../x']) {
      expect(readConfig(JSON.stringify({ recordsDir: dir }))).toMatchObject({
        config: { recordsDir: 'docs/aisdlc' },
        problem: '.prodoto.json: "recordsDir" has to be a folder inside the project.',
      })
    }
  })

  test('the number of failed tries before a stop is kept within bounds', () => {
    expect(readConfig('{ "maxFailedTries": 5 }').config.maxFailedTries).toBe(5)
    expect(readConfig('{ "maxFailedTries": 0 }').config.maxFailedTries).toBe(3)
    expect(readConfig('{ "maxFailedTries": 2.5 }').config.maxFailedTries).toBe(3)
  })

  test('a byte order mark is no problem', () => {
    expect(readConfig('\uFEFF{ "gates": true }').problem).toBe('')
  })
})

describe('paths', () => {
  test('resolvePath folds . and .. and takes Windows separators', () => {
    expect(resolvePath('/work/app', '../lib/./x.ts')).toBe('/work/lib/x.ts')
    expect(resolvePath('/work', '/etc/hosts')).toBe('/etc/hosts')
    expect(resolvePath('/work', 'C:\\Users\\pat\\x.ts')).toBe('C:/Users/pat/x.ts')
  })

  test('within gives the path inside a folder, and nothing for a folder that only starts the same', () => {
    expect(within('/work', '/work/src/a.ts')).toBe('src/a.ts')
    expect(within('/work', '/work')).toBe('')
    expect(within('/work', '/workshop/a.ts')).toBeUndefined()
    expect(within('/', '/etc/hosts')).toBe('etc/hosts')
  })

  test('parentOf stops at the top', () => {
    expect(parentOf('/work/src/a.ts')).toBe('/work/src')
    expect(parentOf('/work')).toBe('/')
    expect(parentOf('/')).toBe('/')
  })
})

describe('records', () => {
  test('definedIds finds decisions and learnings, and which are retired', () => {
    const text = [
      '- **DEC-001**: Dates are stored in UTC.',
      '### L-002: Passing tests are not a working product [retired]',
      'See DEC-003 in passing, which defines nothing.',
      '<!-- - **DEC-004**: an example -->',
    ].join('\n')
    expect(definedIds(text, 'DEC')).toEqual([{ id: 'DEC-001', what: 'Dates are stored in UTC.', isRetired: false }])
    expect(definedIds(text, 'L')).toEqual([{ id: 'L-002', what: 'Passing tests are not a working product [retired]', isRetired: true }])
  })

  test('stateOf reads the state comment of ship.md', () => {
    expect(stateOf('# Ship\n<!-- state: Merged -->')).toBe('merged')
    expect(stateOf(undefined)).toBe('')
  })
})
