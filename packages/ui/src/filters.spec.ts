import { describe, expect, it } from 'vitest';
import type { LibraryItem } from './api';
import { applyFilters, facetOptions, parseFilters, presetRange, toggleValue } from './filters';

const item = (over: Partial<LibraryItem>): LibraryItem => ({
  slug: 's',
  date: '2026-10-02T14:30',
  type: 'note',
  title: 't',
  tags: [],
  service: [],
  author: '',
  ...over,
});

describe('applying filters to entries', () => {
  const adrAuth = item({ slug: 'a', type: 'adr', tags: ['auth'], service: 'api' });
  const adrPerf = item({ slug: 'b', type: 'adr', tags: ['perf'], service: ['api', 'web'] });
  const noteAuth = item({ slug: 'c', type: 'note', tags: ['auth', 'perf'], service: 'web' });
  const all = [adrAuth, adrPerf, noteAuth];
  const slugs = (items: LibraryItem[]) => items.map((i) => i.slug);

  it('passes everything when no filters are set', () => {
    expect(applyFilters(all, {})).toEqual(all);
  });

  it('narrows to a single entry type', () => {
    expect(slugs(applyFilters(all, { type: ['note'] }))).toEqual(['c']);
  });

  it('ORs values within one filter', () => {
    expect(slugs(applyFilters(all, { tags: ['auth', 'perf'] }))).toEqual(['a', 'b', 'c']);
  });

  it('ANDs different filters', () => {
    expect(slugs(applyFilters(all, { type: ['adr'], tags: ['auth'] }))).toEqual(['a']);
  });

  it('matches a service held in an array or as a string', () => {
    expect(slugs(applyFilters(all, { service: ['web'] }))).toEqual(['b', 'c']);
  });

  it('treats the date range as inclusive of both days', () => {
    const early = item({ slug: 'e', date: '2026-09-01T00:00' });
    const late = item({ slug: 'l', date: '2026-09-30T23:59' });
    const out = item({ slug: 'o', date: '2026-10-01T00:00' });
    const got = applyFilters([early, late, out], { from: '2026-09-01', to: '2026-09-30' });
    expect(slugs(got)).toEqual(['e', 'l']);
  });

  it('supports an open-ended range', () => {
    const a = item({ slug: 'a', date: '2026-09-01T00:00' });
    const b = item({ slug: 'b', date: '2026-10-01T00:00' });
    expect(slugs(applyFilters([a, b], { from: '2026-09-15' }))).toEqual(['b']);
    expect(slugs(applyFilters([a, b], { to: '2026-09-15' }))).toEqual(['a']);
  });

  it('drops entries with no date once a date bound is set', () => {
    expect(applyFilters([item({ date: '' })], { from: '2026-01-01' })).toEqual([]);
  });

  it('does not apply the free-text query (the API does that)', () => {
    expect(applyFilters(all, { q: 'zzz' })).toEqual(all);
  });
});

describe('facet options', () => {
  const a = item({ type: 'adr', tags: ['auth'], service: 'api' });
  const b = item({ type: 'note', tags: ['perf'], service: ['api', 'web'] });

  it('lists every value present, sorted', () => {
    expect(facetOptions([b, a], {})).toEqual({
      type: ['adr', 'note'],
      tags: ['auth', 'perf'],
      service: ['api', 'web'],
    });
  });

  it('shrinks to what the other filters leave', () => {
    expect(facetOptions([a, b], { type: ['adr'] })).toEqual({
      type: ['adr', 'note'],
      tags: ['auth'],
      service: ['api'],
    });
  });

  it('keeps selected values visible even when nothing matches them', () => {
    expect(facetOptions([a], { tags: ['gone'] }).tags).toEqual(['auth', 'gone']);
  });
});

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
