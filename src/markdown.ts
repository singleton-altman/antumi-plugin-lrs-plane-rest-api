import { randomUUID } from 'node:crypto'
import TurndownService from 'turndown'

let converter: TurndownService | undefined

function turndown(): TurndownService {
  if (!converter) {
    converter = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
    converter.remove(['script', 'style', 'iframe', 'object', 'embed'])
  }
  return converter
}

export function htmlToMarkdown(html: string | undefined): string {
  const value = html?.trim()
  if (!value) return ''
  return turndown().turndown(value).trim()
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function safeUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') return url.href
    return null
  } catch {
    return null
  }
}

function inline(value: string): string {
  let text = escapeHtml(value)
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>')
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label: string, href: string) => {
    const url = safeUrl(href.replace(/&amp;/g, '&'))
    return url ? `<a href="${escapeHtml(url)}">${label}</a>` : match
  })
  return text
}

function isBlockStart(value: string): boolean {
  return /^(#{1,6}\s|```)/.test(value)
    || /^\s*[-*+]\s+/.test(value)
    || /^\s*\d+[.)]\s+/.test(value)
}

export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: string[] = []
  let at = 0
  while (at < lines.length) {
    const line = lines[at] ?? ''
    if (!line.trim()) {
      at += 1
      continue
    }

    const fence = /^```([A-Za-z0-9_+.-]*)\s*$/.exec(line)
    if (fence) {
      const code: string[] = []
      at += 1
      while (at < lines.length && !/^```\s*$/.test(lines[at] ?? '')) {
        code.push(lines[at] ?? '')
        at += 1
      }
      if (at < lines.length) at += 1
      const language = fence[1] ? ` class="language-${escapeHtml(fence[1])}"` : ''
      blocks.push(`<pre><code${language}>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1]?.length ?? 1
      blocks.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`)
      at += 1
      continue
    }

    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (bullet || ordered) {
      const tag = bullet ? 'ul' : 'ol'
      const pattern = bullet ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/
      const items: string[] = []
      while (at < lines.length) {
        const item = pattern.exec(lines[at] ?? '')
        if (!item) break
        items.push(`<li>${inline(item[1] ?? '')}</li>`)
        at += 1
      }
      blocks.push(`<${tag}>${items.join('')}</${tag}>`)
      continue
    }

    const paragraph: string[] = [line]
    at += 1
    while (at < lines.length && (lines[at] ?? '').trim() && !isBlockStart(lines[at] ?? '')) {
      paragraph.push(lines[at] ?? '')
      at += 1
    }
    blocks.push(`<p>${paragraph.map(inline).join('<br>')}</p>`)
  }
  return blocks.join('\n')
}

export type CommentMention = { id: string; name: string }

export function commentHtml(markdown: string, mentions: readonly CommentMention[]): string {
  const body = markdownToHtml(markdown) || '<p></p>'
  if (!mentions.length) return body
  const tags = mentions.map((mention) => {
    const id = escapeHtml(randomUUID())
    const member = escapeHtml(mention.id)
    const name = escapeHtml(mention.name || mention.id)
    return `<mention-component id="${id}" entity_identifier="${member}" entity_name="user_mention">@${name}</mention-component>`
  })
  return `<p>${tags.join(' ')}</p>${body}`
}
