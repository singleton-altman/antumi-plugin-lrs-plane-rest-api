import { describe, expect, it } from 'vitest'
import { commentHtml, htmlToMarkdown, markdownToHtml } from './markdown.js'

describe('Plane markdown conversion', () => {
  it('turns Plane HTML into markdown and drops scripts', () => {
    const markdown = htmlToMarkdown('<h1>Fix login</h1><p>Hello <strong>world</strong>.</p><script>alert(1)</script><ul><li>One</li><li>Two</li></ul>')
    expect(markdown).toContain('# Fix login')
    expect(markdown).toContain('**world**')
    expect(markdown).toContain('-   One')
    expect(markdown).not.toContain('alert(1)')
  })

  it('escapes raw HTML and renders safe markdown blocks', () => {
    const html = markdownToHtml('## Summary\n\nUse <script>alert(1)</script> and **bold**.\n\n```ts\nconst a = 1 < 2\n```\n\n- one\n- two\n\n[ok](https://example.com/a?x=1&y=2)\n[bad](javascript:alert(1))')
    expect(html).toContain('<h2>Summary</h2>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<pre><code class="language-ts">const a = 1 &lt; 2</code></pre>')
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>')
    expect(html).toContain('<a href="https://example.com/a?x=1&amp;y=2">ok</a>')
    expect(html).toContain('[bad](javascript:alert(1))')
    expect(html).not.toContain('href="javascript:')
  })

  it('writes mentions as Plane mention components', () => {
    const html = commentHtml('Please check.', [{ id: 'u1', name: 'Ann <PM>' }])
    expect(html).toContain('<mention-component')
    expect(html).toContain('entity_identifier="u1"')
    expect(html).toContain('entity_name="user_mention"')
    expect(html).toContain('@Ann &lt;PM&gt;')
    expect(html).toContain('<p>Please check.</p>')
  })
})
