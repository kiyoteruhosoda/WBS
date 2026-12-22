/**
 * Parser for the Markdown used in task memos (ADR-0076).
 *
 * Supported: headings, paragraphs, lists, quotes, code, rules, bold, italic, links, images and
 * hard line breaks. Anything else (raw HTML included) stays as plain text.
 */
export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'break' }
  | { kind: 'strong' | 'emphasis'; children: Inline[] }
  | { kind: 'link'; href: string; title?: string; children: Inline[] }
  | { kind: 'image'; src: string; title?: string; alt: string };

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { kind: 'paragraph'; children: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; children: Block[] }
  | { kind: 'list'; ordered: boolean; start: number; loose: boolean; items: Block[][] }
  | { kind: 'rule' };

/** Deeper nesting is shown as plain text, so hostile input cannot exhaust the stack. */
const MAX_DEPTH = 16;

const FENCE = /^ {0,3}(`{3,}|~{3,})([^`]*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-*+]|(\d{1,9})[.)])( {1,4}(?=\S)| *$| (?= ))/;
const INDENTED = /^ {4}/;

const isBlank = (line: string) => line.trim() === '';

/** Whether a line starts a new block even right after paragraph text. */
function interruptsParagraph(line: string): boolean {
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)) return true;
  const item = ITEM.exec(line);
  return item !== null && item[0].length < line.length && (item[3] === undefined || item[3] === '1');
}

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(source.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), 0);
}

function parseBlocks(lines: string[], depth: number): Block[] {
  if (depth > MAX_DEPTH) return [{ kind: 'paragraph', children: [{ kind: 'text', text: lines.join('\n') }] }];
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    if (isBlank(lines[at])) {
      at += 1;
      continue;
    }
    const [block, next] = parseBlock(lines, at, depth);
    blocks.push(block);
    at = next;
  }
  return blocks;
}

function parseBlock(lines: string[], at: number, depth: number): [Block, number] {
  const line = lines[at];
  if (INDENTED.test(line)) return parseIndentedCode(lines, at);
  const fence = FENCE.exec(line);
  if (fence) return parseFence(lines, at, fence[1]);
  const heading = HEADING.exec(line);
  if (heading) {
    const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6;
    return [{ kind: 'heading', level, children: parseInline(heading[2] ?? '') }, at + 1];
  }
  if (RULE.test(line)) return [{ kind: 'rule' }, at + 1];
  if (QUOTE.test(line)) return parseQuote(lines, at, depth);
  if (ITEM.test(line)) return parseList(lines, at, depth);
  return parseParagraph(lines, at);
}

function parseIndentedCode(lines: string[], at: number): [Block, number] {
  let end = at;
  while (end < lines.length && (INDENTED.test(lines[end]) || isBlank(lines[end]))) end += 1;
  while (isBlank(lines[end - 1])) end -= 1;
  return [{ kind: 'code', text: lines.slice(at, end).map(line => line.slice(4)).join('\n') }, end];
}

function parseFence(lines: string[], at: number, marker: string): [Block, number] {
  const indent = lines[at].length - lines[at].trimStart().length;
  const isClosing = (line: string) => {
    const text = line.trim();
    return !INDENTED.test(line) && text.length >= marker.length && text === marker[0].repeat(text.length);
  };
  let end = at + 1;
  while (end < lines.length && !isClosing(lines[end])) end += 1;
  const strip = new RegExp(`^ {0,${indent}}`);
  const text = lines.slice(at + 1, end).map(line => line.replace(strip, '')).join('\n');
  return [{ kind: 'code', text }, Math.min(end + 1, lines.length)];
}

function parseQuote(lines: string[], at: number, depth: number): [Block, number] {
  const inner: string[] = [];
  let end = at;
  while (end < lines.length) {
    const line = lines[end];
    const continuesText = end > at && !isBlank(line) && !isBlank(inner[inner.length - 1]) && !interruptsParagraph(line);
    if (!QUOTE.test(line) && !continuesText) break;
    inner.push(line.replace(QUOTE, ''));
    end += 1;
  }
  return [{ kind: 'quote', children: parseBlocks(inner, depth + 1) }, end];
}

