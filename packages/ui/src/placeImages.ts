/** An image of the assets folder, as it is written when inserted. */
const IMAGE_LINK = /!\[(?:\\.|[^\\\]\n])*\]\(\.\/assets\/[^)\n]*\)/g;

/**
 * Where and what to write so that images going into `body` at `offset` neither break one already
 * there nor run into it. `lead` is how much of `text` was added before what was given.
 */
export function placeImages(body: string, offset: number, text: string, eol = '\n'): { offset: number; text: string; lead: number } {
  const links = Array.from(body.matchAll(IMAGE_LINK), (link) => ({ start: link.index, end: link.index + link[0].length }));
  // A link just inserted has its alt text selected, leaving the cursor inside it.
  const at = links.find((link) => link.start < offset && offset < link.end)?.end ?? offset;
  const gap = eol + eol;
  const before = links.some((link) => link.end === at) ? gap : '';
  const after = links.some((link) => link.start === at) ? gap : '';
  return { offset: at, text: before + text + after, lead: before.length };
}
