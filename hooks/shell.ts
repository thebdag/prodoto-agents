// Reading a shell command well enough to judge it. Anything not understood is
// reported as such, so the gate can refuse it instead of guessing.

import { squash } from './text'

export type Part = {
  /** The words of one simple command, quotes removed, wrappers such as `sudo` and `env` taken off. */
  argv: string[]
  /** Variables set just for it, such as `CI=1`. */
  env: string[]
  /** The same command as typed, spaces squashed. */
  raw: string
  /** Files it sends output to, other than /dev/null. */
  writesTo: string[]
  /** Words that bash may change before they are used: an unquoted `*`, `?`, `[`, `{`, `~` or `$`. */
  loose: string[]
  /** What joins it to the next command: `&&`, `||`, `;`, `|`, `&`, or '' for the last. */
  then: string
}

export type Command = {
  parts: Part[]
  /** True when it holds `$(…)`, backticks, a subshell, or quoting that does not close. */
  isOpaque: boolean
}

const HEREDOC = /\$\(cat <<(['"])([A-Za-z_]\w*)\1\n/

/** Replaces `$(cat <<'EOF' … EOF)`, which only quotes a text, by a plain word. */
export function withoutQuotedText(command: string): string {
  let text = command
  for (let guard = 0; guard < 20; guard++) {
    const start = HEREDOC.exec(text)
    if (!start?.[2]) return text
    // Only a message for git or gh is taken out. Any other command may run the text, as in `bash -c "$(cat <<'EOF' … EOF)"`.
    if (!TAKES_MESSAGE.test(text.slice(0, start.index).split(/&&|\|\||[;|\n]/).at(-1) ?? '')) return text
    const body = text.slice(start.index + start[0].length)
    const lines = body.split('\n')
    const end = lines.indexOf(start[2])
    if (end < 0) return text
    const rest = lines.slice(end + 1).join('\n')
    const close = /^\s*\)/.exec(rest)
    if (!close) return text
    text = `${text.slice(0, start.index)}QUOTED_TEXT${rest.slice(close[0].length)}`
  }
  return text
}

/** Commands that take the text after `<<` as a message or as content, and never run it. */
const TAKES_MESSAGE = /^\s*(?:git\s+(?:commit|tag|notes)\b|gh\s+(?:pr|issue)\s+(?:create|edit|comment|review)\b)/
const TAKES_CONTENT = /^\s*cat(?:\s*>>?\s*(?:[\w./@:=,+-]+|"[^"]*"|'[^']*'))?\s*$/

/**
 * Takes out the text of `git commit -F - <<'EOF' … EOF`, and with `isContent` also that of
 * `cat > file <<'EOF' … EOF`, so that only the commands are left. It does so only when
 * everything up to the text is plain words and closed quotes. Otherwise bash could end the
 * text somewhere else than this does, and a command after it would go unseen.
 */
export function withoutWrittenText(command: string, isContent: boolean): string {
  let text = command
  for (let guard = 0; guard < 20; guard++) {
    const start = /^((?:[\w\s./@:=,+&;>-]|"[^"\\`$\n]*"|'[^'\n]*')*?)<<(['"]?)([A-Za-z_]\w*)\2((?:[\w ./@:=,+&;>-]|"[^"\\`$\n]*"|'[^'\n]*')*)\n/.exec(text)
    if (!start) return text
    const [marked, before = '', quote = '', name = '', after = ''] = start
    const taker = before.split(/&&|;|\n/).at(-1) ?? ''
    if (!TAKES_MESSAGE.test(taker) && !(isContent && TAKES_CONTENT.test(taker))) return text
    const lines = text.slice(marked.length).split('\n')
    const end = lines.indexOf(name)
    if (end < 0) return text
    if (quote === '' && /[$`\\]/.test(lines.slice(0, end).join('\n'))) return text
    text = `${before}${after}\n${lines.slice(end + 1).join('\n')}`
  }
  return text
}

const WRAPPERS = new Set(['sudo', 'env', 'command', 'nohup', 'time', 'nice', 'stdbuf', 'builtin', 'exec', 'timeout'])

const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', 'done', 'fi'])
const ASSIGNS = /^[A-Za-z_]\w*\+?=/

function unwrapped(argv: string[], env: string[]): string[] {
  let words = [...argv]
  for (let guard = 0; guard < 20; guard++) {
    for (; ASSIGNS.test(words[0] ?? ''); words = words.slice(1)) env.push(words[0] ?? '')
    const head = words[0] ?? ''
    if (KEYWORDS.has(head)) {
      words = words.slice(1)
      continue
    }
    if (!WRAPPERS.has(head)) return words
    // `command -v name` only says where a program is. It does not run it.
    if (head === 'command' && /^-[pvV]*[vV][pvV]*$/.test(words[1] ?? '')) return words
    words = words.slice(1)
    while ((words[0] ?? '').startsWith('-')) words = words.slice(head === 'sudo' && /^-[ughpCTRrt]$/.test(words[0] ?? '') ? 2 : 1)
    if (head === 'timeout' || (head === 'nice' && /^\d+$/.test(words[0] ?? ''))) words = words.slice(1)
  }
  return words
}

export function parse(command: string): Command {
  const text = withoutQuotedText(command)
  const parts: Part[] = []
  let words: string[] = []
  let word = ''
  let hasWord = false
  let isLoose = false
  let loose: string[] = []
  let isOpaque = false
  let writesTo: string[] = []
  let redirect = false
  let from = 0

  const endWord = () => {
    if (!hasWord) return
    if (isLoose) loose.push(word)
    isLoose = false
    if (redirect) {
      if (!/^(?:\/dev\/null|&\d|&-)$/.test(word)) writesTo.push(word)
      redirect = false
    } else {
      words.push(word)
    }
    word = ''
    hasWord = false
  }
  const endPart = (at: number, then: string) => {
    endWord()
    if (redirect) isOpaque = true
    redirect = false
    const raw = squash(text.slice(from, at))
    const env: string[] = []
    const argv = unwrapped(words, env)
    // `npm.cmd`, `gh.exe` and `git.exe` are the same programs on Windows.
    if (argv[0] !== undefined) argv[0] = argv[0].replace(/\.(?:exe|cmd|bat|com)$/i, '')
    if (words.length > 0 || writesTo.length > 0) parts.push({ argv, env, raw, writesTo, loose, then })
    words = []
    writesTo = []
    loose = []
    from = at + Math.max(1, then.length)
  }

  for (let at = 0; at < text.length; at++) {
    const c = text[at] ?? ''
    const next = text[at + 1] ?? ''
    if (c === '\\') {
      if (next !== '\n') {
        word += next
        hasWord = true
      }
      at++
    } else if (c === "'") {
      const end = text.indexOf("'", at + 1)
      if (end < 0) {
        isOpaque = true
        break
      }
      word += text.slice(at + 1, end)
      hasWord = true
      at = end
    } else if (c === '"') {
      hasWord = true
      let end = at + 1
      for (; end < text.length && text[end] !== '"'; end++) {
        const inner = text[end] ?? ''
        if (inner === '\\') {
          end++
          word += text[end] ?? ''
          continue
        }
        if (inner === '`' || (inner === '$' && text[end + 1] === '(')) isOpaque = true
        if (inner === '`' || inner === '$') isLoose = true
        word += inner
      }
      if (end >= text.length) isOpaque = true
      at = end
    } else if (c === '`' || (c === '$' && (next === '(' || next === "'" || next === '"'))) {
      isOpaque = true
      isLoose = true
      word += c
      hasWord = true
    } else if (c === '(' || c === ')' || ((c === '{' || c === '}') && !hasWord && /\s|^$/.test(next))) {
      isOpaque = true
      endWord()
    } else if (c === '#' && !hasWord) {
      const end = text.indexOf('\n', at)
      at = end < 0 ? text.length : end - 1
    } else if (c === '>' || c === '<') {
      if (c === '<' && next === '<') isOpaque = true
      if (next === '(') isOpaque = true
      if (/^\d+$|^&$/.test(word)) {
        word = ''
        hasWord = false
      }
      endWord()
      if (c === '>' && (next === '>' || next === '|')) at++
      if (c === '>') redirect = true
      if (c === '>' && text[at + 1] === '&') {
        word = '&'
        hasWord = true
        at++
      }
    } else if (c === '&' && next === '>') {
      endWord()
      at++
      if (text[at + 1] === '>') at++
      redirect = true
    } else if (c === '&' || c === '|' || c === ';' || c === '\n') {
      const isDouble = next === c && (c === '&' || c === '|')
      const op = isDouble ? c + c : c === '\n' ? ';' : c
      endPart(at, op)
      if (isDouble) {
        at++
        from = at + 1
      } else if (c === '|' && next === '&') {
        at++
        from = at + 1
      }
    } else if (/\s/.test(c)) {
      endWord()
    } else {
      if (/[*?[\]{}$]/.test(c) || (c === '~' && !hasWord)) isLoose = true
      word += c
      hasWord = true
    }
  }
  endPart(text.length, '')
  return { parts, isOpaque }
}

const WRITES_BY_OPTION = /^--(?:ou\w*|pre)(?:=|$)/

/** Whether a command that counts as read-only can still write: into a file, or through a program it starts. */
export function writesAnyway(text: string): boolean {
  const command = parse(text)
  return /[<>]\(/.test(withoutQuotedText(text)) || command.parts.some(part => part.writesTo.length > 0 || part.argv.some(arg => WRITES_BY_OPTION.test(arg)))
}

/** The `git` subcommand with its arguments, global options taken off. */
export function gitArgs(argv: readonly string[]): { sub: string; args: string[]; dir: string; isPlain: boolean } | undefined {
  if (!/(?:^|\/)git(?:\.exe)?$/.test(argv[0] ?? '')) return undefined
  let dir = ''
  let isPlain = true
  let at = 1
  for (; at < argv.length; at++) {
    const word = argv[at] ?? ''
    if (word === '-C') dir = argv[++at] ?? ''
    else if (word === '-c') {
      at++
      if (!/^user\.(?:name|email)=/.test(argv[at] ?? '')) isPlain = false
    } else if (word === '--no-pager' || word === '-P') continue
    else if (word === '--git-dir' || word === '--work-tree' || word === '--exec-path' || word === '--config-env' || word === '--namespace') {
      at++
      isPlain = false
    } else if (word.startsWith('-')) isPlain = false
    else break
  }
  return { sub: argv[at] ?? '', args: argv.slice(at + 1), dir, isPlain }
}

/** Commands that run a text as a program, so what they do is not in their own words. */
const RUNS_TEXT = /^(?:(?:ba|z|da|k|fi|c|tc)?sh|eval|source|\.|xargs|parallel|python[\d.]*|node|bun|deno|ruby|perl|php|osascript|pwsh|powershell|cmd|awk|find|ssh|script|su|watch|entr|make)$/

export function runsText(argv: readonly string[]): boolean {
  return RUNS_TEXT.test((argv[0] ?? '').split('/').at(-1) ?? '')
}

const NPM_VERSION = /^(?:npm|pnpm|yarn) version [^ ]/

const PUBLISH: [RegExp, string][] = [
  [NPM_VERSION, 'a release tag (`npm version` makes one)'],
  [/^(?:semantic-release|release-it|standard-version|goreleaser release|cargo release)\b/, 'a release'],
  [/^(?:changeset|lerna|vsce|ovsx|nx release)\s+publish\b|^changeset tag\b|^lerna version\b/, 'publishing a package'],
  [/^(?:gradle|gradlew|gradlew\.bat|mvn|mvnw|sbt)\b.* (?:[\w-]*:)*(?:publish\w*|deploy|release:perform)(?= |$)/, 'publishing a package'],
  [/^(?:docker|podman|buildah)\s+(?:image\s+)?push\b/, 'publishing an image'],
  [/^(?:terraform|tofu|terragrunt)\s+(?:apply|destroy)\b|^pulumi\s+(?:up|destroy)\b/, 'a change to live systems'],
  [/^kubectl (?:.* )?(?:apply|delete|patch|replace|scale|set|create|edit|label|annotate|expose|run|autoscale|drain|cordon|uncordon|taint|rollout (?:restart|undo|pause|resume))\b|^helm (?:.* )?(?:install|upgrade|uninstall|rollback)\b|^ansible-playbook\b/, 'a change to live systems'],
  [/^(?:vercel|vc) (?:.* )?promote\b/, 'a deploy'],
  [/^aws s3 (?:sync|cp|mv) \S+ (?:.* )?s3:\/\/|^aws s3 (?:rm|rb)\b|^(?:gsutil|gcloud storage) (?:cp|rsync|mv) \S+ (?:.* )?gs:\/\/|^(?:gsutil|gcloud storage) (?:rm|rb)\b|^az storage blob (?:upload|upload-batch|sync|delete|delete-batch)\b/, 'a change to live systems'],
  [/^eas (?:submit|update)\b|^fastlane (?:.* )?(?:release|deploy|deliver|supply|pilot|upload\w*)\b|^xcrun (?:altool|notarytool)\b/, 'a release'],
  [/^np(?= |$)/, 'publishing a package'],
  [/^gh release (?:create|edit|delete|upload)\b/, 'a GitHub release'],
  [/^glab release (?:create|delete|upload)\b/, 'a GitLab release'],
  [/^(?:npm|pnpm|yarn|bun) (?:npm )?publish\b/, 'publishing a package'],
  [/^(?:cargo|poetry|uv|hatch|flit|dart pub|flutter pub) publish\b/, 'publishing a package'],
  [/^twine upload\b/, 'publishing a package'],
  [/^gem push\b/, 'publishing a package'],
]

/** Commands that only start another one, such as `npx`. */
const RUNNER = /^(?:npx|bunx|pnpx)$/

const HARMLESS = /^(?:echo|printf|grep|rg|cat|ls|head|tail|git|gh|mkdir|cd|jq|sed|touch|rm|cp|mv)$/

const OPTION_WITH_VALUE = /^(?:-R|--repo|--prefix|-C|--dir|--cwd|-w|--workspace|--filter|-F|--hostname|--registry)$/

/** The command without its options, so `npm --prefix x publish` reads as `npm publish`. */
function plain(argv: readonly string[]): string[] {
  const name = (argv[0] ?? '').split('/').at(-1) ?? ''
  const typed = [name, ...argv.slice(1).filter((word, at) => !word.startsWith('-') && !OPTION_WITH_VALUE.test(argv[at] ?? ''))]
  // `yarn workspace web publish` is `yarn publish`, in one of its packages.
  const inside = name !== 'yarn' ? 0 : typed[1] === 'workspace' ? 2 : typed[1] === 'workspaces' && typed[2] === 'foreach' ? 2 : 0
  const all = [name, ...typed.slice(1 + inside)]
  const skip = RUNNER.test(name) ? 1 : /^(?:npm|pnpm|yarn|bun)$/.test(name) && /^(?:exec|dlx|x)$/.test(all[1] ?? '') ? 2 : 0
  return skip > 0 && all.length > skip ? [(all[skip] ?? '').replace(/(?<=.)@[\w.^~-]+$/, ''), ...all.slice(skip + 1)] : all
}

const API_WRITE = /^(?:-f|-F|--field|--raw-field|--input|(?:-X|--method=)(?:POST|PATCH|PUT|DELETE))/i

const API_TOOL = /^(?:curl|wget|https?|xh|xhs)$/
const SENDS = /^(?:-X|--request(?:=.*)?|-d|--data(?:-\w+)?(?:=.*)?|--json|--method(?:=.*)?|--post-\w+(?:=.*)?|-T|--upload-file|-X\w+|-[a-zA-Z]*d|POST|PUT|PATCH|DELETE)$/
const MERGES_BY_API = /\/merges?\b|mergePullRequest|enablePullRequestAutoMerge|\/git\/refs|\/contents\//

/** Whether this writes to GitHub or GitLab with a plain web request. */
function apiByHand(argv: readonly string[]): boolean {
  const name = (argv[0] ?? '').split('/').at(-1) ?? ''
  return API_TOOL.test(name) && argv.some(word => /api\.github\.com|\/api\/(?:v[34]|graphql)\b/.test(word)) && argv.some(word => SENDS.test(word))
}

/** A release or a tag made through the code host's API. */
function apiRelease(argv: readonly string[]): boolean {
  if (!argv.some(word => /\/releases\b|\/git\/tags\b|\/repository\/tags\b/.test(word))) return false
  if (apiByHand(argv)) return true
  if (!/^(?:gh|glab)$/.test(argv[0] ?? '') || !argv.includes('api')) return false
  return argv.some((word, at) => API_WRITE.test(word) || (/^(?:-X|--method)$/.test(word) && !/^get$/i.test(argv[at + 1] ?? '')))
}

/** A script named `deploy`, `release` or `publish`, or a part of it, as in `deploy:prod`. Not `test:deploy` or `deploy:dev`. */
const LIVE_SCRIPT = /^(?!(?:[\w.-]+:)*(?:test|check|lint|dry|dry-run|build|types?|notes|preview|local|dev|status)(?::|$))(?:[\w.-]+:)*(?:deploy|release|publish)(?::[\w.-]+)*$/
const DEPLOYS_AS_SECOND = /^(?:gcloud|aws|az|wrangler|supabase|eb|amplify|heroku|nx|dotnet|oc|railway|render|copilot)$/
const NO_DEPLOY_TOOL = /^(?:kubectl|jest|vitest|pytest|mocha|playwright|cypress|eslint|prettier|tsc|node|python[\d.]*|ruby|man|which|type|find|rg|ag|go|rspec|tail|less|code|open|touch|diff)$/

/** The deploy this names by its own words, or ''. */
function namedDeploy(argv: readonly string[]): string {
  const words = plain(argv)
  const [name = '', one = '', two = '', three = ''] = words
  const said = words.join(' ')
  if (/^(?:npm|pnpm|yarn|bun)$/.test(name)) {
    const script = /^(?:run|run-script)$/.test(one) ? two : name === 'npm' ? '' : one
    return LIVE_SCRIPT.test(script) ? said : ''
  }
  if (/^(?:make|just|task|rake|ant|invoke|inv|mise|moon|turbo)$/.test(name)) return words.slice(1).some(word => LIVE_SCRIPT.test(word)) ? said : ''
  if (/^(?:vercel|vc|netlify|now)$/.test(name) && argv.some(word => /^--prod(?:uction)?$/.test(word))) return said
  if (HARMLESS.test(name) || NO_DEPLOY_TOOL.test(name)) return ''
  if (one === 'deploy' || (DEPLOYS_AS_SECOND.test(name) && (two === 'deploy' || three === 'deploy'))) return said
  return ''
}

/** One command in the form deploy commands are compared in: the runner left out, scripts as paths from the project. */
function deployForm(argv: readonly string[], dir: string, root: string): string {
  let words = plain(argv)
  if (/^(?:ba|z|da|k)?sh$|^(?:source|\.)$/.test(words[0] ?? '') && words.length > 1) words = words.slice(1)
  else if (argv[0]?.includes('/')) words = [argv[0], ...words.slice(1)]
  if (/^(?:npm|pnpm|yarn|bun)$/.test(words[0] ?? '')) {
    const isRun = /^(?:run|run-script)$/.test(words[1] ?? '')
    if (isRun || words[0] !== 'npm') return ['run', ...words.slice(isRun ? 2 : 1)].join(' ')
  }
  const first = words[0] ?? ''
  if (!/[/.]/.test(first)) return words.join(' ')
  const parts: string[] = []
  const full = join(dir, first)
  for (const part of (root === '' ? full : full.replace(`${root}/`, '')).split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }
  return [parts.join('/'), ...words.slice(1)].join(' ')
}

/**
 * What in this command only a person may do: a deploy, a release or a tag.
 * '' when nothing. Runs on every command, locked or not.
 */
export function personOnly(command: Command, text: string, deployCommands: readonly string[], root = ''): string {
  const deploys = deployCommands.map(squash).filter(Boolean)
  const forms = deploys.map(one => ({ one, form: deployForm(parse(one).parts[0]?.argv ?? [], '', root) }))
  const starts = (said: string, one: string) => one !== '' && (said === one || said.startsWith(`${one} `))
  const whole = squash(withoutQuotedText(text))
  const isIndirect = command.isOpaque || command.parts.some(part => runsText(part.argv))
  let dir = ''
  for (const part of command.parts) {
    const argv = part.argv
    if (argv[0] === 'cd' || argv[0] === 'pushd') dir = join(dir, argv[1] ?? '')
    const typed = argv.join(' ')
    const words = plain(argv).join(' ')
    const form = deployForm(argv, dir, root)
    for (const { one, form: wanted } of forms) {
      if (starts(typed, one) || starts(words, one) || starts(form, wanted)) return `a deploy (\`${one}\`)`
    }
    const git = gitArgs(argv)
    if (git) {
      // Only these make `git tag` list or verify. With `--sort`, `--format` or `--column` it still makes the tag it is given.
      const isList = git.args.some(arg => /^(?:-l|-n\d*|-v|--(?:list|contains|no-contains|points-at|verify|merged|no-merged))(?:=|$)/.test(arg))
      const hasName = git.args.some((arg, at) => !arg.startsWith('-') && !/^(?:-[mFu]|--(?:message|file|local-user|sort|format|cleanup|trailer))$/.test(git.args[at - 1] ?? ''))
      if (git.sub === 'tag' && hasName && !isList) return 'a release tag'
      if (git.sub === 'push' && git.args.some(arg => /^--(?:tags|follow-tags|mirror|all)$/.test(arg) || /refs\/tags\//.test(arg))) {
        return 'pushing tags or every branch at once'
      }
      if (git.sub === 'push' && /^(?:heroku|dokku|prod(?:uction)?|live)(?:[-_]\w+)?$/i.test(git.args.find(arg => !arg.startsWith('-')) ?? '')) return 'a deploy with `git push`'
      continue
    }
    // A dry run changes nothing, unless a later word turns it off again: `--dry-run false`, `--no-dry-run`, `--dry-run=none`.
    const isDryRun = argv.some(word => /^--dry-run(?:=(?:true|client|server))?$/.test(word)) && !argv.some(word => /^(?:false|none|--no-dry-run|--dry-run=(?!(?:true|client|server)$).*)$/i.test(word))
    if (isDryRun) continue
    for (const [pattern, what] of PUBLISH) {
      // `npm version --no-git-tag-version` makes no tag. The option does nothing for publishing.
      if (pattern === NPM_VERSION && argv.includes('--no-git-tag-version')) continue
      if (pattern.test(words)) return what
    }
    // `xargs git tag` takes the tag's name from its input.
    if (/^(?:xargs|parallel)$/.test(words.split(' ')[0] ?? '') && /(?:^| )git(?: | .* )tag(?: |$)/.test(words)) return 'a release tag'
    if (apiRelease(argv)) return 'a release or a tag'
    if (/^gh workflow run\b.*(?:deploy|release|publish|prod)/i.test(words)) return `a deploy (\`${words}\`)`
    const named = namedDeploy(argv)
    if (named) return `a deploy (\`${named}\`)`
  }
  if (isIndirect) {
    for (const one of deploys) if (whole.includes(one)) return `a deploy (\`${one}\`)`
    for (const [pattern, what] of PUBLISH) if (new RegExp(`(?:^|[\\s"'\`(;&|])${pattern.source.replace(/^\^/, '')}`).test(whole)) return what
    if (/\bgit\b[^|;&]*\stag\s+(?!-l\b|--list\b)[-\w"']/.test(whole)) return 'a release tag'
    if (/\bgit\b[^|;&]*\spush\b[^|;&]*--(?:tags|follow-tags|mirror|all)\b/.test(whole)) return 'pushing tags or every branch at once'
  }
  return ''
}

// ---------------------------------------------------------------- signing

// Programs that only read or pass text on. With a text only a signing command holds, they still sign nothing.
const READS_ONLY = /^(?:cat|head|tail|grep|rg|wc|ls|diff|less|more|file|stat|cd|pwd|sort|uniq|cut|tr|jq|echo|printf|true|test|\[|command|which)$/
const READS_GIT = /^(?:diff|log|show|status|blame|grep|ls-files)$/
// Where the text is a message for people: a commit, a tag, a pull request, an issue.
const WRITES_GIT_MESSAGE = /^(?:commit|tag|notes)$/
const WRITES_HOST_MESSAGE = /^(?:pr|issue|release) (?:create|edit|comment|review)$/
const CHECKS = /^(?:verify|check-novalidate|find-principals|match-principals)$/
const MAKES_KEYS = /^-(?:t|A|p|c|K|N)$/
// The options of `ssh-keygen` that take a value, from its own list.
const KEYGEN_VALUED = 'CDEFIMNOPRVYZabfmnrstwz'

/**
 * The options an `ssh-keygen` command sets, read as `ssh-keygen` reads them: `-tecdsa` is `-t ecdsa`, `-qY sign`
 * is `-q -Y sign`, and the first word that is no option ends them. `does` is what follows `-Y`.
 */
export function keygenOptions(argv: readonly string[]): { set: Set<string>; does: string } {
  const set = new Set<string>()
  let does = ''
  for (let at = 1; at < argv.length; at++) {
    const word = argv[at] ?? ''
    if (!/^-[A-Za-z]/.test(word)) break
    for (let place = 1; place < word.length; place++) {
      const letter = word[place] ?? ''
      set.add(letter)
      if (!KEYGEN_VALUED.includes(letter)) continue
      const value = word.slice(place + 1) || (argv[++at] ?? '')
      if (letter === 'Y') does = value.toLowerCase()
      break
    }
  }
  return { set, does }
}

/** Whether `argv` is `ssh-keygen` only showing a key's fingerprint, or `ssh-add` only listing keys. Setup needs both. */
function showsKeys(argv: readonly string[]): boolean {
  const name = ((argv[0] ?? '').split(/[/\\]/).at(-1) ?? '').toLowerCase().replace(/\.exe$/, '')
  if (name === 'ssh-add') return argv.length === 2 && /^-[lL]$/.test(argv[1] ?? '')
  if (name !== 'ssh-keygen') return false
  const { set } = keygenOptions(argv)
  return set.has('l') && [...set].every(letter => 'lfEv'.includes(letter)) && !argv.some(word => MAKES_KEYS.test(word))
}
const SETTING_READ = /^(?:--get(?:-all|-regexp|-urlmatch)?|-l|--list|--show-origin|--show-scope)$/
const SETTING_WRITE = /^(?:--add|--replace-all|--unset(?:-all)?|--rename-section|--remove-section|-e|--edit)$/

/**
 * Whether a `git config` command only reads. `get` and `list` are its sub-commands only as the first word: later
 * they are a name or a value, as in `git config gpg.ssh.program /tmp/x get`, which sets. `isSure` is for where a
 * wrong yes would let a write through: then only a command that says it reads counts.
 */
function readsSetting(args: readonly string[], isSure: boolean): boolean {
  const first = args[0] ?? ''
  if (args.some(arg => SETTING_WRITE.test(arg)) || /^(?:set|unset|rename-section|remove-section|edit)$/.test(first)) return false
  if (/^(?:get|list)$/.test(first) || args.some(arg => SETTING_READ.test(arg))) return true
  // `git config name` reads, and `git config name value` sets.
  return !isSure && args.filter(arg => !arg.startsWith('-')).length < 2
}

/**
 * What in this command is a person's part of signing an approval: making a signature, making or changing an SSH
 * key, or changing the key git signs with. '' when nothing. `marks` are texts only a signing command holds.
 */
export function signsOrKeys(command: Command, text: string, marks: readonly string[]): string {
  const isIndirect = command.isOpaque || command.parts.some(part => runsText(part.argv))
  for (const part of command.parts) {
    const argv = part.argv
    const name = ((argv[0] ?? '').split(/[/\\]/).at(-1) ?? '').toLowerCase().replace(/\.exe$/, '')
    // `-Y sign` in any program's words: `ssh-keygen`, or a password manager's signer that takes the same options.
    // `ssh-keygen` reads only the first four letters, so `-Y signed` signs too, and `-qY sign` is the same option.
    if (argv.some((word, at) => /^-[A-Za-z]*Y[sS][iI][gG][nN]/.test(word) || (/^-[A-Za-z]*Y$/.test(word) && /^sign/i.test(argv[at + 1] ?? '')))) return 'signing with an SSH key'
    if (name === 'ssh-keygen') {
      const { set, does } = keygenOptions(argv)
      // `-Y` wins over every other option, so what follows it has to be a check that is known. `-Y $OP` may be anything.
      if (does.startsWith('sign') || (set.has('Y') && !CHECKS.test(does))) return 'signing with an SSH key'
      const isReader = [...'lLFRHBeiy'].some(letter => set.has(letter)) || CHECKS.test(does)
      const makes = [...'tApcKN'].some(letter => set.has(letter)) || argv.some(word => MAKES_KEYS.test(word))
      if (!isReader || makes) return 'making or changing an SSH key'
    }
    const git = gitArgs(argv)
    if (git?.sub === 'config' && git.args.some(arg => /^(?:gpg(?:\.|$)|user\.signingkey$)/i.test(arg)) && !readsSetting(git.args, false)) {
      return 'changing the key or the program git signs with'
    }
  }
  if (isIndirect && /-[A-Za-z]*Y["',\s]*[sS][iI][gG][nN]/.test(text)) return 'signing with an SSH key'
  if (isIndirect && /\bssh-keygen(?:\.exe)?\b["',\s]+(?:[^|;&\n]*\s)?-(?:t|A|p|c|K|N)\b/.test(text)) return 'making or changing an SSH key'
  // A search for such a text, or a commit message that holds it, signs nothing.
  const isHarmless = (part: Part) => {
    const git = gitArgs(part.argv)
    if (git) return git.isPlain && (READS_GIT.test(git.sub) || WRITES_GIT_MESSAGE.test(git.sub))
    if (part.argv[0] === 'gh') return WRITES_HOST_MESSAGE.test(part.argv.slice(1, 3).join(' '))
    return part.argv.length === 0 || READS_ONLY.test(part.argv[0] ?? '')
  }
  const isReading = !command.isOpaque && command.parts.every(part => part.writesTo.length === 0 && isHarmless(part))
  if (!isReading && marks.some(mark => text.includes(mark))) return 'signing an approval'
  return ''
}

/** A branch the command may be on at some point. `name` is '' for the one that is active when it starts. */
export type OnBranch = {
  name: string
  /** False when the word may also be a file, as in `git checkout name`. */
  isBranch: boolean
  /** True when the rest runs only if the switch worked. */
  isRequired: boolean
}

type Git = { sub: string; args: string[] }

const words = (args: readonly string[], takesValue = /(?!)/) => args.filter((arg, at) => (arg === '-' || !arg.startsWith('-')) && !takesValue.test(args[at - 1] ?? ''))

/** The branch a `git switch` or `git checkout` goes to. */
function switchTo({ sub, args }: Git): { name: string; isBranch: boolean; from?: string } | undefined {
  if (sub !== 'switch' && sub !== 'checkout') return undefined
  const at = args.findIndex(arg => /^(?:-[cCbB]|--create|--force-create|--orphan)$/.test(arg))
  if (at >= 0) return { name: args[at + 1] ?? '', isBranch: true, from: words(args.slice(at + 2))[0] ?? 'HEAD' }
  const named = words(args)
  if (named.length !== 1 || (args.includes('--') && args.at(-1) !== '--')) return undefined
  return { name: named[0] ?? '', isBranch: sub === 'switch' }
}

/** Branches this command points somewhere else without being on them, such as `git branch -f main work`. */
function moves({ sub, args }: Git): { name: string; ref: string }[] {
  const named = words(args)
  if (sub === 'branch' && args.some(arg => /^(?:-f|--force)$/.test(arg))) return [{ name: named[0] ?? '', ref: named[1] ?? 'HEAD' }]
  if (sub === 'branch' && args.some(arg => /^(?:-[mMcC]|--move|--copy)$/.test(arg))) return [{ name: named.at(-1) ?? '', ref: named.length > 1 ? (named[0] ?? '') : 'HEAD' }]
  if (sub === 'update-ref') return [{ name: (named[0] ?? '').replace(/^refs\/heads\//, ''), ref: named[1] ?? '' }]
  if (sub === 'fetch' || sub === 'pull') {
    return named.slice(1).flatMap(spec => {
      const [from = '', to = ''] = spec.replace(/^\+/, '').split(':')
      return to === '' ? [] : [{ name: to.replace(/^refs\/heads\//, ''), ref: named[0] === '.' ? from : `${named[0]}/${from.replace(/^refs\/heads\//, '')}` }]
    })
  }
  return []
}

/** What a command brings into the branch it is on. */
function bringsIn({ sub, args }: Git): string[] {
  if (args.some(arg => /^--(?:abort|continue|quit|skip)$/.test(arg))) return []
  if (sub === 'merge') return words(args, /^-[mFsX]$/)
  if (sub === 'rebase') return words(args, /^-[sXxC]$/)
  if (sub === 'cherry-pick') return words(args, /^-[mX]$/)
  if (sub === 'reset' && args.some(arg => /^--(?:hard|soft|mixed|merge|keep)$/.test(arg))) return words(args).slice(0, 1)
  if (sub === 'pull') return words(args, /^-[sX]$/).slice(1).map(spec => `${words(args)[0]}/${spec.replace(/^\+/, '').split(':')[0]}`)
  return []
}

/** Git commands after which a commit or a branch is not what it was before the command line ran. */
const CHANGES_COMMITS = /^(?:commit|merge|rebase|reset|pull|fetch|cherry-pick|revert|am|push|switch|checkout|branch|update-ref|stash)$/

/** Settings that decide where a plain `git push` goes. */
const STEERS_PUSH = (git: { sub: string; args: readonly string[] }) =>
  (git.sub === 'config' && git.args.some(arg => /^(?:push|remote|branch|url|include)\w*\./i.test(arg))) ||
  (git.sub === 'branch' && git.args.some(arg => /^(?:-u|--set-upstream-to(?:=.*)?)$/.test(arg))) ||
  (git.sub === 'remote' && /^(?:add|set-url|rename)$/.test(git.args[0] ?? ''))

/**
 * A merge this command asks for, for the release gate to compare with what was
 * approved. `after` holds the git commands before it on the same line: the gate
 * looks at git before any of them has run.
 */
export type Merge =
  | { kind: 'pr'; argv: string[]; dir: string; after: string[] }
  | { kind: 'merge'; ref: string; dir: string; on: OnBranch[]; after: string[] }
  | { kind: 'push'; remote: string; specs: string[]; dir: string; on: OnBranch[]; isForced: boolean; after: string[] }
  /** `byPerson` is set where only a person can merge, because the code host is not one that can be checked. */
  | { kind: 'unreadable'; what: string; byPerson?: true }

const GIT_KNOWN = new Set(
  (
    'add am annotate apply archive bisect blame branch bugreport bundle cat-file check-attr check-ignore check-mailmap check-ref-format ' +
    'checkout checkout-index cherry cherry-pick clean clone commit commit-graph commit-tree config count-objects describe diff diff-files ' +
    'diff-index diff-tree difftool fetch filter-branch filter-repo flow for-each-ref format-patch fsck gc grep hash-object help init ' +
    'interpret-trailers lfs log ls-files ls-remote ls-tree maintenance merge merge-base merge-file merge-tree mergetool mktree mv name-rev ' +
    'notes pack-refs prune pull push range-diff read-tree rebase reflog remote repack replace request-pull rerere reset restore rev-list ' +
    'rev-parse revert rm shortlog show show-branch show-ref sparse-checkout stash status stripspace submodule switch symbolic-ref tag ' +
    'update-index update-ref var verify-commit verify-tag version whatchanged worktree write-tree'
  ).split(' '),
)

export function merges(command: Command, text: string): Merge[] {
  const found: Merge[] = []
  const here: OnBranch = { name: '', isBranch: true, isRequired: true }
  const on = new Map<string, OnBranch[]>()
  const after: string[] = []
  let dir = ''
  for (const part of command.parts) {
    const argv = part.argv
    if (argv[0] === 'cd' || argv[0] === 'pushd') dir = join(dir, argv[1] ?? '')
    const git = gitArgs(argv)
    const where = join(dir, git?.dir ?? '')
    if (git) {
      const now = on.get(where) ?? [here]
      for (const ref of bringsIn(git)) found.push({ kind: 'merge', ref, dir: where, on: now, after: [...after] })
      for (const { name, ref } of moves(git)) found.push({ kind: 'merge', ref, dir: where, on: [{ name, isBranch: true, isRequired: true }], after: [...after] })
      const to = switchTo(git)
      if (to) {
        const next = { name: to.name, isBranch: to.isBranch, isRequired: part.then === '&&' }
        on.set(where, [...now, next])
        if (to.from !== undefined) found.push({ kind: 'merge', ref: to.from, dir: where, on: [next], after: [...after] })
      }
    }
    if (git?.sub === 'push') {
      const takesValue = /^(?:-o|--push-option|--repo|--receive-pack|--exec)$/
      const words = git.args.filter((arg, at) => !arg.startsWith('-') && !takesValue.test(git.args[at - 1] ?? ''))
      const isDelete = git.args.some(arg => arg === '-d' || arg === '--delete')
      found.push({
        kind: 'push',
        remote: words[0] ?? '',
        specs: words.slice(1).map(one => (isDelete ? `:${one}` : one)),
        dir: where,
        on: on.get(where) ?? [here],
        isForced: git.args.some(arg => /^(?:-\w*f\w*|--force(?:-with-lease|-if-includes)?(?:=.*)?)$/.test(arg)),
        after: [...after, ...(git.isPlain ? [] : ['-c'])],
      })
    }
    if (git && git.sub !== '' && !GIT_KNOWN.has(git.sub)) found.push({ kind: 'unreadable', what: `\`git ${git.sub}\`, which is not a git command I know (an alias?)` })
    const words = plain(argv)
    if (words[0] === 'gh' && words[1] === 'pr' && words[2] === 'merge') found.push({ kind: 'pr', argv, dir, after: [...after] })
    if (words[0] === 'glab' && words[1] === 'mr' && /^(?:merge|accept)$/.test(words[2] ?? '')) found.push({ kind: 'unreadable', what: '`glab mr merge`', byPerson: true })
    // Other code hosts: only GitHub pull requests can be compared with the approved release.
    if (words[0] === 'az' && words[1] === 'repos' && words[2] === 'pr' && /^(?:update|create)$/.test(words[3] ?? '')) {
      const isCompleting = argv.some(
        (word, at) =>
          /^--status=completed$/i.test(word) ||
          (word === '--status' && /^completed$/i.test(argv[at + 1] ?? '')) ||
          (/^--auto-complete(?:=|$)/.test(word) && !/^(?:false|off|no|0)$/i.test(word.split('=')[1] ?? argv[at + 1] ?? '')),
      )
      if (isCompleting) found.push({ kind: 'unreadable', what: 'a merge on Azure DevOps', byPerson: true })
    }
    if (words[0] === 'aws' && words[1] === 'codecommit' && /^merge-/.test(words[2] ?? '')) found.push({ kind: 'unreadable', what: 'a merge on AWS CodeCommit', byPerson: true })
    // `xargs git` and `parallel git` take git's words from their input, so what git does cannot be read.
    if (words[0] === 'xargs' || words[0] === 'parallel') {
      const at = argv.findIndex((word, i) => i > 0 && /^(?:git|gh|glab)(?:\.exe|\.cmd)?$/i.test(word.split('/').at(-1) ?? ''))
      const isGit = at > 0 && /^git/i.test(argv[at]?.split('/').at(-1) ?? '')
      const inner = isGit ? gitArgs(['git', ...argv.slice(at + 1)]) : undefined
      if (at > 0 && (!isGit || inner?.sub === '' || CHANGES_COMMITS.test(inner?.sub ?? '') || inner?.sub === 'tag')) {
        found.push({ kind: 'unreadable', what: `\`${words[0]}\` running ${isGit ? 'git' : 'gh or glab'} with words from its input` })
      }
    }
    if ((words[0] === 'gh' || words[0] === 'glab') && words[1] === 'api' && MERGES_BY_API.test(argv.join(' '))) {
      found.push({ kind: 'unreadable', what: 'a merge or a write through the API' })
    }
    if (apiByHand(argv) && MERGES_BY_API.test(argv.join(' '))) found.push({ kind: 'unreadable', what: 'a merge or a write through the API' })
    // In `G=git; $G push`, the program itself cannot be read.
    if (/[$`]/.test(argv[0] ?? '') && argv.some(word => /^(?:push|merge|api)$/.test(word))) found.push({ kind: 'unreadable', what: `\`${argv[0]}\`` })
    if (git && CHANGES_COMMITS.test(git.sub)) after.push(git.sub)
    if (git && STEERS_PUSH(git)) after.push('config')
  }
  if (command.isOpaque || command.parts.some(part => runsText(part.argv))) {
    const whole = squash(withoutQuotedText(text))
    if (found.length === 0 && /\bgh\b[^|;&]*\bpr\b[^|;&]*\bmerge\b|\bgit\b[^|;&]*\s(?:merge|push)(?![\w-])|mergePullRequest|\bgerrit\s+review\b[^|;&]*\s(?:--submit|-s)\b/.test(whole)) {
      found.push({ kind: 'unreadable', what: 'a merge or a push inside another command' })
    }
  }
  return found
}

function join(base: string, more: string): string {
  if (more === '' || more === '.') return base
  return /^[/~$]|^[A-Za-z]:/.test(more) || base === '' ? more : `${base}/${more}`
}

/** A command without `2>&1` and `> /dev/null`, which do not change what it does. */
function bare(raw: string): string {
  return squash(raw.replace(/\s*(?:2>&1|>\s*\/dev\/null)(?=\s|$)/g, ' '))
}

const READERS = /^(?:cd|pwd|ls|echo|printf|true|false|:|cat|head|tail|wc|date|sleep|which|command|test|\[|grep|rg|jq|sort|cut|tr|basename|dirname|diff)$/
const SAFE_VARIABLE = /^(?:CI|NODE_ENV|LANG|LC_\w+|TZ|NO_COLOR|FORCE_COLOR)=/
const GIT_WHILE_LOCKED = /^(?:fetch|pull|add|commit|switch|branch|worktree|push|merge|status|log|diff|show|remote|rev-parse|ls-files|ls-remote|merge-base|blame|describe|shortlog|rev-list|cat-file|tag)$/
const STASH_WHILE_LOCKED = /^(?:|push|save|pop|apply|list|show)$/
const GH_WHILE_LOCKED = /^(?:pr (?:create|view|list|checks|comment|edit|ready|diff|status|merge|review|reopen|update-branch)|issue (?:create|view|list|comment|edit|close|reopen|status)|run (?:view|list|watch|rerun)|repo view|auth status|label list|workflow (?:list|view))$/

/**
 * Whether a command may run while the code is locked: reading, saving records
 * to git, talking to the code host, and the checks in `allowed`, exactly as
 * they are written. Returns the part that may not, or ''.
 * Merges, pushes, tags and deploys are judged apart, before this.
 */
export function lockedRefusal(command: Command, allowed: readonly string[], recordsDir: string, whole = '', root = ''): string {
  const known = new Set(allowed.map(bare).filter(Boolean))
  if (whole !== '' && known.has(bare(whole))) return ''
  if (command.isOpaque) return 'it holds `$(…)`, a subshell, a `<<` text or an open quote, so what it does cannot be read'
  for (const part of command.parts) {
    if (part.writesTo.length > 0) return `it writes to ${part.writesTo.map(one => `\`${one}\``).join(', ')}`
    if (part.env.every(one => SAFE_VARIABLE.test(one)) && known.has(bare(part.raw.replace(/^(?:[A-Z_]+=\w*\s+)+/, '')))) continue
    const unsafe = part.env.find(one => !SAFE_VARIABLE.test(one))
    if (unsafe) return `it sets \`${unsafe.split('=')[0]}\``
    if (part.argv.length === 0) continue
    const name = part.argv[0] ?? ''
    if (READERS.test(name) && !part.argv.some(arg => WRITES_BY_OPTION.test(arg) || (name === 'sort' && arg.startsWith('-o')))) continue
    // What setup runs to show a person their public keys.
    if (showsKeys(part.argv)) continue
    const git = gitArgs(part.argv)
    if (git && /^(?:git|\/.*)$/.test(name)) {
      const isRisky = git.args.some(arg => WRITES_BY_OPTION.test(arg) || /^--(?:upload-pack|receive-pack|exec)\b|^ext::|^--ext-diff/.test(arg))
      const isForced = git.sub === 'switch' && git.args.some(arg => /^(?:-f|--force|--discard-changes)$/.test(arg))
      if (git.isPlain && !isRisky && !isForced && GIT_WHILE_LOCKED.test(git.sub)) continue
      if (git.isPlain && git.sub === 'stash' && STASH_WHILE_LOCKED.test(git.args.find(arg => !arg.startsWith('-')) ?? '')) continue
      // Reading a setting, as setup does to find the key git signs with.
      if (git.isPlain && !isRisky && git.sub === 'config' && readsSetting(git.args, true)) continue
      if (git.isPlain && git.sub === 'checkout' && /^-[bB]$/.test(git.args[0] ?? '')) continue
      return `\`git ${git.sub}\` can change files`
    }
    if (name === 'gh' && GH_WHILE_LOCKED.test(part.argv.slice(1, 3).join(' '))) continue
    if (name === 'mkdir') {
      const dirs = part.argv.slice(1).filter(arg => !arg.startsWith('-'))
      if (dirs.every(dir => `${(root === '' ? dir : dir.replace(`${root}/`, '')).replace(/^\.\//, '')}/`.startsWith(`${recordsDir}/`) && !dir.includes('..'))) continue
    }
    return `\`${part.raw.slice(0, 80)}\` can change files`
  }
  return ''
}

/** The files this command writes with `>`, as typed, or undefined when it also does anything else that the lock refuses. */
export function plainWrites(command: Command, recordsDir: string, root: string): string[] | undefined {
  const targets: string[] = []
  let dir = ''
  for (const part of command.parts) {
    if (part.argv[0] === 'cd') dir = join(dir, part.argv[1] ?? '~')
    for (const one of part.writesTo) {
      if (part.loose.includes(one) || /\\|(?:^|\/)\.\.(?:\/|$)/.test(one)) return undefined
      targets.push(join(dir, one))
    }
  }
  if (targets.length === 0 || /[$`*?{}[\]~\\]/.test(dir)) return undefined
  // After a `cd` that fails, only `&&` keeps the rest from running in the wrong folder.
  if (dir !== '' && command.parts.slice(0, -1).some(part => part.then !== '&&')) return undefined
  const rest = { ...command, parts: command.parts.map(part => ({ ...part, writesTo: [] })) }
  return lockedRefusal(rest, [], recordsDir, '', root) === '' ? targets : undefined
}

export type CleanUp = { path: string; how: 'rm' | 'restore' | 'clean' }

/** What a clean-up command puts back or removes, or undefined when it does anything else. */
export function cleanUpTargets(command: Command): CleanUp[] | undefined {
  if (command.isOpaque) return undefined
  const targets: CleanUp[] = []
  for (const part of command.parts) {
    if (part.writesTo.length > 0) return undefined
    const git = gitArgs(part.argv)
    let how: CleanUp['how'] = 'restore'
    let args: string[]
    if (part.argv[0] === 'rm') {
      how = 'rm'
      args = part.argv.slice(1).filter(arg => !/^(?:-[rRfv]+|--|--recursive|--force)$/.test(arg))
    } else if (git?.isPlain && git.sub === 'restore') args = git.args.filter(arg => !/^(?:--staged|--worktree|-S|-W|-SW|-q|--|--source=[\w./~^@-]+)$/.test(arg))
    else if (git?.isPlain && git.sub === 'checkout' && git.args[0] === '--') args = git.args.slice(1)
    else if (git?.isPlain && git.sub === 'clean') {
      how = 'clean'
      args = git.args.filter(arg => !/^(?:-[fdqx]+|--force|--)$/.test(arg))
    } else return undefined
    if (args.length === 0 || args.some(arg => arg.startsWith('-') || part.loose.includes(arg))) return undefined
    targets.push(...args.map(path => ({ path: path.replace(/\/+$/, ''), how })))
  }
  return targets.length > 0 ? targets : undefined
}

/**
 * Which check this command runs. `isExact` when it runs that check and nothing
 * else, so its exit code is the check's own and can be evidence.
 */
export function checkRun(text: string, checks: readonly string[]): { check: string; isExact: boolean; dir: string } | undefined {
  const command = parse(text)
  const ordered = [...checks].sort((a, b) => b.length - a.length)
  const real = command.parts.filter((part, at) => !(at === 0 && part.argv[0] === 'cd' && part.then === '&&'))
  const dir = real.length < command.parts.length ? (command.parts[0]?.argv[1] ?? '~') : ''
  const only = real.length === 1 && /^;?$/.test(real[0]?.then ?? '') ? real[0] : undefined
  const whole = squash(text)
  for (const check of ordered) {
    const wanted = squash(check)
    if (wanted === '') continue
    if (whole === wanted) return { check, isExact: true, dir: '' }
    if (only && !command.isOpaque && bare(only.raw) === bare(wanted)) return { check, isExact: true, dir }
    // The same words with `CI=1` or `timeout 60` before them end with the check's own exit code.
    const typed = parse(wanted)
    const same = typed.parts.length === 1 && !typed.isOpaque ? typed.parts[0] : undefined
    if (
      only && same && !command.isOpaque && only.writesTo.length === 0 && same.writesTo.length === 0 && same.env.length === 0 &&
      only.env.every(one => SAFE_VARIABLE.test(one)) && JSON.stringify(only.argv) === JSON.stringify(same.argv) &&
      JSON.stringify(only.loose) === JSON.stringify(same.loose)
    ) return { check, isExact: true, dir }
  }
  for (const check of ordered) {
    if (check && command.parts.some(part => bare(part.raw) === bare(check))) return { check, isExact: false, dir }
  }
  return undefined
}
