import { describe, expect, it } from 'vitest';
import { DEFAULT_DELIMITERS, type Delimiters } from '@work-diary/shared';
import { placeholderSpans, transformNameAt } from './templateHelp';

const ANGLES: Delimiters = { prefix: '<<', suffix: '>>' };

/** The text of each stretch of `body` that is highlighted. */
const highlighted = (body: string, delimiters = DEFAULT_DELIMITERS) =>
  placeholderSpans(body, delimiters).map(({ start, end }) => body.slice(start, end));

/** What choosing a transform replaces with the cursor at the `^` of `marked`, as `[...]` in the body. */
function offered(marked: string, delimiters = DEFAULT_DELIMITERS): string | undefined {
  const cursor = marked.indexOf('^');
  const body = marked.slice(0, cursor) + marked.slice(cursor + 1);
  const range = transformNameAt(body, cursor, delimiters);
  return range && `${body.slice(0, range.start)}[${body.slice(range.start, range.end)}]${body.slice(range.end)}`;
}

describe('highlighting placeholders', () => {
  it('covers each placeholder whole, transforms included', () => {
    expect(highlighted('Deploy {{svc}} to {{ env | upper }}.\n{{svc}}')).toEqual(['{{svc}}', '{{ env | upper }}', '{{svc}}']);
  });

  it('follows the delimiters it is given', () => {
    expect(highlighted('<<svc>> {{ .Values.image }} {{svc}}', ANGLES)).toEqual(['<<svc>>']);
  });

  it('leaves alone what is not a placeholder', () => {
    expect(highlighted('{{a b}} {{ .x }} {{open\n```mermaid\nA{{hex}}\n```')).toEqual([]);
  });
});

describe('offering transforms', () => {
  it.each([
    ['{{svc|^}}', '{{svc|[]}}'],
    ['{{ svc | ^ }}', '{{ svc | [] }}'],
    ['{{svc | up^}}', '{{svc | [up]}}'],
    ['{{svc | upper | ^', '{{svc | upper | []'],
    ['{{svc | replace("}", "|") | ^}}', '{{svc | replace("}", "|") | []}}'],
    ['a {{one}} b {{two |^', 'a {{one}} b {{two |[]'],
    ['first\n{{svc |^\nlast', 'first\n{{svc |[]\nlast'],
  ])('offers them after a pipe: %s', (marked, expected) => {
    expect(offered(marked)).toBe(expected);
  });

  it('replaces the whole name when the cursor is inside it, keeping arguments and suffix', () => {
    expect(offered('{{svc | up^per}}')).toBe('{{svc | [upper]}}');
    expect(offered('{{svc | rep^lace("a", "b")}}')).toBe('{{svc | [replace]("a", "b")}}');
  });

  it('follows the delimiters it is given', () => {
    expect(offered('<<svc | ^>>', ANGLES)).toBe('<<svc | []>>');
    expect(offered('{{svc | ^}}', ANGLES)).toBeUndefined();
  });

  it('stops a name at a suffix made of name characters', () => {
    expect(offered('[[svc | up^--', { prefix: '[[', suffix: '--' })).toBe('[[svc | [up]--');
  });

  it.each(['[[svc | upper--^', '[[svc | upper-^-'])('offers nothing once such a suffix is passed: %s', (marked) => {
    expect(offered(marked, { prefix: '[[', suffix: '--' })).toBeUndefined();
  });

  it.each([
    ['no pipe', '{{svc ^}}'],
    ['a pipe outside any placeholder', 'a | ^'],
    ['a pipe after a closed placeholder', '{{svc}} | ^'],
    ['a table cell', '| one |^'],
    ['a pipe with no name before it', '{{ |^}}'],
    ['a second pipe straight after one', '{{a ||^}}'],
    ['a pipe inside quotes', '{{svc | replace("|^", "")}}'],
    ['a space after the transform name', '{{svc | upper ^}}'],
    ['a placeholder on an earlier line', '{{svc\n|^'],
    ['a Mermaid fence', '```mermaid\nA{{svc |^'],
  ])('offers nothing at %s', (_name, marked) => {
    expect(offered(marked)).toBeUndefined();
  });

  it('is not taken for a pipe by a prefix that holds one', () => {
    expect(offered('<|up^|>', { prefix: '<|', suffix: '|>' })).toBeUndefined();
  });
});
