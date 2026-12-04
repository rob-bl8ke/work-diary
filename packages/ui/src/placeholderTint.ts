import { escapeRegExp, findPlaceholders, type Delimiters } from '@work-diary/shared';
import { useLayoutEffect, type RefObject } from 'react';

/** Under this name the marked stretches are registered, and styled by `::highlight()`. */
const HIGHLIGHT = 'template-placeholder';

/** Elements that keep to a line of text. Any other starts a block, which no mark runs into or out of. */
const INLINE = new Set(['A', 'CODE', 'DEL', 'EM', 'INPUT', 'S', 'SPAN', 'STRONG', 'SUP', 'SUB']);

/** Not the document's own text: a diagram and its source, a code block's controls, words for screen readers. */
const UNMARKED = '.diagram, .code-block-controls, .sr-only';

/** A stretch of the page's text, as the text nodes that make it up. */
function textRuns(root: Element): Text[][] {
  const runs: Text[][] = [[]];
  const endRun = () => runs.push([]);
  const visit = (element: Element) => {
    for (const node of element.childNodes) {
      if (node instanceof Text) runs[runs.length - 1]!.push(node);
      else if (node instanceof Element) {
        const unmarked = node.matches(UNMARKED);
        const breaks = unmarked || !INLINE.has(node.tagName);
        if (breaks) endRun();
        if (!unmarked) visit(node);
        if (breaks) endRun();
      }
    }
  };
  visit(root);
  return runs.filter((run) => run.length > 0);
}

/**
 * Where the placeholders written in a body show in its rendering. What counts as one is read from
 * the Markdown; one that rendering altered, or split with formatting, is not found. Matching is by
 * text, so what only renders as a copy of a placeholder written elsewhere in the body is found too.
 */
function placeholderRanges(root: Element, body: string, delimiters: Delimiters): Range[] {
  const written = new Set(findPlaceholders(body, delimiters).map(({ start, end }) => body.slice(start, end)));
  if (written.size === 0) return [];
  // The longest first, so that one holding another is taken whole.
  const pattern = new RegExp([...written].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'), 'g');
  return textRuns(root).flatMap((nodes) => {
    const text = nodes.map((node) => node.data).join('');
    return [...text.matchAll(pattern)].map((match) => {
      const range = document.createRange();
      const [first, from] = characterAt(nodes, match.index!);
      const [last, to] = characterAt(nodes, match.index! + match[0].length - 1);
      range.setStart(first, from);
      // A range ends after its last character.
      range.setEnd(last, to + 1);
      return range;
    });
  });
}

/** The text node holding the character at `offset` of the joined text, and its place there. */
function characterAt(nodes: Text[], offset: number): [Text, number] {
  let before = 0;
  for (const node of nodes) {
    if (offset < before + node.length) return [node, offset - before];
    before += node.length;
  }
  throw new RangeError(`No character at ${offset}`);
}

/**
 * Tints the placeholders within `root` through the CSS Custom Highlight API, which marks text
 * without touching the elements. Without delimiters, or in a browser lacking the API, nothing is
 * marked. One element at a time can be tinted.
 */
export function usePlaceholderTint(root: RefObject<Element>, body: string, delimiters: Delimiters | undefined) {
  const { prefix, suffix } = delimiters ?? {};
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !prefix || !suffix) return;
    if (typeof Highlight === 'undefined' || !globalThis.CSS?.highlights) return;
    const mark = () => CSS.highlights.set(HIGHLIGHT, new Highlight(...placeholderRanges(element, body, { prefix, suffix })));
    mark();
    // The rendering can change under an unchanged body, as when a link turns out to be broken.
    const changes = new MutationObserver(mark);
    changes.observe(element, { childList: true, characterData: true, subtree: true });
    return () => {
      changes.disconnect();
      CSS.highlights.delete(HIGHLIGHT);
    };
  }, [root, body, prefix, suffix]);
}
