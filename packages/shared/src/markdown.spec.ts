import { describe, expect, it } from 'vitest';
import { markdownNodes } from './index';

describe('walking a parsed body', () => {
  it('visits nodes in the order they appear in the body, a parent before its children', () => {
    const body = '# One\n\n- *two* [three](a.md)\n\n| four |\n| - |\n| ~~five~~ |';

    const seen = [...markdownNodes(body)].map((node) => (node.type === 'text' ? node.value : node.type));

    expect(seen).toEqual([
      'root',
      ...['heading', 'One'],
      ...['list', 'listItem', 'paragraph', 'emphasis', 'two', ' ', 'link', 'three'],
      ...['table', 'tableRow', 'tableCell', 'four', 'tableRow', 'tableCell', 'delete', 'five'],
    ]);
  });

  it('walks a body nested deeper than the call stack allows', () => {
    const depth = 20_000;

    const types = Array.from(markdownNodes(`${'>'.repeat(depth)} bottom`), (node) => node.type);

    expect(types.filter((type) => type === 'blockquote')).toHaveLength(depth);
    expect(types.at(-1)).toBe('text');
    // Parsing this deep takes several seconds.
  }, 30_000);
});
