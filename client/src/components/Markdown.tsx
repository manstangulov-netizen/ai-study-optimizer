import { memo, useMemo } from 'react';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import hljs from 'highlight.js/lib/common';

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const language = (lang || '').trim().split(/\s+/)[0];
      let html: string;
      try {
        html = language && hljs.getLanguage(language) ? hljs.highlight(text, { language }).value : hljs.highlightAuto(text).value;
      } catch {
        html = text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
      }
      return `<pre class="code"><div class="code-lang">${language || 'code'}</div><code class="hljs">${html}</code></pre>`;
    },
    html({ text }) {
      // never render raw HTML from the model — show it as text
      return text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
    },
    link({ href, text }) {
      const safe = /^(https?:|mailto:)/i.test(href || '') ? href : '#';
      return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
  },
});

function renderMath(src: string, display: boolean) {
  try {
    return katex.renderToString(src, { displayMode: display, throwOnError: false, output: 'html', trust: false, strict: 'ignore' });
  } catch {
    return src;
  }
}

/** Markdown → sanitized HTML with KaTeX math ($…$, $$…$$, \(…\), \[…\]) and highlighted code. */
export function renderMarkdown(text: string): string {
  const math: string[] = [];
  const put = (html: string) => `@@MATH${math.push(html) - 1}@@`;
  // keep code untouched while extracting math
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  const prepared = parts.map((p, i) => {
    if (i % 2 === 1) return p;
    return p
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => put(renderMath(m.trim(), true)))
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => put(renderMath(m.trim(), true)))
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => put(renderMath(m.trim(), false)))
      .replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])/g, (_, pre, m) => pre + put(renderMath(m, false)));
  }).join('');
  const html = marked.parse(prepared, { async: false }) as string;
  const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'rel'] });
  return clean.replace(/@@MATH(\d+)@@/g, (_, i) => math[Number(i)] ?? '');
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
});
