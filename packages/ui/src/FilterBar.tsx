import type { FacetsDto } from '@work-diary/shared';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import {
  activeFilterCount,
  clearFilters,
  DATE_PRESETS,
  filterOptions,
  presetRange,
  replaceValues,
  toggleValue,
  type LibraryFilters,
} from './filters';
import { TagEditor } from './TagEditor';

interface FilterBarProps {
  id: string;
  facets: FacetsDto;
  filters: LibraryFilters;
  onChange: (update: (current: LibraryFilters) => LibraryFilters) => void;
}

/** The library's filters: a row of dropdown menus, with the controls that are not yet menus below it. */
export function FilterBar({ id, facets, filters, onChange }: FilterBarProps) {
  const options = filterOptions(facets, filters);
  const now = new Date();
  const setDates = (from: string | undefined, to: string | undefined) =>
    onChange(({ from: _f, to: _t, ...rest }) => ({
      ...rest,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    }));
  const activePreset = DATE_PRESETS.find((p) => {
    const r = presetRange(p.id, now);
    return r.from === filters.from && r.to === filters.to;
  })?.id;

  const selectedTags = filters.tags ?? [];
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
      <div className="filter-extras">
        {facets.tags.length > 0 || selectedTags.length > 0 ? (
          // The tag box is itself the group named Tags.
          <div className="filter-group">
            <span className="filter-label" aria-hidden="true">
              Tags
            </span>
            <TagEditor
              tags={selectedTags}
              creatable={false}
              onChange={(change) => onChange((current) => replaceValues(current, 'tags', change(current.tags ?? [])))}
            />
          </div>
        ) : null}
        <div role="group" aria-label="Date" className="filter-group">
          <span className="filter-label" aria-hidden="true">
            Date
          </span>
          <div className="chips">
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="chip"
                aria-pressed={activePreset === p.id}
                onClick={() => {
                  if (activePreset === p.id) setDates(undefined, undefined);
                  else {
                    const r = presetRange(p.id, now);
                    setDates(r.from, r.to);
                  }
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="date-range">
            <label>
              From
              <input
                type="date"
                className="field"
                value={filters.from ?? ''}
                onChange={(e) => setDates(e.target.value || undefined, filters.to)}
              />
            </label>
            <label>
              To
              <input
                type="date"
                className="field"
                value={filters.to ?? ''}
                onChange={(e) => setDates(filters.from, e.target.value || undefined)}
              />
            </label>
          </div>
        </div>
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

/** A list filter as a dropdown: a trigger that reads what is picked, over a menu of toggles. */
function FilterMenu({ label, values, selected = [], onToggle, triggerRef }: FilterMenuProps) {
  const menuId = useId();
  const ownTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? ownTrigger;
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useDropdown(root, trigger);

  const summary = selected.length > 1 ? selected.length : selected[0];

  return (
    <div ref={root} className="filter-menu">
      <button
        ref={trigger}
        type="button"
        className="filter-trigger"
        data-active={selected.length > 0}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        {summary === undefined ? label : `${label}: ${summary}`}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div id={menuId} role="group" aria-label={label} className="filter-options">
          {values.map((value) => (
            <button key={value} type="button" aria-pressed={selected.includes(value)} onClick={() => onToggle(value)}>
              <span className="filter-check" aria-hidden="true">
                ✓
              </span>
              {value}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Whether a dropdown is open. While it is, a pointer press or focus landing outside `root` closes it,
 * so only one is ever open, and Escape closes it and returns focus to its trigger.
 */
function useDropdown(root: RefObject<HTMLElement>, trigger: RefObject<HTMLElement>) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      if (!(e.target instanceof Node && root.current?.contains(e.target))) setOpen(false);
    };
    // Heard on the document, as focus is on the body once a picked value that had it is gone.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Closes the menu only, not a dialog or navigation around it.
      e.preventDefault();
      e.stopPropagation();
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
