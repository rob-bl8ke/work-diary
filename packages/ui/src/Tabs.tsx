import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface Tab {
  id: string;
  label: string;
  content: ReactNode;
}

interface TabsProps {
  /** Names the tab strip. */
  label: string;
  /** At least one; the first is selected to begin with. */
  tabs: Tab[];
}

/** Where each key moves to from the tab at `at`, in a strip of `count`; Left and Right wrap round. */
const MOVES: Record<string, (at: number, count: number) => number> = {
  ArrowLeft: (at, count) => (at - 1 + count) % count,
  ArrowRight: (at, count) => (at + 1) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/**
 * Content split into tabs (the ARIA tabs pattern, selecting as focus moves). A lone tab is just
 * its content, with no strip. Every panel stays mounted while hidden, so it keeps its state.
 */
export function Tabs({ label, tabs }: TabsProps) {
  const prefix = useId();
  const [chosen, setChosen] = useState<string>();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // The chosen tab may no longer apply.
  const selected = tabs.find((tab) => tab.id === chosen) ?? tabs[0];
  const hasStrip = tabs.length > 1;
  const tabId = (id: string) => `${prefix}tab-${id}`;
  const panelId = (id: string) => `${prefix}panel-${id}`;

  const onKeyDown = (event: KeyboardEvent, at: number) => {
    const move = MOVES[event.key];
    // With a modifier these keys are the browser's: Alt+Left is Back.
    if (!move || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const next = tabs[move(at, tabs.length)]!;
    setChosen(next.id);
    buttons.current.get(next.id)?.focus();
  };

  // The strip's place is held when it is absent, so a second tab arriving remounts no panel.
  return (
    <>
      {hasStrip ? (
        <div className="tab-strip" role="tablist" aria-label={label}>
          {tabs.map((tab, at) => (
            <button
              key={tab.id}
              ref={(button) => {
                if (button) buttons.current.set(tab.id, button);
                else buttons.current.delete(tab.id);
              }}
              type="button"
              role="tab"
              id={tabId(tab.id)}
              aria-controls={panelId(tab.id)}
              aria-selected={tab === selected}
              tabIndex={tab === selected ? 0 : -1}
              onClick={() => setChosen(tab.id)}
              onKeyDown={(event) => onKeyDown(event, at)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : null}
      {tabs.map((tab) => (
        <div
          key={tab.id}
          {...(hasStrip
            ? { role: 'tabpanel', id: panelId(tab.id), 'aria-labelledby': tabId(tab.id), tabIndex: 0 }
            : {})}
          hidden={tab !== selected}
        >
          {tab.content}
        </div>
      ))}
    </>
  );
}
