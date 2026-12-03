import { isValidElement, useEffect, useState, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';

/** Rendered Markdown in the reading view (uix.md §16). Every body there goes through here. */
export function MarkdownBody({ children }: { children: string }) {
  return (
    <article className="document-body">
      <Markdown components={components}>{children}</Markdown>
    </article>
  );
}

const components: Components = {
  // Only code blocks arrive as <pre>, so inline code keeps the default element.
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
};

function CodeBlock({ children }: { children?: ReactNode }) {
  const codeProps = isValidElement<{ children?: string; className?: string }>(children) ? children.props : {};
  // The Markdown converter ends every block with a newline that is not part of its text.
  const text = (codeProps.children ?? '').replace(/\n$/, '');
  const language = /(?:^| )language-(\S+)/.exec(codeProps.className ?? '')?.[1];
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Refused, or no clipboard outside a secure context: no tick, so nothing claims success.
    }
  }

  return (
    <div className="code-block">
      <div className="code-block-controls">
        {language ? <span className="code-language">{language}</span> : null}
        <button type="button" className="code-copy" aria-label={copied ? 'Copied' : 'Copy code'} onClick={() => void copy()}>
          {copied ? <TickIcon /> : <CopyIcon />}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

const ICON_PROPS = {
  viewBox: '0 0 24 24',
  width: 16,
  height: 16,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function CopyIcon() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </svg>
  );
}

function TickIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
