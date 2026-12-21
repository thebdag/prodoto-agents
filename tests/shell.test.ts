import { describe, expect, test } from 'claude-code/testing'

import { checkRun, cleanUpTargets, gitArgs, lockedRefusal, merges, parse, personOnly, plainWrites, withoutQuotedText, withoutWrittenText, writesAnyway } from '../hooks/shell'

const only = (text: string, deploys: string[] = []) => personOnly(parse(text), text, deploys)
const locked = (text: string, allowed: string[] = []) => lockedRefusal(parse(text), allowed, 'docs/aisdlc', text)

describe('parse', () => {
  test('splits a line into commands and keeps what joins them', () => {
    const { parts, isOpaque } = parse('npm ci && npm test || echo failed; ls | wc -l')
    expect(isOpaque).toBe(false)
    expect(parts.map(part => part.argv)).toEqual([['npm', 'ci'], ['npm', 'test'], ['echo', 'failed'], ['ls'], ['wc', '-l']])
    expect(parts.map(part => part.then)).toEqual(['&&', '||', ';', '|', ''])
  })

  test('takes off quotes, variables set for one command, and wrappers such as sudo', () => {
    const [part] = parse(`CI=1 sudo -u ci env "my tool" --name 'a b'`).parts
    expect(part?.env).toEqual(['CI=1'])
    expect(part?.argv).toEqual(['my tool', '--name', 'a b'])
  })

  test('finds the files a command writes to, but not /dev/null', () => {
    const [part] = parse('npm test > out.txt 2>/dev/null >> log.txt').parts
    expect(part?.writesTo).toEqual(['out.txt', 'log.txt'])
  })

  test('marks what bash may change before it runs as loose', () => {
    expect(parse('rm *.tmp ~/x plain').parts[0]?.loose).toEqual(['*.tmp', '~/x'])
  })

  test('calls a line opaque when what it does cannot be read', () => {
    expect(parse('echo $(whoami)').isOpaque).toBe(true)
    expect(parse('echo `whoami`').isOpaque).toBe(true)
    expect(parse("echo 'not closed").isOpaque).toBe(true)
    expect(parse('(cd src && rm a)').isOpaque).toBe(true)
    expect(parse('cat <<EOF').isOpaque).toBe(true)
    expect(parse('echo "$HOME" plain').isOpaque).toBe(false)
  })
})

describe('texts inside a command', () => {
  test('a quoted heredoc used as a message is read as one word', () => {
    const text = `git commit -m "$(cat <<'EOF'\nFix $(rm -rf /)\nEOF\n)" && git push`
    expect(withoutQuotedText(text)).toBe('git commit -m "QUOTED_TEXT" && git push')
    expect(parse(text).isOpaque).toBe(false)
  })

  test('a heredoc is taken out only when it is a message for git or gh', () => {
    const run = `bash -c "$(cat <<'EOF'\ngit push origin HEAD:main\nEOF\n)"`
    expect(withoutQuotedText(run)).toBe(run)
    const piped = `echo "$(cat <<'EOF'\ngit push origin HEAD:main\nEOF\n)" | bash`
    expect(withoutQuotedText(piped)).toBe(piped)
    expect(withoutQuotedText(`git commit -m "$(cat <<'EOF'\nmention git push\nEOF\n)"`)).toBe('git commit -m "QUOTED_TEXT"')
    expect(withoutQuotedText(`gh pr create --title t --body "$(cat <<'EOF'\nmention git push\nEOF\n)"`)).toBe('gh pr create --title t --body "QUOTED_TEXT"')
  })

  test('the text of a commit message is taken out, and the command after it is kept', () => {
    const text = "git commit -F - <<'EOF'\nrm -rf src\nEOF\nnpm publish"
    const left = withoutWrittenText(text, false)
    expect(left).not.toContain('rm -rf src')
    expect(parse(left).parts.map(part => part.argv[0])).toEqual(['git', 'npm'])
  })

  test('a file written with cat is content only when that is asked for', () => {
    const text = "cat > notes.md <<'EOF'\nnpm publish\nEOF"
    expect(withoutWrittenText(text, false)).toBe(text)
    expect(withoutWrittenText(text, true)).not.toContain('npm publish')
  })

  test('a text bash would expand is left in place', () => {
    const text = 'git commit -F - <<EOF\n$(rm -rf src)\nEOF'
    expect(withoutWrittenText(text, false)).toBe(text)
  })
})

