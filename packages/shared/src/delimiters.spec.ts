import { describe, expect, it } from 'vitest';
import { DEFAULT_DELIMITERS, delimiterProblem, delimitersOf, extractVariables, renderPlaceholders } from './index';

const CUSTOM = { prefix: '@{', suffix: '}' };

describe('validating a pair of delimiters', () => {
  it.each([
    ['@{', '}'],
    ['<<', '>>'],
    ['0123456789', '}'],
    [undefined, undefined],
    ['', ''],
    [null, null],
  ])('accepts %j and %j', (prefix, suffix) => {
    expect(delimiterProblem(prefix, suffix)).toBeUndefined();
  });

  it.each([
    ['only a prefix', '@{', undefined, 'both'],
    ['only a suffix', '', '}', 'both'],
    ['a long prefix', '01234567890', '}', '10 characters'],
    ['a long suffix', '{', '01234567890', '10 characters'],
    ['a newline', '@\n{', '}', 'line break'],
    ['a carriage return', '@{', '}\r', 'line break'],
    ['the same twice', '%%', '%%', 'differ'],
    ['something that is not text', 5, '}', 'text'],
  ])('rejects %s', (_, prefix, suffix, reason) => {
    expect(delimiterProblem(prefix, suffix)).toContain(reason);
  });
});

describe('the delimiters of a template', () => {
  it('are those its frontmatter sets', () => {
    expect(delimitersOf({ 'delimiter-prefix': '@{', 'delimiter-suffix': '}' })).toEqual(CUSTOM);
  });

  it.each([
    ['sets none', {}],
    ['sets only one', { 'delimiter-prefix': '@{' }],
    ['sets an unusable pair', { 'delimiter-prefix': '%', 'delimiter-suffix': '%' }],
  ])('are the defaults when it %s', (_, frontmatter) => {
    expect(delimitersOf(frontmatter)).toEqual(DEFAULT_DELIMITERS);
    expect(DEFAULT_DELIMITERS).toEqual({ prefix: '{{', suffix: '}}' });
  });
});

describe('placeholders under custom delimiters', () => {
  const values = new Map([
    ['svc', 'api'],
    ['helm', 'x'],
    ['Force', 'x'],
  ]);

  it('are found by those delimiters, leaving {{ }} as written', () => {
    const body = 'Deploy @{svc} with {{helm}} and @{ Force = $true }';

    expect(extractVariables(body, CUSTOM)).toEqual(['svc']);
    expect(renderPlaceholders(body, values, CUSTOM)).toBe('Deploy api with {{helm}} and @{ Force = $true }');
  });

  it('pipe through transforms', () => {
    expect(renderPlaceholders('@{ svc | upper } @{x | default("}")}', values, CUSTOM)).toBe('API }');
  });

  it.each([
    ['$(', ')'],
    ['((', '))'],
    ['(', ')'],
    ['(', ']'],
  ])('keep the parentheses of a call apart from %s %s', (prefix, suffix) => {
    const delimiters = { prefix, suffix };
    const body = `a ${prefix}x | default("n)")${suffix} b ${prefix}y | replace(a, b) | upper${suffix}`;

    expect(renderPlaceholders(body, new Map([['y', 'cat']]), delimiters)).toBe('a n) b CBT');
  });

  it('gives up quickly on a long run of parentheses that is never closed', () => {
    expect(extractVariables(`$(x | f${'()'.repeat(5000)}`, { prefix: '$(', suffix: ')' })).toEqual([]);
  });

  it.each([
    ['[[', ']]'],
    ['$(', ')'],
    ['<%', '-%>'],
    ['__', '!!'],
    ['[_', '_]'],
    ['<', '|>'],
  ])('may be written %s svc_name %s', (prefix, suffix) => {
    const body = `a ${prefix}svc_name${suffix} b ${prefix}svc_name | upper${suffix}`;

    expect(renderPlaceholders(body, new Map([['svc_name', 'api']]), { prefix, suffix })).toBe('a api b API');
  });
});
