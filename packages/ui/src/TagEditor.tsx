import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { normaliseTag, reconcileTags } from '@work-diary/shared';
import { fetchFacets } from './api';

/** A change to a list of tags, applied to whatever the list is by the time it is saved. */
export type TagChange = (tags: string[]) => string[];

interface TagEditorProps {
  tags: string[];
  /** Absent where tags are read-only. */
  onChange?: (change: TagChange) => void;
  /** Makes each tag a link to the library filtered to it. */
  linked?: boolean;
  /** Adds what is still in the box when it loses focus, for a form that is about to be submitted. */
  addOnBlur?: boolean;
  /** Offers to create a tag not yet in use; without it, only tags in use can be added. */
  creatable?: boolean;
}

/** A list of tags as chips, with the box that adds more: an entry's tags, or the tags the library filters on. */
export function TagEditor({ tags, onChange, linked = false, addOnBlur = false, creatable = true }: TagEditorProps) {
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const box = useRef<HTMLInputElement>(null);
  // Set by Escape, so that focus goes back to the button once it is there again.
  const refocus = useRef(false);

  if (!onChange && tags.length === 0) return null;

  const remove = (tag: string) => {
    onChange?.((current) => current.filter((t) => t !== tag));
    // The pressed button is about to go: keep the keyboard among the tags.
    (box.current ?? addButton.current)?.focus();
  };

  return (
    <div className="tags" role="group" aria-label="Tags">
      {tags.map((tag) => (
        <span key={tag} className="tag">
          {linked ? (
            <Link to="/" search={{ tags: [normaliseTag(tag)] }}>
              {tag}
            </Link>
          ) : (
            <span>{tag}</span>
          )}
          {onChange ? (
            <button type="button" className="tag-remove" aria-label={`Remove tag ${tag}`} onClick={() => remove(tag)}>
              ×
            </button>
          ) : null}
        </span>
      ))}
      {!onChange ? null : adding ? (
        <TagBox
          inputRef={box}
          tags={tags}
          addOnBlur={addOnBlur}
          creatable={creatable}
          onAdd={(entered) => onChange((current) => reconcileTags(current, [...current, ...entered]))}
          onClose={(byKeyboard) => {
            refocus.current = byKeyboard;
            setAdding(false);
          }}
        />
      ) : (
        <button
          ref={(el) => {
            addButton.current = el;
            if (el && refocus.current) {
              refocus.current = false;
              el.focus();
            }
          }}
          type="button"
          className="tag-add"
          aria-label="Add tag"
          onClick={() => setAdding(true)}
        >
          + Add tag
        </button>
      )}
    </div>
  );
}

interface TagBoxProps {
  inputRef: React.RefObject<HTMLInputElement>;
  tags: string[];
  addOnBlur: boolean;
  creatable: boolean;
  onAdd: (entered: string[]) => void;
  onClose: (byKeyboard: boolean) => void;
}

function TagBox({ inputRef, tags, addOnBlur, creatable, onAdd, onClose }: TagBoxProps) {
  const listId = useId();
  const [text, setText] = useState('');
  /** The option picked with the arrow keys; -1 leaves Enter to add what was typed. */
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(true);
  const facets = useQuery({ queryKey: ['facets'], queryFn: fetchFacets });

  const typed = normaliseTag(text);
  const present = new Set(tags.map(normaliseTag));
  // Every tag in use, under the name it would be saved as, most used first.
  const usage = facets.data?.tags ?? [];
  const suggestions = usage
    .filter(({ value }) => !present.has(value) && value.includes(typed))
    .map(({ value, count }) => ({ tag: value, count }));
  const inUse = (tag: string) => usage.some(({ value }) => value === normaliseTag(tag));
  const isNew = creatable && typed !== '' && !present.has(typed) && !inUse(typed);
  // Out of use, the box keeps its text but puts the suggestions away.
  const options: { tag: string; count?: number }[] = focused
    ? [...suggestions, ...(isNew ? [{ tag: typed }] : [])]
    : [];

  /**
   * Adds what was entered, saying whether anything was. Not checked against the tags shown: a
   * removal not yet saved may still be among them.
   */
  const add = (entered: string[]) => {
    const added = entered.filter((tag) => tag.trim() !== '' && (creatable || inUse(tag)));
    if (added.length > 0) onAdd(added);
    return added.length > 0;
  };

  // Enter leaves what cannot be added in the box, to be corrected; a comma adds what it can of the list.
  const take = (entered: string) => {
    if (!add([entered])) return;
    setText('');
    setActive(-1);
  };

  const onType = (value: string) => {
    const parts = value.split(',');
    const rest = parts.pop()!;
    if (parts.length > 0) add(parts);
    setText(parts.length > 0 ? rest.trimStart() : rest);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter that finishes composing a character is not Enter on the box.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const picked = options[active]?.tag ?? text;
      if (picked.trim() !== '') take(picked);
    } else if (e.key === 'Escape') {
      // Closes the box only, not a dialog or navigation around it.
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      // Cycles through the options and the box itself (-1).
      const places = options.length + 1;
      setActive((i) => ((i + 1 + step + places) % places) - 1);
    }
  };

  const onBlur = (e: FocusEvent<HTMLInputElement>) => {
    // Switching to another window leaves the box focused in this one.
    if (document.activeElement === e.target) return;
    setFocused(false);
    if (addOnBlur) {
      add([text]);
      onClose(false);
    } else if (text.trim() === '') {
      onClose(false);
    }
  };

  return (
    <span className="tag-box">
      <input
        ref={inputRef}
        autoFocus
        type="text"
        role="combobox"
        aria-label="New tag"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={text}
        onChange={(e) => onType(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={onBlur}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Tag suggestions"
        className="tag-options"
        hidden={options.length === 0}
        // Keeps focus in the box, which stays open through a pick or a drag of the scrollbar.
        onMouseDown={(e) => e.preventDefault()}
      >
        {options.map(({ tag, count }, i) => (
          <li
            key={count === undefined ? '' : tag}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            ref={i === active ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
            onClick={() => take(tag)}
          >
            {count === undefined ? (
              `Create “${tag}”`
            ) : (
              <>
                <span>{tag}</span>
                <span className="tag-count">{count}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </span>
  );
}