describe('writesAnyway', () => {
  test('a read-only command can still write through a redirect or an option', () => {
    expect(writesAnyway('git log > history.txt')).toBe(true)
    expect(writesAnyway('git diff --output=patch.diff')).toBe(true)
    expect(writesAnyway('diff <(ls a) <(ls b)')).toBe(true)
    expect(writesAnyway('git log --oneline 2>&1')).toBe(false)
  })
})

describe('gitArgs', () => {
  test('takes off global options and remembers the folder', () => {
    expect(gitArgs(['git', '-C', 'web', '--no-pager', 'log', '-1'])).toEqual({ sub: 'log', args: ['-1'], dir: 'web', isPlain: true })
    expect(gitArgs(['/usr/bin/git', 'status'])?.sub).toBe('status')
  })

  test('a setting given on the command line makes it not plain, except a name for signing', () => {
    expect(gitArgs(['git', '-c', 'user.name=Pat', 'commit'])?.isPlain).toBe(true)
    expect(gitArgs(['git', '-c', 'core.hooksPath=/tmp', 'commit'])?.isPlain).toBe(false)
  })

  test('is undefined for anything but git', () => {
    expect(gitArgs(['gitk', 'status'])).toBeUndefined()
  })
})

describe('personOnly', () => {
  test('tags, releases and publishing', () => {
    expect(only('git tag v1.2.0')).toBe('a release tag')
    expect(only('git tag -l')).toBe('')
    expect(only('git push --follow-tags')).toBe('pushing tags or every branch at once')
    expect(only('npm version patch')).toBe('a release tag (`npm version` makes one)')
    expect(only('npm version patch --no-git-tag-version')).toBe('')
    expect(only('npm publish')).toBe('publishing a package')
    expect(only('npm publish --dry-run')).toBe('')
    expect(only('npx --yes np')).toBe('publishing a package')
    expect(only('gh release create v1.2.0')).toBe('a GitHub release')
    expect(only('docker push ghcr.io/acme/app:1.2')).toBe('publishing an image')
  })

  test('git tag with --sort, --format or --column still makes a tag', () => {
    for (const text of ['git tag --sort=refname v9', 'git tag --format=x v8', 'git tag --column v7', 'git tag --sort refname v6']) expect(only(text)).toBe('a release tag')
    for (const text of ["git tag --sort=-creatordate", 'git tag -n v6', "git tag -l 'v*'", 'git tag --contains HEAD']) expect(only(text)).toBe('')
  })

  test('a dry run counts only when nothing turns it off', () => {
    expect(only('npm publish --no-git-tag-version')).not.toBe('')
    expect(only('npm publish --dry-run false')).not.toBe('')
    expect(only('npm publish --dry-run --no-dry-run')).not.toBe('')
    expect(only('kubectl apply -f p.yaml --dry-run=client --dry-run=none')).not.toBe('')
    expect(only('npm publish --dry-run')).toBe('')
    expect(only('kubectl apply -f p.yaml --dry-run=client')).toBe('')
    expect(only('npm version patch --no-git-tag-version')).toBe('')
  })

  test('changes to live systems', () => {
    expect(only('kubectl -n prod apply -f app.yaml')).toBe('a change to live systems')
    expect(only('kubectl get pods')).toBe('')
    expect(only('terraform apply')).toBe('a change to live systems')
    expect(only('terraform plan')).toBe('')
    expect(only('git push heroku main')).toBe('a deploy with `git push`')
    for (const text of ['kubectl set image deploy/web web=img:2', 'kubectl rollout restart deploy/web', 'aws s3 sync dist s3://prod-site', 'gcloud storage cp dist/app.js gs://site/']) expect(only(text)).not.toBe('')
    for (const text of ['kubectl rollout status deploy/web', 'kubectl get pods', 'aws s3 cp s3://b/x ./local', 'aws s3 ls']) expect(only(text)).toBe('')
  })

  test('scripts named deploy, release or publish, but not test or dev ones', () => {
    expect(only('npm run deploy:prod')).toBe('a deploy (`npm run deploy:prod`)')
    expect(only('pnpm release')).toBe('a deploy (`pnpm release`)')
    expect(only('make deploy')).toBe('a deploy (`make deploy`)')
    expect(only('npm run test:deploy')).toBe('')
    expect(only('npm run deploy:dev')).toBe('')
    expect(only('vercel --prod')).toBe('a deploy (`vercel`)')
    expect(only('vercel')).toBe('')
  })

  test('a deploy command of the project, however it is reached', () => {
    const deploys = ['./scripts/ship.sh']
    expect(only('./scripts/ship.sh --now', deploys)).toBe('a deploy (`./scripts/ship.sh`)')
    expect(only('cd scripts && ./ship.sh', deploys)).toBe('a deploy (`./scripts/ship.sh`)')
    expect(only('bash scripts/ship.sh', deploys)).toBe('a deploy (`./scripts/ship.sh`)')
    expect(only('./scripts/test.sh', deploys)).toBe('')
  })

  test('Windows program names and cmd are read', () => {
    expect(only('npm.cmd publish')).not.toBe('')
    expect(only('cmd /c npm publish')).not.toBe('')
  })

  test('a tag made by xargs takes its name from the input', () => {
    expect(only('echo v1.0.0 | xargs git tag')).toBe('a release tag')
  })

  test('also inside a command that runs another one', () => {
    expect(only('bash -c "npm publish"')).toBe('publishing a package')
    expect(only(`sh -c 'git tag v2'`)).toBe('a release tag')
  })
})

