// What helps while a template is written, apart from the editor that shows it.
import { findPlaceholders, type Delimiters } from '@work-diary/shared';

/** A stretch of a body, as offsets into it. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** What is highlighted: exactly what filling the template in would take for a placeholder. */
export function placeholderSpans(body: string, delimiters: Delimiters): readonly Span[] {
  return findPlaceholders(body, delimiters).map(({ start, end }) => ({ start, end }));
}

/** A pipe and however much of a transform's name has been typed after it, up to the cursor. */
const PIPED = /\|[ \t]*((?:[A-Za-z_][\w.-]*)?)$/;
const NAME_CHARACTER = /[\w.-]/;
/** Stands for the transform about to be chosen. */
const PROBE = 'x';

/**
 * What choosing a transform replaces with the cursor at `offset` of `body`: the name there, which
 * may be empty. Undefined if the cursor is not just after a placeholder's pipe.
 */
export function transformNameAt(body: string, offset: number, delimiters: Delimiters): Span | undefined {
  const typed = PIPED.exec(body.slice(0, offset));
  if (!typed) return undefined;
  const start = offset - typed[1]!.length;
  // A suffix made of name characters may be among them: the cursor is then past the placeholder's end.
  const closed = body.indexOf(delimiters.suffix, start);
  if (closed !== -1 && closed < offset) return undefined;
  // It is such a pipe if a name and the suffix written here would make a placeholder ending in it.
  const probe = body.slice(0, start) + PROBE + delimiters.suffix;
  const last = findPlaceholders(probe, delimiters).at(-1);
  if (last?.end !== probe.length || last.transforms.at(-1)?.name !== PROBE) return undefined;
  let end = offset;
  while (end < body.length && NAME_CHARACTER.test(body[end]!) && !body.startsWith(delimiters.suffix, end)) end += 1;
  return { start, end };
}
