// Reading Markdown records. Nothing here touches files, so it is easy to test.

/** Words that mean "we have not decided yet". In small letters, "todo" is an ordinary word. */
const PLACEHOLDER = /\b(?:TODO|FIXME|TBD|tbd)\b|\?{3,}/

/** A template slot somebody left in, such as `[Actor/Subsystem]`. */
const TEMPLATE_SLOT = /\[[A-Za-z][A-Za-z /.|-]{3,}\](?!\()/

export function isBlank(text: string): boolean {
  return text.replace(/[-–—\s*_`|]/g, '') === ''
}

/** What is unfinished in `text`, or '' when nothing is. Code spans are skipped. */
export function unfinished(text: string): string {
  const prose = text.replace(/`[^`]*`/g, ' ')
  return PLACEHOLDER.exec(prose)?.[0] ?? TEMPLATE_SLOT.exec(prose)?.[0] ?? ''
}

export function codeSpans(text: string): string[] {
  return [...text.matchAll(/`([^`\n]+)`/g)].map(m => (m[1] ?? '').trim()).filter(Boolean)
}

export function squash(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

/** `text` ending a sentence: with one full stop, whether it had none or some, unless it ends in `?`, `!` or `…`. */
export function sentence(text: string): string {
  const said = text.trim().replace(/[\s.]+$/, '')
  return said === '' || /[?!…]$/.test(said) ? said : `${said}.`
}

/** The `key: value` lines between the opening `---` marks. */
export function frontmatter(text: string): Record<string, string> {
  const block = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const out: Record<string, string> = {}
  for (const line of (block?.[1] ?? '').split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (pair?.[1]) out[pair[1].toLowerCase()] = (pair[2] ?? '').trim().replace(/^["']|["']$/g, '')
  }
  return out
}

export function firstHeading(text: string): string {
  return squash(/^#\s+(.+)$/m.exec(text)?.[1] ?? '')
}

/** The text without comments, which are for the person writing it. A `#` line in a code block is moved in, so it is no heading. */
export function withoutComments(text: string): string {
  let fence = ''
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map(line => {
      const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? ''
      if (mark && (fence === '' || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence === '' ? mark : ''
      return fence !== '' && line.startsWith('#') ? ` ${line}` : line
    })
    .join('\n')
}

/** The body under the first heading that matches, up to the next heading of its level or above. */
export function section(text: string, heading: RegExp): string | undefined {
  const lines = withoutComments(text).split(/\r?\n/)
  let depth = 0
  const body: string[] = []
  for (const line of lines) {
    const head = /^(#{1,6})\s+(.*)$/.exec(line)
    const level = head?.[1]?.length ?? 0
    if (depth > 0) {
      if (level > 0 && level <= depth) break
      body.push(line)
    } else if (level > 0 && heading.test(head?.[2] ?? '')) {
      depth = level
    }
  }
  return depth > 0 ? body.join('\n').trim() : undefined
}

/** Reads `- **Name:** value` bullets, each with the lines that follow it. With `known`, other bold bullets are part of the text. */
export function fields(text: string, known?: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  let name = ''
  for (const line of text.split(/\r?\n/)) {
    const start = /^\s{0,3}[-*]\s+\*\*([^*]+?):?\*\*:?\s*(.*)$/.exec(line)
    if (start?.[1] && (!known || known.includes(start[1].trim().toLowerCase()))) {
      name = start[1].trim().toLowerCase()
      out[name] = start[2] ?? ''
    } else if (name) {
      out[name] += `\n${line}`
    }
  }
  for (const key of Object.keys(out)) out[key] = (out[key] ?? '').trim()
  return out
}

/** Rows of the first Markdown table in `text`, keyed by lower-case column name. */
export function tableRows(text: string): Record<string, string>[] {
  const cells = (line: string) =>
    line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim())
  const lines = text.split(/\r?\n/).filter(line => /^\s*\|/.test(line))
  const names = cells(lines[0] ?? '').map(name => name.toLowerCase())
  return lines
    .slice(1)
    .filter(line => !/^[\s|:-]+$/.test(line))
    .map(line => {
      const row: Record<string, string> = {}
      cells(line).forEach((cell, at) => (row[names[at] ?? `column ${at + 1}`] = cell))
      return row
    })
}

/**
 * The text a fingerprint is taken of. Ticking a box, other line endings, or a
 * formatter such as Prettier tidying the file is no change of plan, so none of
 * them alters it.
 */
export function canonical(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => {
      const plain = line
        .trim()
        .replace(/^[*+](?=\s)/, '-')
        .replace(/^(-\s+)\[[xX]\]/, '$1[ ]')
        .replace(/(?<![\w`*_])_([^\s_`](?:[^_`]*[^\s_`])?)_(?![\w`*_])/g, '*$1*')
        .replace(/(?<![\w`*_])__([^\s_`](?:[^_`]*[^\s_`])?)__(?![\w`*_])/g, '**$1**')
      if (!plain.startsWith('|')) return plain.replace(/\s+/g, ' ')
      return /^[\s|:-]+$/.test(plain) ? '|-|' : plain.replace(/\s*\|\s*/g, '|').replace(/\s+/g, ' ')
    })
    .filter(Boolean)
    .join('\n')
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export function short(hash: string): string {
  return hash.slice(0, 12)
}
