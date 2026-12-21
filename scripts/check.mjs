// Repository checks that have no exceptions. CI runs them, and so does the Stop hook in .claude/settings.json.
// Run them with `npm run check`. Plain Node, no dependencies. Exits 1 when any check fails.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const inCI = process.env.GITHUB_ACTIONS === 'true'
let failed = 0

function fail(file, message) {
  failed++
  console.log(inCI ? `::error file=${file}::${message}` : `✗ ${file}: ${message}`)
}

/** Files git tracks or would track, that are on disk now. */
function files(...patterns) {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...patterns], { encoding: 'utf8' })
    .split('\n')
    .filter(file => file && existsSync(file))
}

const read = file => readFileSync(file, 'utf8')

function check(title, run) {
  const before = failed
  run()
  if (failed === before) console.log(`✓ ${title}`)
}

// --------------------------------------------------------------------------------------------

check('plugin.json version matches the newest CHANGELOG.md entry', () => {
  const version = JSON.parse(read('.claude-plugin/plugin.json')).version
  const newest = read('CHANGELOG.md').match(/^## (\S+)/m)?.[1]
  if (version !== newest) fail('CHANGELOG.md', `plugin.json says ${version}, but the newest entry in CHANGELOG.md is ${newest ?? 'missing'}.`)
})

check('One Claude Code version in ci.yml, dev/ and README.md', () => {
  const ci = '.github/workflows/ci.yml'
  const pinned = read(ci).match(/^\s*CLAUDE_CODE_VERSION:\s*["']?([^\s"']+)/m)?.[1]
  if (!pinned) return fail(ci, 'CLAUDE_CODE_VERSION is not set.')
  for (const file of files('dev/*.d.ts')) {
    const written = read(file).split('\n', 1)[0]
    if (written !== `// Written by Claude Code ${pinned}.`) {
      fail(file, `It says "${written}", but CI runs Claude Code ${pinned}. Copy the types of that version (docs/standards/raising-claude-code.md).`)
    }
  }
  for (const [, said] of read('README.md').matchAll(/Claude Code (\d+\.\d+\.\d+)/g)) {
    if (said !== pinned) fail('README.md', `It names Claude Code ${said}, but CI runs ${pinned}.`)
  }
})

check('Local links resolve in Markdown files', () => {
  // Links and pictures that point at files in this repository. Web links are not fetched.
  const external = /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i
  for (const file of files('*.md')) {
    const text = read(file)
      .replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1/gm, '')
      .replace(/`[^`\n]*`/g, '')
    const targets = [
      ...[...text.matchAll(/\]\(\s*<?([^)\s>]+)/g)].map(m => m[1]),
      ...[...text.matchAll(/\bsrc="([^"]+)"/g)].map(m => m[1]),
      ...[...text.matchAll(/\bsrcset="([^"]+)"/g)].flatMap(m => m[1].split(',').map(s => s.trim().split(/\s+/)[0])),
    ]
    for (const target of targets) {
      if (external.test(target)) continue
      const path = decodeURIComponent(target.split(/[?#]/)[0])
      if (!path) continue
      const full = path.startsWith('/') ? path.slice(1) : join(dirname(file), path)
      if (!existsSync(full)) fail(file, `Broken link: ${target}`)
    }
  }
})

check('No runtime dependencies: hooks/ and types/ import only claude-code or their own files', () => {
  const manifest = JSON.parse(read('package.json'))
  for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    if (Object.keys(manifest[key] ?? {}).length > 0) fail('package.json', `The plugin has no dependencies. Move "${key}" to devDependencies, or drop it.`)
  }
  const allowed = /^(?:claude-code(?:\/[\w-]+)?|\.{1,2}\/.*)$/
  for (const file of files('hooks/*.ts', 'hooks/*.tsx', 'types/*.ts')) {
    for (const [, from] of read(file).matchAll(/^\s*(?:import|export)\b[^'"]*?\bfrom\s+['"]([^'"]+)['"]/gm)) {
      if (!allowed.test(from)) fail(file, `Imports "${from}". The engine loads only claude-code and the plugin's own files: no Node, no packages.`)
    }
  }
})

check('No type-check escapes (@ts-ignore, @ts-nocheck, as any)', () => {
  const escapes = /@ts-(?:ignore|nocheck)\b|\bas\s+any\b(?!\s*[A-Za-z])/
  for (const file of files('hooks/*.ts', 'hooks/*.tsx', 'tests/*.ts', 'tests/*.tsx', 'types/*.ts')) {
    read(file)
      .split('\n')
      .forEach((line, i) => {
        const found = escapes.exec(line)?.[0]
        if (found) fail(`${file}:${i + 1}`, `"${found}" turns the type-check off. Fix the type instead.`)
      })
  }
})

check('Every agent names its model and effort', () => {
  for (const file of files('agents/*.md')) {
    const front = read(file).match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
    for (const key of ['model', 'effort']) {
      if (!new RegExp(`^${key}:\\s*\\S`, 'm').test(front)) fail(file, `The frontmatter has no "${key}". Every agent names its model and effort.`)
    }
  }
})

check('GitHub Actions are pinned to a full commit, with the version in a comment', () => {
  for (const file of files('.github/workflows/*.yml', '.github/workflows/*.yaml')) {
    read(file)
      .split('\n')
      .forEach((line, i) => {
        const [, action, rest] = line.match(/^\s*(?:-\s*)?uses:\s*["']?([^\s"'#]+)["']?(.*)$/) ?? []
        if (!action || action.startsWith('./')) return
        if (!/@[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(action) || !/#\s*v\d/.test(rest)) {
          fail(`${file}:${i + 1}`, `Pin ${action} to a full commit, with the version in a comment: uses: owner/action@<commit> # v1.2.3`)
        }
      })
  }
})

if (failed) {
  console.log(`\n${failed} problem${failed === 1 ? '' : 's'} found by scripts/check.mjs.`)
  process.exit(1)
}
