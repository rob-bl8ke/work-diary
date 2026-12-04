import type { FacetsDto } from '@work-diary/shared';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  activeFilterCount,
  clearFilters,
  DATE_PRESETS,
  filterOptions,
  presetRange,
  replaceDates,
  replaceValues,
  toggleValue,
  type DateRange,
  type LibraryFilters,
} from './filters';
import { TagEditor, type TagEditorHandle } from './TagEditor';

interface FilterBarProps {
  id: string;
  facets: FacetsDto;
  filters: LibraryFilters;
  onChange: (update: (current: LibraryFilters) => LibraryFilters) => void;
}

/** The library's filters: a row of dropdown menus. */
export function FilterBar({ id, facets, filters, onChange }: FilterBarProps) {
  const options = filterOptions(facets, filters);
  const selectedTags = filters.tags ?? [];
  const tagEditor = useRef<TagEditorHandle>(null);
  // The Type trigger is always there, so the keyboard has somewhere to go when Clear removes itself.
  const typeTrigger = useRef<HTMLButtonElement>(null);

  return (
    <div id={id} className="filters">
      <div className="filter-row">
        <FilterMenu
          label="Type"
          triggerRef={typeTrigger}
          values={options.type}
          selected={filters.type}
          onToggle={(value) => onChange((current) => toggleValue(current, 'type', value))}
        />
        {options.service.length > 0 ? (
          <FilterMenu
            label="Service"
            values={options.service}
            selected={filters.service}
            onToggle={(value) => onChange((current) => toggleValue(current, 'service', value))}
          />
        ) : null}
        {facets.tags.length > 0 || selectedTags.length > 0 ? (
          <FilterDropdown
            text={summarise('Tags', selectedTags)}
            active={selectedTags.length > 0}
            takeEscape={() => tagEditor.current?.closeBox() ?? false}
          >
            {(menuId) => (
              // The tag box is itself the group named Tags.
              <div id={menuId} className="filter-popup filter-tags">
                <TagEditor
                  ref={tagEditor}
                  tags={selectedTags}
                  creatable={false}
                  onChange={(change) =>
                    onChange((current) => replaceValues(current, 'tags', change(current.tags ?? [])))
                  }
                />
              </div>
            )}
          </FilterDropdown>
        ) : null}
        <DateMenu
          dates={filters}
          onChange={(change) => onChange((current) => replaceDates(current, change(current)))}
        />
        {activeFilterCount(filters) > 0 ? (
          <button
            type="button"
            className="filter-clear"
            onClick={() => {
              typeTrigger.current?.focus();
              onChange(clearFilters);
            }}
          >
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}

interface FilterMenuProps {
  label: string;
  values: string[];
  selected: string[] | undefined;
  onToggle: (value: string) => void;
  triggerRef?: RefObject<HTMLButtonElement>;
}

/** A list filter as a dropdown over a menu of toggles. */
function FilterMenu({ label, values, selected = [], onToggle, triggerRef }: FilterMenuProps) {
  return (
    <FilterDropdown text={summarise(label, selected)} active={selected.length > 0} triggerRef={triggerRef}>
      {(menuId) => (
        <div id={menuId} role="group" aria-label={label} className="filter-popup filter-options">
          {values.map((value) => (
            <FilterOption key={value} pressed={selected.includes(value)} onClick={() => onToggle(value)}>
              {value}
            </FilterOption>
          ))}
        </div>
      )}
    </FilterDropdown>
  );
}

/** What a list filter's trigger reads: its name, with the one value picked or how many there are. */
function summarise(label: string, selected: string[]): string {
  if (selected.length === 0) return label;
  return `${label}: ${selected.length > 1 ? selected.length : selected[0]}`;
}

/** A toggle in a filter's menu, checked while pressed. */
function FilterOption({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}>
      <span className="filter-check" aria-hidden="true">
        ✓
      </span>
      {children}
    </button>
  );
}

interface DateMenuProps {
  dates: DateRange;
  onChange: (change: (current: DateRange) => DateRange) => void;
}

/** The date filter as a dropdown over a menu of presets and the two bounds of a custom range. */
function DateMenu({ dates: { from, to }, onChange }: DateMenuProps) {
  const now = new Date();
  // More than one preset can span the same days: This week is just Today on a Monday.
  const presets = DATE_PRESETS.map((preset) => {
    const range = presetRange(preset.id, now);
    return { ...preset, range, pressed: range.from === from && range.to === to };
  });
  const text = presets.find((p) => p.pressed)?.label ?? rangeText({ from, to });

  return (
    <FilterDropdown text={text} active={Boolean(from || to)}>
      {(menuId) => (
        <div id={menuId} role="group" aria-label="Date" className="filter-popup filter-options filter-date-menu">
          {presets.map((p) => (
            <FilterOption key={p.id} pressed={p.pressed} onClick={() => onChange(() => (p.pressed ? {} : p.range))}>
              {p.label}
            </FilterOption>
          ))}
          <div className="filter-date-range">
            <DateBound label="From" value={from} onChange={(value) => onChange((current) => ({ ...current, from: value }))} />
            <DateBound label="To" value={to} onChange={(value) => onChange((current) => ({ ...current, to: value }))} />
          </div>
        </div>
      )}
    </FilterDropdown>
  );
}

interface DateBoundProps {
  label: string;
  value: string | undefined;
  /** Given nothing once the input is emptied. */
  onChange: (value: string | undefined) => void;
}

/** One end of a custom date range. */
function DateBound({ label, value, onChange }: DateBoundProps) {
  return (
    <label>
      {label}
      <input type="date" className="field" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />
    </label>
  );
}

/** What the date trigger reads when the dates are no preset's. */
function rangeText({ from, to }: DateRange): string {
  if (from && to) return `${from} – ${to}`;
  if (from) return `From ${from}`;
  return to ? `Until ${to}` : 'Date';
}

interface FilterDropdownProps {
  /** What the trigger reads. */
  text: string;
  /** Whether the filter has a value. */
  active: boolean;
  triggerRef?: RefObject<HTMLButtonElement>;
  /** Lets something open inside the menu take an Escape for itself, by returning true. */
  takeEscape?: () => boolean;
  /** The open menu, which must carry the id it is given. */
  children: (menuId: string) => ReactNode;
}

/** A filter's trigger, which reads what is picked, and the menu it opens. */
function FilterDropdown({ text, active, triggerRef, takeEscape, children }: FilterDropdownProps) {
  const menuId = useId();
  const ownTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? ownTrigger;
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useDropdown(root, trigger, takeEscape);

  return (
    <div ref={root} className="filter-menu">
      <button
        ref={trigger}
        type="button"
        className="filter-trigger"
        data-active={active}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        {text}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? children(menuId) : null}
    </div>
  );
}

/**
 * Whether a dropdown is open. While it is, a pointer press or focus landing outside `root` closes it,
 * so only one is ever open, and Escape closes it and returns focus to its trigger, unless `takeEscape`
 * says something inside the menu took it.
 */
function useDropdown(root: RefObject<HTMLElement>, trigger: RefObject<HTMLElement>, takeEscape?: () => boolean) {
  const [open, setOpen] = useState(false);
  // Read through a ref, so a fresh closure each render does not re-attach the listeners.
  const innerEscape = useRef(takeEscape);
  innerEscape.current = takeEscape;

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      if (!(e.target instanceof Node && root.current?.contains(e.target))) setOpen(false);
    };
    // Heard on the document, as focus is on the body once a picked value that had it is gone.
    const onKeyDown = (e: KeyboardEvent) => {
      // An Escape that cancels composing a character is the input method's.
      if (e.key !== 'Escape' || e.isComposing) return;
      // Closes the menu, or what is open in it, only: not a dialog or navigation around it.
      e.preventDefault();
      e.stopPropagation();
      if (innerEscape.current?.()) return;
      setOpen(false);
      trigger.current?.focus();
    };
    // Capturing: nothing outside can keep a press to itself, and Escape is taken before other listeners hear it.
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('focusin', onOutside);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('focusin', onOutside);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, root, trigger]);

  return [open, setOpen] as const;
}
