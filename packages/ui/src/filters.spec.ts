import { describe, expect, it } from 'vitest';
import { activeFilterCount, clearFilters, isSearching, parseFilters, presetRange, searchParams, toggleValue } from './filters';

describe('date presets', () => {
  const now = new Date(2026, 9, 14); // Wed 14 Oct 2026, local time

  it.each([
    ['today', { from: '2026-10-14', to: '2026-10-14' }],
    ['week', { from: '2026-10-12', to: '2026-10-14' }],
    ['month', { from: '2026-10-01', to: '2026-10-14' }],
    ['30d', { from: '2026-09-15', to: '2026-10-14' }],
    ['90d', { from: '2026-07-17', to: '2026-10-14' }],
  ] as const)('%s', (preset, range) => {
    expect(presetRange(preset, now)).toEqual(range);
  });
});

describe('toggling a filter value', () => {
  it('adds, removes, and clears an emptied list', () => {
    const one = toggleValue({}, 'tags', 'auth');
    expect(one).toEqual({ tags: ['auth'] });
    expect(toggleValue(one, 'tags', 'perf')).toEqual({ tags: ['auth', 'perf'] });
    expect(toggleValue(one, 'tags', 'auth')).toEqual({});
  });
});

describe('library filters from URL search params', () => {
  it('keeps every filter dimension it is given', () => {
    const raw = {
      type: ['adr', 'note'],
      tags: ['auth', 'perf'],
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
    expect(parseFilters({ tags: 'auth', type: 'adr' })).toEqual({
      tags: ['auth'],
      type: ['adr'],
    });
  });

  it('drops malformed values instead of throwing', () => {
    expect(parseFilters({ type: true, tags: [{}, 'ok'], from: {}, q: '' })).toEqual({
      tags: ['ok'],
    });
  });

  it('ignores unknown params', () => {
    expect(parseFilters({ q: 'x', utm: 'y', service: 'my-api' })).toEqual({ q: 'x' });
  });

  it('reads numeric-looking values from a hand-typed URL as text', () => {
    // The router JSON-parses `?q=123&tags=7` into numbers before we see them.
    expect(parseFilters({ q: 123, tags: 7 })).toEqual({ q: '123', tags: ['7'] });
  });
});

describe('showing archived artifacts', () => {
  it('is read from the URL only when on', () => {
    expect(parseFilters({ archived: true })).toEqual({ archived: true });
    expect(parseFilters({ archived: false })).toEqual({});
    expect(parseFilters({ archived: 'yes' })).toEqual({});
  });

  it('asks the API to include them', () => {
    expect(searchParams({ q: 'x', archived: true }).toString()).toBe('q=x&archived=include');
  });

  it('counts as a filter set, but is nothing to search for', () => {
    expect(activeFilterCount({ archived: true })).toBe(1);
    expect(isSearching({ archived: true })).toBe(false);
    expect(clearFilters({ q: 'x', archived: true })).toEqual({ q: 'x' });
  });
});
