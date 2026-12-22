// @vitest-environment jsdom
/** Task memos shown as Markdown without an external library (ADR-0076). */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import MarkdownText from './MarkdownText';

const html = (source: string) => render(<MarkdownText>{source}</MarkdownText>).container.innerHTML;

afterEach(cleanup);

describe('MarkdownText', () => {
  it.each([
    ['headings', '# 見出し\n本文', '<h1>見出し</h1><p>本文</p>'],
    ['underlined headings', '大\n===\n中\n---', '<h1>大</h1><h2>中</h2>'],
    ['nested lists', '- a\n- b\n  - c\n- d', '<ul><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ul>'],
    ['numbered lists', '3. a\n4. b', '<ol start="3"><li>a</li><li>b</li></ol>'],
    ['empty items', '- a\n- \n- b', '<ul><li>a</li><li></li><li>b</li></ul>'],
    ['loose lists', '- a\n\n- b', '<ul><li><p>a</p></li><li><p>b</p></li></ul>'],
    ['bold, italic and code', '**太** *斜* `x*y*`', '<p><strong>太</strong> <em>斜</em> <code>x*y*</code></p>'],
    ['bold around Japanese brackets', '**「太字」**です', '<p><strong>「太字」</strong>です</p>'],
    ['names with underscores', 'snake_case_name', '<p>snake_case_name</p>'],
    ['multiplication', '2 * 3 * 4', '<p>2 * 3 * 4</p>'],
    ['links', '[a](https://a.example/?x=1 "t")', '<p><a href="https://a.example/?x=1" title="t">a</a></p>'],
    ['line breaks', 'a  \nb', '<p>a<br>b</p>'],
    ['quotes', '> a\n> - b', '<blockquote><p>a</p><ul><li>b</li></ul></blockquote>'],
    ['code blocks', '```js\na\n\n# b\n```\nc', '<pre><code>a\n\n# b</code></pre><p>c</p>'],
    ['rules', 'a\n\n---', '<p>a</p><hr>'],
    ['escapes', '\\*a\\*', '<p>*a*</p>'],
  ])('shows %s', (_name, source, expected) => {
    expect(html(source)).toBe(expected);
  });

  it('shows raw HTML as text', () => {
    const { container } = render(<MarkdownText>{'<script>alert(1)</script><img src=x onerror=alert(1)>'}</MarkdownText>);
    expect(container.querySelector('script, img')).toBeNull();
    expect(container.textContent).toBe('<script>alert(1)</script><img src=x onerror=alert(1)>');
  });

  it.each(['javascript:alert(1)', 'JaVaScRiPt:alert(1)', '<java script:alert(1)>', '<\u0001javascript:alert(1)>', 'data:text/html,x', 'vbscript:x'])(
    'does not link or load %s',
    url => {
      const { container } = render(<MarkdownText>{`[label](${url}) ![alt](${url})`}</MarkdownText>);
      expect(container.querySelector('a, img')).toBeNull();
      expect(container.textContent).toBe('label alt');
    },
  );

  it.each(['>'.repeat(10_000), '['.repeat(10_000), '- '.repeat(5_000), '**a *b '.repeat(2_000)])('survives deep nesting', source => {
    expect(() => html(source)).not.toThrow();
  });
});