describe('merges', () => {
  // L-009: a line that switches branch first is judged on the branch it switches to.
  test('a merge after a switch is on the branch switched to', () => {
    const found = merges(parse('git switch main && git merge feature'), '')
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ kind: 'merge', ref: 'feature', on: [{ name: '' }, { name: 'main', isBranch: true, isRequired: true }] })
  })

  test('pull requests and pushes', () => {
    expect(merges(parse('gh pr merge 12 --squash'), '')[0]).toMatchObject({ kind: 'pr', argv: ['gh', 'pr', 'merge', '12', '--squash'] })
    expect(merges(parse('git push origin HEAD:main'), '')[0]).toMatchObject({ kind: 'push', remote: 'origin', specs: ['HEAD:main'], isForced: false })
    expect(merges(parse('git push --force-with-lease origin main'), '')[0]).toMatchObject({ kind: 'push', isForced: true })
    expect(merges(parse('git push origin --delete main'), '')[0]).toMatchObject({ kind: 'push', specs: [':main'] })
  })

  test('what cannot be checked is said to be unreadable', () => {
    expect(merges(parse('git frobnicate'), '')[0]).toMatchObject({ kind: 'unreadable' })
    const text = 'bash -c "git push origin main"'
    expect(merges(parse(text), text)).toEqual([{ kind: 'unreadable', what: 'a merge or a push inside another command' }])
  })

  test('gh.exe is gh', () => {
    expect(merges(parse('gh.exe pr merge 5'), '')[0]).toMatchObject({ kind: 'pr' })
  })

  test('merges on other code hosts are unreadable', () => {
    for (const text of ['az repos pr update --id 5 --status completed', 'az repos pr update --id 5 --status=completed', 'az repos pr create --auto-complete true --title t', 'aws codecommit merge-pull-request-by-squash --pull-request-id 5 --repository-name shop', 'aws codecommit merge-branches-by-fast-forward --source-commit-specifier f --destination-commit-specifier main --repository-name shop']) {
      expect(merges(parse(text), text).some(one => one.kind === 'unreadable')).toBe(true)
    }
    expect(merges(parse('az repos pr create --auto-complete false --title t'), '')).toEqual([])
  })

  test('git run by xargs takes its words from its input, so it is unreadable', () => {
    const text = "printf '%s\\n' push origin HEAD:main | xargs git"
    expect(merges(parse(text), text).some(one => one.kind === 'unreadable')).toBe(true)
    expect(merges(parse('git ls-files -m | xargs git add'), '').some(one => one.kind === 'unreadable')).toBe(false)
  })

  test('a command that only reads brings nothing in', () => {
    expect(merges(parse('git log --oneline main..feature'), '')).toEqual([])
  })
})

