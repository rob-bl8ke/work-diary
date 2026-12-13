/** How files reached the editor: pasted, or dropped at a point of the window. */
export type FileArrival = { from: 'paste' } | { from: 'drop'; x: number; y: number };

/**
 * Whether the paste has words of its own to give, beside its files. A copied file's name, which
 * some systems give as text, is not.
 */
function hasText(data: DataTransfer, files: File[]): boolean {
  const text = data.getData('text/plain');
  return text !== '' && text.split(/\r\n|\r|\n/).join('\n') !== files.map((file) => file.name).join('\n');
}

/**
 * Takes the files pasted or dropped on anything inside `node`, before what is there can act on
 * them. Anything else is left alone. Gives what stops it.
 */
export function catchFiles(node: HTMLElement, onFiles: (files: File[], arrival: FileArrival) => void): () => void {
  const take = (event: Event, files: File[], arrival: FileArrival) => {
    // Else the browser opens a dropped file in place of the app.
    event.preventDefault();
    event.stopPropagation();
    onFiles(files, arrival);
  };
  const paste = (event: ClipboardEvent) => {
    const data = event.clipboardData;
    const files = Array.from(data?.files ?? []);
    if (data && files.length > 0 && !hasText(data, files)) take(event, files, { from: 'paste' });
  };
  const drop = (event: DragEvent) => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    take(event, files, { from: 'drop', x: event.clientX, y: event.clientY });
    // Whatever was showing where the drop would land has not heard of it.
    event.target?.dispatchEvent(new Event('dragend', { bubbles: true }));
  };
  // On the way down, so that nothing inside hears first.
  node.addEventListener('paste', paste, true);
  node.addEventListener('drop', drop, true);
  return () => {
    node.removeEventListener('paste', paste, true);
    node.removeEventListener('drop', drop, true);
  };
}
