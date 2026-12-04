/**
 * The built-in transforms a placeholder may pipe its value through. There are no others: nothing
 * a template holds is ever run as code.
 */

type Transform = (value: string, ...args: string[]) => string;

/** One `fn` or `fn(arg, ...)` of a placeholder, as written between its pipes. */
export interface TransformCall {
  /** The whole segment, when it is not written as a call. */
  readonly name: string;
  readonly args: readonly string[];
}

/** The longest a value is padded to: far past any use, and short of exhausting memory. */
const LONGEST_PAD = 10_000;

const isBlank = (value: string) => value.trim() === '';

/** A transform that takes a length first. Anything but digits there leaves the value unchanged. */
function sized(transform: (value: string, length: number, ...args: string[]) => string): Transform {
  return (value, length = '', ...args) => (/^\d+$/.test(length) ? transform(value, Number(length), ...args) : value);
}

function pad(side: 'padStart' | 'padEnd'): Transform {
  return sized((value, length, filler) => (length > LONGEST_PAD ? value : value[side](length, filler || ' ')));
}

const capitalize: Transform = (value) => value.charAt(0).toUpperCase() + value.slice(1);

const words = (value: string) => value.trim().split(/\s+/);

const capitalizedWord = (word: string) => capitalize(word.toLowerCase());

const TRANSFORMS: ReadonlyMap<string, Transform> = new Map<string, Transform>([
  // Case
  ['upper', (value) => value.toUpperCase()],
  ['lower', (value) => value.toLowerCase()],
  ['capitalize', capitalize],
  // A letter starts a word unless a letter or digit comes before it, with or without an apostrophe.
  ['title_case', (value) => value.replace(/(?<![\p{L}\p{M}\p{N}_]['’]?)\p{L}/gu, (letter) => letter.toUpperCase())],
  // Whitespace
  ['trim', (value) => value.trim()],
  ['remove_spaces', (value) => value.replace(/\s+/g, '')],
  ['collapse_spaces', (value) => words(value).join(' ')],
  // Naming
  ['snake_case', (value) => words(value).join('_').toLowerCase()],
  ['kebab_case', (value) => words(value).join('-').toLowerCase()],
  ['camel_case', (value) => words(value).map((word, i) => (i === 0 ? word.toLowerCase() : capitalizedWord(word))).join('')],
  ['pascal_case', (value) => words(value).map(capitalizedWord).join('')],
  // Substitution and fallback
  ['replace', (value, search = '', replacement = '') => (search === '' ? value : value.split(search).join(replacement))],
  ['default', (value, fallback = '') => (isBlank(value) ? fallback : value)],
  // Length
  ['truncate', sized((value, length) => value.slice(0, length))],
  ['pad_left', pad('padStart')],
  ['pad_right', pad('padEnd')],
]);

/** The names of the built-in transforms, those alike next to each other. */
export const TRANSFORM_NAMES: readonly string[] = [...TRANSFORMS.keys()];

/** One pipe and what follows it, up to the next pipe that is not inside quotes. */
const SEGMENT = /\|((?:"[^"]*"|'[^']*'|[^|"'])*)/g;

/** A name, then optionally its arguments in parentheses, which hold others only inside quotes. */
const CALL = /^([A-Za-z_][\w.-]*)[ \t]*(?:\(((?:"[^"]*"|'[^']*'|[^"'()])*)\))?$/;

/** A comma and the argument after it: everything up to the next comma that is not inside quotes. */
const ARGUMENT = /,((?:"[^"]*"|'[^']*'|[^,"'])*)/g;

const QUOTED = /^(?:"([^"]*)"|'([^']*)')$/;

/** An argument in quotes is exactly what they hold; any other loses the spaces around it. */
function parseArgument(written: string): string {
  const trimmed = written.trim();
  const quoted = QUOTED.exec(trimmed);
  return quoted ? (quoted[1] ?? quoted[2]!) : trimmed;
}

function parseCall(written: string): TransformCall {
  const call = CALL.exec(written);
  if (!call) return { name: written, args: [] };
  const [, name, args = ''] = call;
  // A comma in front gives every argument one, the first included, even when it is empty.
  const parsed = args.trim() === '' ? [] : [...`,${args}`.matchAll(ARGUMENT)].map((match) => parseArgument(match[1]!));
  return { name: name!, args: parsed };
}

/**
 * The calls of a placeholder's pipeline, everything after its name. Undefined if a pipe has
 * nothing after it.
 */
export function parsePipeline(pipeline: string): TransformCall[] | undefined {
  const segments = [...pipeline.matchAll(SEGMENT)].map((match) => match[1]!.trim());
  return segments.includes('') ? undefined : segments.map(parseCall);
}

/** Whether there is a built-in transform of this name. */
export function isTransform(name: string): boolean {
  return TRANSFORMS.has(name);
}

/**
 * The value passed through each transform in turn, left to right. Undefined if the placeholder is
 * to stay as written: a transform is unknown, or the value is blank and there is no `default` to
 * supply one.
 */
export function applyTransforms(value: string, calls: readonly TransformCall[]): string | undefined {
  if (isBlank(value) && !calls.some((call) => call.name === 'default')) return undefined;
  let result = isBlank(value) ? '' : value;
  for (const { name, args } of calls) {
    const transform = TRANSFORMS.get(name);
    if (!transform) return undefined;
    result = transform(result, ...args);
  }
  return result;
}