function parseList(lines: string[], at: number, depth: number): [Block, number] {
  const first = ITEM.exec(lines[at])!;
  const markerOf = (item: RegExpExecArray) => item[2][item[2].length - 1];
  const items: Block[][] = [];
  let loose = false;
  let end = at;
  while (end < lines.length) {
    const item = ITEM.exec(lines[end]);
    if (!item || markerOf(item) !== markerOf(first) || RULE.test(lines[end])) break;
    const itemEnd = findItemEnd(lines, end, contentIndent(item));
    const inner = [lines[end].slice(item[0].length), ...lines.slice(end + 1, itemEnd).map(line => outdent(line, contentIndent(item)))];
    let last = inner.length;
    while (last > 1 && isBlank(inner[last - 1])) last -= 1;
    const children = parseBlocks(inner.slice(0, last), depth + 1);
    const hasNext = itemEnd < lines.length && isSameList(lines[itemEnd], markerOf(first));
    loose ||= (last < inner.length && hasNext) || hasBlankBetweenBlocks(inner.slice(0, last), children);
    items.push(children);
    end = itemEnd;
  }
  const ordered = first[3] !== undefined;
  return [{ kind: 'list', ordered, start: ordered ? Number(first[3]) : 1, loose, items }, end];
}

function isSameList(line: string, marker: string): boolean {
  const item = ITEM.exec(line);
  return item !== null && item[2][item[2].length - 1] === marker && !RULE.test(line);
}

/** Column where an item's text starts. An empty item counts one space after its marker. */
const contentIndent = (item: RegExpExecArray) =>
  item[0].length === item.input.length ? item[1].length + item[2].length + 1 : item[0].length;

const outdent = (line: string, width: number) => {
  const indent = line.length - line.trimStart().length;
  return line.slice(Math.min(indent, width));
};

/** A blank line directly between two blocks of an item makes the list loose; one inside a code block or sublist does not. */
function hasBlankBetweenBlocks(inner: string[], children: Block[]): boolean {
  if (children.length < 2) return false;
  let fence: string | null = null;
  for (let at = 0; at < inner.length - 1; at += 1) {
    const marker = FENCE.exec(inner[at])?.[1] ?? null;
    if (marker) fence = fence === null ? marker : null;
    if (fence === null && isBlank(inner[at]) && !/^ {2}/.test(inner[at + 1]) && !isBlank(inner[at + 1])) return true;
  }
  return false;
}

function findItemEnd(lines: string[], at: number, indent: number): number {
  let end = at + 1;
  while (end < lines.length) {
    const line = lines[end];
    const depth = line.length - line.trimStart().length;
    const continuesText = !isBlank(lines[end - 1]) && !interruptsParagraph(line) && !ITEM.test(line);
    if (!isBlank(line) && depth < indent && !continuesText) break;
    end += 1;
  }
  return end;
}

function parseParagraph(lines: string[], at: number): [Block, number] {
  let end = at + 1;
  while (end < lines.length && !isBlank(lines[end])) {
    const underline = /^ {0,3}(=+|-+) *$/.exec(lines[end]);
    if (underline) {
      const children = parseInline(joinText(lines.slice(at, end)));
      return [{ kind: 'heading', level: underline[1][0] === '=' ? 1 : 2, children }, end + 1];
    }
    if (interruptsParagraph(lines[end])) break;
    end += 1;
  }
  return [{ kind: 'paragraph', children: parseInline(joinText(lines.slice(at, end))) }, end];
}

const joinText = (lines: string[]) => lines.map(line => line.trimStart()).join('\n').trimEnd();

const ESCAPABLE = /[!-/:-@[-`{-~]/;
const LINK_TARGET = /^\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))*))(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/;
const AUTOLINK = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i;

export function parseInline(source: string, depth = 0): Inline[] {
  if (depth > MAX_DEPTH) return [{ kind: 'text', text: source }];
  const nodes: Inline[] = [];
  let text = '';
  const push = (node: Inline) => {
    if (text) nodes.push({ kind: 'text', text });
    text = '';
    nodes.push(node);
  };
  let at = 0;
  while (at < source.length) {
    const found = parseSpan(source, at, depth);
    if (found) {
      if (found.node.kind === 'break') text = text.trimEnd();
      push(found.node);
      at = found.end;
    } else if (source[at] === '\\' && ESCAPABLE.test(source[at + 1] ?? '')) {
      text += source[at + 1];
      at += 2;
    } else {
      // An unmatched run is taken whole, so its tail is not read as a shorter marker.
      const run = /^(`+|\*+|_+)/.exec(source.slice(at, at + 64))?.[0] ?? source[at];
      text += run;
      at += run.length;
    }
  }
  if (text) nodes.push({ kind: 'text', text });
  return nodes;
}

type Span = { node: Inline; end: number };

function parseSpan(source: string, at: number, depth: number): Span | null {
  switch (source[at]) {
    case '`':
      return parseCode(source, at);
    case '*':
    case '_':
      return parseEmphasis(source, at, depth);
    case '[':
      return parseLink(source, at, depth);
    case '!':
      return source[at + 1] === '[' ? parseImage(source, at) : null;
    case '<': {
      const url = AUTOLINK.exec(source.slice(at))?.[1];
      if (!url) return null;
      return { node: { kind: 'link', href: url, children: [{ kind: 'text', text: url }] }, end: at + url.length + 2 };
    }
    case '\\':
      return source[at + 1] === '\n' ? { node: { kind: 'break' }, end: at + 2 } : null;
    case ' ': {
      const spaces = /^ {2,}\n/.exec(source.slice(at))?.[0];
      return spaces ? { node: { kind: 'break' }, end: at + spaces.length } : null;
    }
    default:
      return null;
  }
}

