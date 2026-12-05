import { isDeepStrictEqual } from 'util';
import { GUIDANCE_FIELD, toTagList } from '@work-diary/shared';
import { parseMarkdown } from '../content-root/frontmatter';

// Edits to one field of a file's raw frontmatter, so that comments, quoting and the body
// stay byte-for-byte. Each returns null when the field has a shape it cannot edit that way.

const FRONTMATTER = /^---[ \t]*(\r?\n)([\s\S]*?)(\r?\n)---/;

/** `value` as a YAML list item: bare where that still reads back as the same text. */
function yamlString(value: string): string {
  const bare = /^[\w.-]+$/.test(value) && parseMarkdown(`---\nv: ${value}\n---`).data['v'] === value;
  return bare ? value : JSON.stringify(value);
}

function editLines(raw: string, edit: (lines: string[]) => string[] | null): string | null {
  const match = FRONTMATTER.exec(raw);
  if (!match) return null;
  const [whole, eol, frontmatter, closingEol] = match;
  const lines = edit(frontmatter.split(/\r?\n/));
  return lines && `---${eol}${lines.join(eol)}${closingEol}---${raw.slice(whole.length)}`;
}

/** The index after the last `- item` line of the block list whose key is on line `start`. */
function blockEnd(lines: string[], start: number): number {
  let end = start + 1;
  while (end < lines.length && /^\s*-(\s|$)/.test(lines[end])) end++;
  return end;
}

const indentOfItems = (lines: string[], start: number, end: number) =>
  end > start + 1 ? /^\s*/.exec(lines[end - 1])![0] : '  ';

export type SourceEventChange = { add: string } | { remove: string };

/** Applies `change` to the `source-events` block list, adding the field if absent. */
export function spliceSourceEvents(raw: string, current: unknown, change: SourceEventChange): string | null {
  return editLines(raw, (lines) => {
    const start = lines.findIndex((l) => /^source-events:[ \t]*$/.test(l));
    if (start === -1) {
      if ('remove' in change || current !== undefined) return null;
      return [...lines, 'source-events:', `  - ${yamlString(change.add)}`];
    }
    const end = blockEnd(lines, start);
    if ('add' in change) {
      lines.splice(end, 0, `${indentOfItems(lines, start, end)}- ${yamlString(change.add)}`);
    } else {
      const items = lines.slice(start + 1, end);
      const kept = items.filter((l) => !itemIs(l, change.remove));
      if (kept.length === items.length) return null;
      lines.splice(start, items.length + 1, ...(kept.length > 0 ? [lines[start], ...kept] : []));
    }
    return lines;
  });
}

/** Whether a block-list line holds exactly `value`, quoted or not. */
function itemIs(line: string, value: string): boolean {
  const text = line.replace(/^\s*-\s*/, '').trim();
  return text === value || text === JSON.stringify(value) || text === `'${value}'`;
}

/**
 * Makes the `tags` field list `next`, keeping the lines of the tags it already had. Handles a
 * block list, a list on one line (`[a, b]`) and a missing field; the result is parsed back,
 * and anything that did not come out as intended is rejected.
 */
export function spliceTags(raw: string, current: string[], next: string[]): string | null {
  const spliced = editLines(raw, (lines) => {
    const start = lines.findIndex((l) => /^tags:/.test(l));
    const asBlock = (items: string[]) => (items.length > 0 ? ['tags:', ...items] : ['tags: []']);
    const newItems = (indent: string) => next.map((tag) => `${indent}- ${yamlString(tag)}`);

    if (start === -1) return [...lines, ...asBlock(newItems('  '))];

    const oneLine = /^tags:[ \t]*\[(.*)\][ \t]*$/.exec(lines[start]);
    if (oneLine) {
      // An empty list is how a new entry is written; a filled one keeps its one-line style.
      if (current.length === 0) {
        lines.splice(start, 1, ...asBlock(newItems('  ')));
      } else {
        // A comma inside quotes upsets this split; the check below then rejects the result.
        const items = oneLine[1].split(',').map((item) => item.trim()).filter(Boolean);
        const kept = next.map((tag) => items[current.indexOf(tag)] ?? yamlString(tag));
        lines[start] = `tags: [${kept.join(', ')}]`;
      }
      return lines;
    }

    if (!/^tags:[ \t]*$/.test(lines[start])) return null;
    const end = blockEnd(lines, start);
    const items = lines.slice(start + 1, end);
    if (items.length !== current.length) return null;
    const indent = indentOfItems(lines, start, end);
    const kept = next.map((tag) => items[current.indexOf(tag)] ?? `${indent}- ${yamlString(tag)}`);
    lines.splice(start, end - start, ...(kept.length > 0 ? [lines[start], ...kept] : ['tags: []']));
    return lines;
  });
  return changingOnly(raw, spliced, 'tags', (tags) => Array.isArray(tags) && isDeepStrictEqual(toTagList(tags), next));
}

/**
 * Writes `archived: true`, or removes the field. Handles a field on a line of its own and a
 * missing one.
 */
export function spliceArchived(raw: string, archived: boolean): string | null {
  const spliced = editLines(raw, (lines) => {
    const start = lines.findIndex((l) => /^archived:/.test(l));
    if (archived) {
      if (start === -1) lines.push('archived: true');
      else lines[start] = 'archived: true';
    } else {
      if (start === -1) return null;
      lines.splice(start, 1);
    }
    return lines;
  });
  return changingOnly(raw, spliced, 'archived', (value) => value === (archived ? true : undefined));
}

/**
 * Writes `enhance-instruction`, or removes it where `guidance` is ''. Text of several lines is
 * written as a block where that reads back the same.
 */
export function spliceGuidance(raw: string, guidance: string): string | null {
  const field = GUIDANCE_FIELD;
  const intended = (value: unknown) => value === (guidance || undefined);
  const asBlock = [`${field}: |-`, ...guidance.split('\n').map((line) => line && `  ${line}`)];
  const asLine = [`${field}: ${JSON.stringify(guidance)}`];
  const forms = guidance === '' ? [[]] : guidance.includes('\n') ? [asBlock, asLine] : [asLine];

  for (const form of forms) {
    const spliced = editLines(raw, (lines) => {
      const start = lines.findIndex((l) => l.startsWith(`${field}:`));
      if (start === -1) return [...lines, ...form];
      // The value runs on through the lines indented under its key, blank ones among them. Outside
      // a block (`|` or `>`), an indented `#` starts a comment, which stays.
      const block = /:\s*[|>]/.test(lines[start]);
      const ofValue = (line: string) => /^(\s|$)/.test(line) && (block || !/^\s*#/.test(line));
      let end = start + 1;
      while (end < lines.length && ofValue(lines[end])) end++;
      while (lines[end - 1].trim() === '' && end > start + 1) end--;
      lines.splice(start, end - start, ...form);
      return lines;
    });
    const checked = changingOnly(raw, spliced, field, intended);
    if (checked !== null) return checked;
  }
  return null;
}

/** `spliced`, if it parses back with `field` as intended and every other field as it was in `raw`. */
function changingOnly(
  raw: string,
  spliced: string | null,
  field: string,
  intended: (value: unknown) => boolean,
): string | null {
  if (spliced === null) return null;
  try {
    const { [field]: value, ...others } = parseMarkdown(spliced).data;
    const { [field]: _old, ...before } = parseMarkdown(raw).data;
    return intended(value) && isDeepStrictEqual(others, before) ? spliced : null;
  } catch {
    return null;
  }
}
