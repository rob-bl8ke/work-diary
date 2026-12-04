import { DEFAULT_DELIMITERS, delimiterProblem, delimitersInForce, type Delimiters } from '@work-diary/shared';
import { useId } from 'react';

interface DelimiterSettingsProps {
  /** The pair as the frontmatter or the draft writes it, '' for one left out. */
  written: Delimiters;
  /** Absent unless the template is being edited. */
  onChange?: (written: Delimiters) => void;
}

const ENDS = [
  ['prefix', 'Prefix'],
  ['suffix', 'Suffix'],
] as const;

/** The template's own delimiters, folded away: most templates keep the defaults. */
export function DelimiterSettings({ written, onChange }: DelimiterSettingsProps) {
  const title = useId();
  const { prefix, suffix } = delimitersInForce(written);
  const problem = delimiterProblem(written.prefix, written.suffix);

  return (
    <div className="delimiters">
      <details aria-labelledby={title}>
        <summary id={title}>
          <span>Delimiters</span> <code>{`${prefix} ${suffix}`}</code>
        </summary>
        <div className="delimiter-fields">
          {ENDS.map(([end, label]) => (
            <label key={end} className="variable-field">
              {label}
              <input
                className="field"
                autoComplete="off"
                spellCheck={false}
                placeholder={DEFAULT_DELIMITERS[end]}
                disabled={!onChange}
                value={written[end]}
                onChange={(e) => onChange?.({ ...written, [end]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <p className="variable-hint">{onChange ? 'Leave both blank for the defaults.' : 'Edit the template to change them.'}</p>
      </details>
      {/* Outside the fold: it is why Save is disabled, or why a file's own pair is not in force. */}
      {problem ? (
        <p className="variable-warning" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
