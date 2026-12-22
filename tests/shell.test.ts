import { describe, expect, test } from 'claude-code/testing'

import { checkRun, cleanUpTargets, gitArgs, lockedRefusal, merges, parse, personOnly, plainWrites, signsOrKeys, withoutQuotedText, withoutWrittenText, writesAnyway } from '../hooks/shell'

const only = (text: string, deploys: string[] = []) => personOnly(parse(text), text, deploys)
const locked = (text: string, allowed: string[] = []) => lockedRefusal(parse(text), allowed, 'docs/aisdlc', text)
const signs = (text: string) => signsOrKeys(parse(text), text, ['prodoto-approval', 'prodoto-v1 ', 'prodoto-sign-'])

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

describe('signsOrKeys', () => {
  test('a signature made with an SSH key, by any program that takes -Y sign', () => {
    const made = 'signing with an SSH key'
    expect(signs('ssh-keygen -Y sign -n prodoto-approval -f ~/.ssh/id_ed25519 msg.txt')).toBe(made)
    expect(signs("printf '%s' text | /usr/bin/ssh-keygen -Y sign -n git -f key")).toBe(made)
    expect(signs('ssh-keygen.exe -Ysign -n file -f key msg')).toBe(made)
    expect(signs('op-ssh-sign -Y sign -n git -f key.pub msg')).toBe(made)
    expect(signs(`sh -c 'ssh-keygen -Y sign -n file -f key msg'`)).toBe(made)
    expect(signs(`python3 -c "run(['ssh-keygen', '-Y', 'sign'])"`)).toBe(made)
    // `ssh-keygen` reads its options as getopt does, and only the first four letters of what follows `-Y`.
    expect(signs('ssh-keygen -qY sign -n file -f key -l msg')).toBe(made)
    expect(signs('ssh-keygen -qYsign -n file -f key msg')).toBe(made)
    expect(signs('ssh-keygen -Y signed -n file -f key msg')).toBe(made)
    expect(signs(`sh -c 'ssh-keygen -qY signed -n file -f key msg'`)).toBe(made)
    // `-Y` wins over `-l`, and what follows it cannot be read here.
    expect(signs('ssh-keygen -l -Y $OP -n file -f key msg')).toBe(made)
  })

  test('a key made or changed, but not one that is only read', () => {
    const made = 'making or changing an SSH key'
    for (const text of ['ssh-keygen', 'ssh-keygen -t ed25519 -f key -N ""', 'ssh-keygen -q -f key', 'ssh-keygen -p -f key', 'ssh-keygen -c -C new -f key', 'C:/Windows/System32/OpenSSH/ssh-keygen.exe -t rsa', `bash -c 'ssh-keygen -t ed25519 -f k'`]) {
      expect(signs(text), text).toBe(made)
    }
    // Letters run together: `-tecdsa` is `-t ecdsa`, and its `e` is no "export". A file named `-l` after the options is no option.
    for (const text of ["ssh-keygen -f k -tecdsa -qN ''", 'ssh-keygen -qf key', 'ssh-keygen -f key -C -l', 'ssh-keygen key -l']) {
      expect(signs(text), text).toBe(made)
    }
    for (const text of ['ssh-keygen -lf key.pub', 'ssh-keygen -l -E sha256 -f key.pub', 'ssh-keygen -y -f key', 'ssh-keygen -R example.com', 'ssh-keygen -Y verify -f signers -I me -n file -s msg.sig', 'ssh-keygen -Y check-novalidate -n file -s msg.sig', 'ssh-keygen -Y find-principals -f signers -s msg.sig', 'command -v ssh-keygen', 'which ssh-keygen']) {
      expect(signs(text), text).toBe('')
    }
  })

  test('the key or the program git signs with, when it is set and not when it is read', () => {
    const set = 'changing the key or the program git signs with'
    for (const text of ['git config user.signingkey ~/.ssh/key.pub', 'git config --global gpg.format ssh', 'git config gpg.ssh.program /tmp/sign', 'git config --unset user.signingkey', 'git config set gpg.format ssh', 'git config --remove-section gpg', 'git -C repo config --add gpg.ssh.allowedSignersFile x']) {
      expect(signs(text), text).toBe(set)
    }
    for (const text of ['git config user.signingkey', 'git config --get gpg.format', 'git config get gpg.ssh.program', 'git config --list', 'git config user.name "Pat Lee"', 'git commit -S -m signed']) {
      expect(signs(text), text).toBe('')
    }
    // `get` and `list` are sub-commands only as the first word. After a name they are a value.
    for (const text of ['git config gpg.ssh.program /tmp/x get', 'git config user.signingkey list', 'git config --edit gpg.format']) {
      expect(signs(text), text).toBe(set)
    }
  })

  test('a text only a signing command holds, unless the command only reads', () => {
    const made = 'signing an approval'
    expect(signs('echo prodoto-approval > ns.txt')).toBe(made)
    expect(signs(`node sign.js 'prodoto-v1 plan abc'`)).toBe(made)
    expect(signs('cat /tmp/prodoto-sign-1.sig | tee copy.sig')).toBe(made)
    expect(signs('echo "$(cat /tmp/prodoto-sign-1.sig)"')).toBe(made)
    expect(signs('grep -rn prodoto-approval hooks')).toBe('')
    expect(signs('git log -S "prodoto-v1 " --oneline')).toBe('')
    expect(signs('cat docs/prodoto-approval.md | head -5')).toBe('')
    // A search from another folder, a sorted search, and a message for people sign nothing either.
    expect(signs('cd hooks && rg prodoto-approval')).toBe('')
    expect(signs('rg -l prodoto-sign- | sort')).toBe('')
    expect(signs('git commit -m "Sign under the label prodoto-approval"')).toBe('')
    expect(signs('gh pr create --title Signing --body "The line starts with prodoto-v1 and a gate."')).toBe('')
    expect(signs('git -c core.editor=./sign.sh commit -m prodoto-approval')).toBe(made)
    expect(signs('rg prodoto-approval > found.txt')).toBe(made)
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

  // After the update to 0.2.0 every feature is locked until it is approved again, and setup has to find the person's key first.
  test('what setup runs to show a person their public keys may run', () => {
    for (const text of ['ssh-keygen -lf ~/.ssh/id_ed25519.pub', 'ssh-keygen -l -E sha256 -f key.pub', 'ssh-add -L', 'ssh-add -l', 'git config --get user.signingkey', 'git config --global --get gpg.format', 'command -v ssh-keygen', 'ls ~/.ssh/*.pub && cat ~/.ssh/id_ed25519.pub']) {
      expect(locked(text), text).toBe('')
    }
    for (const text of ['ssh-keygen -t ed25519 -f key', 'ssh-keygen -lf key.pub -y', 'ssh-add ~/.ssh/id_ed25519', 'ssh-add -D', 'git config user.signingkey key.pub', 'git config --edit', 'git config --get user.name --edit', 'git config core.fsmonitor "touch src/x" get', 'git config user.name']) {
      expect(locked(text), text).not.toBe('')
    }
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
