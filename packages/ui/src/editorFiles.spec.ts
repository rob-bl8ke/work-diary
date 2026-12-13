import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catchFiles, type FileArrival } from './editorFiles';

const png = (name: string) => new File(['png!'], name, { type: 'image/png' });

/** jsdom has no clipboard or drag events: an event carrying what one would. */
function carrying(type: 'paste' | 'drop', files: File[], text = '') {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const data = { files, getData: (format: string) => (format === 'text/plain' ? text : '') };
  Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', { value: data });
  if (type === 'drop') Object.assign(event, { clientX: 30, clientY: 40 });
  return event;
}

let outer: HTMLDivElement;
let editor: HTMLDivElement;
let box: HTMLTextAreaElement;
/** What the editor, and what holds it, get to hear. */
let heard: string[];
let onFiles: ReturnType<typeof vi.fn<(files: File[], arrival: FileArrival) => void>>;
let stop: () => void;

beforeEach(() => {
  outer = document.createElement('div');
  editor = outer.appendChild(document.createElement('div'));
  box = editor.appendChild(document.createElement('textarea'));
  heard = [];
  for (const type of ['paste', 'drop', 'dragend']) {
    box.addEventListener(type, () => heard.push(type));
    outer.addEventListener(type, () => heard.push(`outer ${type}`));
  }
  onFiles = vi.fn<(files: File[], arrival: FileArrival) => void>();
  stop = catchFiles(editor, onFiles);
});
afterEach(() => stop());

describe('files pasted or dropped on the editor', () => {
  it('are taken from a paste, which the editor never hears of', () => {
    const files = [png('a.png'), png('b.png')];
    const event = carrying('paste', files);

    box.dispatchEvent(event);

    expect(onFiles).toHaveBeenCalledWith(files, { from: 'paste' });
    expect(event.defaultPrevented).toBe(true);
    expect(heard).toEqual([]);
  });

  it('are taken from a drop, with where it was, and the drag is ended for the editor', () => {
    const files = [png('a.png')];
    const event = carrying('drop', files);

    box.dispatchEvent(event);

    expect(onFiles).toHaveBeenCalledWith(files, { from: 'drop', x: 30, y: 40 });
    expect(event.defaultPrevented).toBe(true);
    expect(heard).toEqual(['dragend', 'outer dragend']);
  });

  it.each(['paste', 'drop'] as const)('leave a %s of text to the editor', (type) => {
    const event = carrying(type, [], 'Some words');

    box.dispatchEvent(event);

    expect(onFiles).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(heard).toEqual([type, `outer ${type}`]);
  });

  // Office applications put a picture of the copied text beside the text.
  it('leave a paste with its own text to the editor, though it has a picture too', () => {
    box.dispatchEvent(carrying('paste', [png('image.png')], 'A1\tB1'));

    expect(onFiles).not.toHaveBeenCalled();
    expect(heard).toContain('paste');
  });

  // macOS gives a copied file's name as text.
  it('are taken from a paste whose only text is their names', () => {
    box.dispatchEvent(carrying('paste', [png('a.png'), png('b.png')], 'a.png\nb.png'));

    expect(onFiles).toHaveBeenCalled();
    expect(heard).toEqual([]);
  });

  it('are no longer taken once stopped', () => {
    stop();

    box.dispatchEvent(carrying('paste', [png('a.png')]));

    expect(onFiles).not.toHaveBeenCalled();
    expect(heard).toContain('paste');
  });
});
