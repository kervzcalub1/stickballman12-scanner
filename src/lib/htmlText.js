// An HTML email → plain text a person can read (docs/context/order-email-finder.md).
// Many store receipts (Nike's) are sent as HTML only, with no plain-text part at all, so "the
// email's text" has to be made from the HTML. Rows and blocks become lines, cells are spaced,
// tags and styling are dropped. For reading and searching on screen — the receipt parser has
// its own reading of the HTML and does not use this.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', hellip: '…', bull: '•' };
const cp = (n) => { try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; } catch { return ''; } };

export function htmlToText(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, '  ')
    .replace(/<\/?(p|div|tr|table|li|ul|ol|h[1-6]|section|article|header|footer|blockquote|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => cp(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => cp(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/[ ​‌‍﻿͏­]/g, ' ')
    .split('\n').map((l) => l.replace(/[ \t\r\f]+/g, ' ').trim().replace(/ {2,}/g, ' ')).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