function codeSpanEnd(source: string, at: number): number | null {
  const ticks = /^`+/.exec(source.slice(at))![0];
  let close = source.indexOf(ticks, at + ticks.length);
  while (close !== -1) {
    const run = /^`+/.exec(source.slice(close))![0];
    if (run.length === ticks.length) return close + run.length;
    close = source.indexOf(ticks, close + run.length);
  }
  return null;
}

function parseCode(source: string, at: number): Span | null {
  const end = codeSpanEnd(source, at);
  if (end === null) return null;
  const size = /^`+/.exec(source.slice(at))![0].length;
  const text = source.slice(at + size, end - size).replace(/\n/g, ' ');
  const padded = text.startsWith(' ') && text.endsWith(' ') && text.trim() !== '';
  return { node: { kind: 'code', text: padded ? text.slice(1, -1) : text }, end };
}

function parseEmphasis(source: string, at: number, depth: number): Span | null {
  const marker = source[at];
  const isMarker = (index: number) => source[index] === marker;
  let run = 0;
  while (isMarker(at + run)) run += 1;
  const isWord = (index: number) => /[\p{L}\p{N}]/u.test(source[index] ?? '');
  if (/^\s?$/.test(source[at + run] ?? '') || (marker === '_' && isWord(at - 1))) return null;
  for (const size of [3, 2, 1]) {
    if (run < size) continue;
    const close = findClosing(source, at + size, marker, size, isWord);
    if (close === null) continue;
    const children = parseInline(source.slice(at + size, close), depth + 1);
    if (size === 3) return { node: { kind: 'emphasis', children: [{ kind: 'strong', children }] }, end: close + 3 };
    return { node: { kind: size === 2 ? 'strong' : 'emphasis', children }, end: close + size };
  }
  return null;
}

function findClosing(source: string, from: number, marker: string, size: number, isWord: (index: number) => boolean): number | null {
  let open = 0;
  let at = from;
  while (at < source.length) {
    if (source[at] === '\\') {
      at += 2;
    } else if (source[at] === '`') {
      at = codeSpanEnd(source, at) ?? at + 1;
    } else if (source[at] === marker) {
      let run = 0;
      while (source[at + run] === marker) run += 1;
      const canClose = !/\s/.test(source[at - 1]) && (marker === '*' || !isWord(at + run));
      const canOpen = /\S/.test(source[at + run] ?? '') && /\s/.test(source[at - 1]);
      if (canClose && run >= size && at > from) {
        // A longer run closes the inner spans first, so the outer marker is its tail.
        if (run === size || run === 3) return at + run - size;
      }
      if (canOpen && run === size) open += 1;
      if (open > MAX_DEPTH) return null;
      at += run;
    } else {
      at += 1;
    }
  }
  return null;
}

function closingBracket(source: string, at: number): number | null {
  let open = 0;
  for (let index = at; index < source.length; index += 1) {
    if (source[index] === '\\') index += 1;
    else if (source[index] === '`') index = (codeSpanEnd(source, index) ?? index + 1) - 1;
    else if (source[index] === '[') {
      open += 1;
      if (open > MAX_DEPTH) return null;
    }
    else if (source[index] === ']') {
      open -= 1;
      if (open === 0) return index;
    }
  }
  return null;
}

type Target = { label: string; url: string; title?: string; end: number };

function parseTarget(source: string, at: number): Target | null {
  const close = closingBracket(source, at);
  if (close === null) return null;
  const target = LINK_TARGET.exec(source.slice(close + 1));
  if (!target) return null;
  const url = (target[1] ?? target[2]).replace(/\\([!-/:-@[-`{-~])/g, '$1');
  return { label: source.slice(at + 1, close), url, title: target[3] ?? target[4], end: close + 1 + target[0].length };
}

function parseLink(source: string, at: number, depth: number): Span | null {
  const target = parseTarget(source, at);
  if (!target) return null;
  const children = parseInline(target.label, depth + 1);
  return { node: { kind: 'link', href: target.url, title: target.title, children }, end: target.end };
}

function parseImage(source: string, at: number): Span | null {
  const target = parseTarget(source, at + 1);
  if (!target) return null;
  return { node: { kind: 'image', src: target.url, title: target.title, alt: target.label }, end: target.end };
}
