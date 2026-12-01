import { describe, expect, it } from 'vitest';
// @ts-expect-error plain browser module without types
import { renderMarkdown } from '../../web/src/lib/markdown.js';
describe('memory Markdown rendering', () => {
  it('renders the shapes memory files use', () => {
    const html = renderMarkdown(
      '# 2026-10-22\n\n## 07:40\nChecked **214 targets**; spend `$1,900`.\n\n- one\n- two\n\n1. first\n2. second',
    );
    expect(html).toBe(
      '<h1>2026-10-22</h1>\n<h2>07:40</h2>\n<p>Checked <strong>214 targets</strong>; spend <code>$1,900</code>.</p>\n<ul><li>one</li><li>two</li></ul>\n<ol><li>first</li><li>second</li></ol>',
    );
  });
  it('never passes HTML or links through', () => {
    const html = renderMarkdown(
      '<script>alert(1)</script>\n[x](javascript:alert(1)) <img src=x onerror=1>',
    );
    expect(html).not.toMatch(/<script|<img|<a /);
    expect(html).toContain('&lt;script&gt;');
  });
});
