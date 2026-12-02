import { describe, expect, it } from 'vitest';
import { parseFilters } from './filters';

describe('library filters from URL search params', () => {
  it('keeps every filter dimension it is given', () => {
    const raw = {
      type: ['adr', 'note'],
      tags: ['auth', 'perf'],
      service: ['my-api'],
      from: '2026-01-01',
      to: '2026-03-31',
      q: 'react decision',
    };
    expect(parseFilters(raw)).toEqual(raw);
  });

  it('yields no filters for an empty search', () => {
    expect(parseFilters({})).toEqual({});
  });

  it('accepts a single value where a list is expected', () => {
    expect(parseFilters({ tags: 'auth', service: 'my-api' })).toEqual({
      tags: ['auth'],
      service: ['my-api'],
    });
  });

  it('drops malformed values instead of throwing', () => {
    expect(parseFilters({ type: true, tags: [{}, 'ok'], from: {}, q: '' })).toEqual({
      tags: ['ok'],
    });
  });

  it('ignores unknown params', () => {
    expect(parseFilters({ q: 'x', utm: 'y' })).toEqual({ q: 'x' });
  });

  it('reads numeric-looking values from a hand-typed URL as text', () => {
    // The router JSON-parses `?q=123&tags=7` into numbers before we see them.
    expect(parseFilters({ q: 123, tags: 7 })).toEqual({ q: '123', tags: ['7'] });
  });
});
