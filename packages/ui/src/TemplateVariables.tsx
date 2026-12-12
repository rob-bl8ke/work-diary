import { delimitersInForce, extractVariables, findUnknownTransforms, renderPlaceholders, type Delimiters } from '@work-diary/shared';
import { useId, useMemo, useState } from 'react';
import { CopyButton } from './CopyButton';
import { DelimiterSettings } from './DelimiterSettings';
import { MarkdownBody } from './MarkdownBody';

interface TemplateVariablesProps {
  /** The template's slug, for the images it links. */
  slug: string;
  /** The template as it now reads: the draft while it is edited. */
  body: string;
  /** Whether its tab is the one on screen. */
  shown: boolean;
  /** The template's delimiters as their fields show them. */
  delimiters: Delimiters;
  /** Absent unless the template is being edited. */
  onDelimitersChange?: (delimiters: Delimiters) => void;
  brokenLinks?: readonly string[];
}

/**
 * Filling a template in: a field for each variable, above the body rendered with their values.
 * The values live only as long as this does, and are never saved. A name that leaves the body and
 * returns, as one does while it is being retyped, finds its value again.
 */
export function TemplateVariables({ slug, body, shown, delimiters, onDelimitersChange, brokenLinks }: TemplateVariablesProps) {
  const [values, setValues] = useState<ReadonlyMap<string, string>>(new Map());
  const { prefix, suffix } = delimitersInForce(delimiters);
  const names = useMemo(() => extractVariables(body, { prefix, suffix }), [body, prefix, suffix]);
  const unknown = useMemo(() => findUnknownTransforms(body, { prefix, suffix }), [body, prefix, suffix]);
  // Out of sight the preview is not drawn, so typing in the editor does not redraw it, diagrams
  // and all, and the page never holds two copies of the body.
  const rendered = useMemo(
    () => (shown ? renderPlaceholders(body, values, { prefix, suffix }) : undefined),
    [shown, body, values, prefix, suffix],
  );
  const previewTitle = useId();

  return (
    <div className="template-variables">
      <div className="variable-fields">
        {names.map((name) => (
          <label key={name} className="variable-field">
            {name}
            <input
              className="field"
              autoComplete="off"
              spellCheck={false}
              value={values.get(name) ?? ''}
              onChange={(e) => setValues(new Map(values).set(name, e.target.value))}
            />
          </label>
        ))}
        {names.length === 0 ? (
          <p className="variable-hint">
            No placeholders yet. Write <code>{`${prefix}name${suffix}`}</code> in the template to get a field for it.
          </p>
        ) : null}
        {/* Always there, so that a screen reader hears a warning that appears. */}
        <p className="variable-warning" role="status">
          {unknown.length > 0
            ? `Unknown transform${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. A placeholder that uses one is left as written.`
            : null}
        </p>
        <DelimiterSettings written={delimiters} onChange={onDelimitersChange} />
      </div>
      <section className="variable-preview" aria-labelledby={previewTitle}>
        <div className="variable-preview-bar">
          <h2 id={previewTitle}>Preview</h2>
          <CopyButton label="Copy rendered Markdown" text={() => rendered ?? ''} />
        </div>
        {rendered === undefined ? null : <MarkdownBody slug={slug} brokenLinks={brokenLinks}>{rendered}</MarkdownBody>}
      </section>
    </div>
  );
}