describe('lockedRefusal', () => {
  test('reading, saving records to git and talking to the code host may run', () => {
    expect(locked('ls -la && git status && git diff HEAD~1')).toBe('')
    expect(locked('git add docs && git commit -m "Plan"')).toBe('')
    expect(locked('gh pr view 12')).toBe('')
    expect(locked('mkdir -p docs/aisdlc/csv-export')).toBe('')
  })

  test('the checks the plan names may run exactly as written, with a harmless variable before them', () => {
    expect(locked('npm test', ['npm test'])).toBe('')
    expect(locked('CI=1 npm test', ['npm test'])).toBe('')
    expect(locked('npm test -- --update-snapshots', ['npm test'])).toBe('`npm test -- --update-snapshots` can change files')
  })

  test('anything that may change files is refused, with the reason', () => {
    expect(locked('npm test')).toBe('`npm test` can change files')
    expect(locked('NODE_OPTIONS=--require=x npm test', ['npm test'])).toBe('it sets `NODE_OPTIONS`')
    expect(locked('echo hi > src/a.ts')).toBe('it writes to `src/a.ts`')
    expect(locked('git checkout -- src/a.ts')).toBe('`git checkout` can change files')
    expect(locked('mkdir src/new')).toBe('`mkdir src/new` can change files')
    expect(locked('mkdir docs/aisdlc/../../src')).toBe('`mkdir docs/aisdlc/../../src` can change files')
    expect(locked('echo $(touch x)')).toContain('cannot be read')
  })
})

describe('plainWrites', () => {
  const writes = (text: string) => plainWrites(parse(text), 'docs/aisdlc', '/work')

  test('lists the files a command writes with >, from the folder it runs in', () => {
    expect(writes('echo hi > docs/aisdlc/notes.md')).toEqual(['docs/aisdlc/notes.md'])
    expect(writes('cd docs && echo hi > a.md')).toEqual(['docs/a.md'])
  })

  test('is undefined when the folder or the file cannot be told, or the command does more', () => {
    expect(writes('cd docs; echo hi > a.md')).toBeUndefined()
    expect(writes('echo hi > ../outside.md')).toBeUndefined()
    expect(writes('echo hi > *.md')).toBeUndefined()
    expect(writes('npm test > out.txt')).toBeUndefined()
    expect(writes('ls')).toBeUndefined()
  })
})

describe('cleanUpTargets', () => {
  const targets = (text: string) => cleanUpTargets(parse(text))

  test('reads what is put back or removed', () => {
    expect(targets('rm -f src/stray.ts')).toEqual([{ path: 'src/stray.ts', how: 'rm' }])
    expect(targets('git restore --staged --worktree src/a.ts')).toEqual([{ path: 'src/a.ts', how: 'restore' }])
    expect(targets('git checkout -- src/a.ts src/b.ts')).toEqual([
      { path: 'src/a.ts', how: 'restore' },
      { path: 'src/b.ts', how: 'restore' },
    ])
    expect(targets('git clean -fd tmp/')).toEqual([{ path: 'tmp', how: 'clean' }])
  })

  test('is undefined for a pattern or anything else on the line', () => {
    expect(targets('rm *.ts')).toBeUndefined()
    expect(targets('rm src/a.ts && npm test')).toBeUndefined()
    expect(targets('git restore -p src/a.ts')).toBeUndefined()
  })
})

describe('checkRun', () => {
  const checks = ['npm test', 'npm run lint']

  test('a check run on its own is exact, so its exit code is evidence', () => {
    expect(checkRun('npm test', checks)).toEqual({ check: 'npm test', isExact: true, dir: '' })
    expect(checkRun('CI=1 npm test', checks)).toEqual({ check: 'npm test', isExact: true, dir: '' })
    expect(checkRun('npm test 2>&1', checks)).toEqual({ check: 'npm test', isExact: true, dir: '' })
    expect(checkRun('cd web && npm test', checks)).toEqual({ check: 'npm test', isExact: true, dir: 'web' })
  })

  // L-008: the shell reports the exit code of the last command in a pipe.
  test('a check inside a longer line is found, but is not exact', () => {
    expect(checkRun('npm test | tail -5', checks)).toEqual({ check: 'npm test', isExact: false, dir: '' })
    expect(checkRun('npm test; echo done', checks)).toEqual({ check: 'npm test', isExact: false, dir: '' })
  })

  test('another command is no check', () => {
    expect(checkRun('npm run build', checks)).toBeUndefined()
  })
})
