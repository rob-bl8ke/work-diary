import { Link } from '@tanstack/react-router';
import { linkedSlug } from '@work-diary/shared';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import powershell from 'highlight.js/lib/languages/powershell';
import { common } from 'lowlight';
import { createContext, isValidElement, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import rehypeHighlight, { type Options as HighlightOptions } from 'rehype-highlight';
import remarkGfm from 'remark-gfm';

// Naming any languages replaces the default set, so the common ones are listed alongside the extras.
const highlightOptions: HighlightOptions = { languages: { ...common, dockerfile, powershell } };

/** The Slugs of linked documents that no longer exist. */
const BrokenLinks = createContext<readonly string[]>([]);

/** Rendered Markdown in the reading view (uix.md §16). Every body there goes through here. */
export function MarkdownBody({ children, brokenLinks = [] }: { children: string; brokenLinks?: readonly string[] }) {
  return (
    <BrokenLinks.Provider value={brokenLinks}>
      <article className="document-body">
        {/* Colours only fences naming a language it knows; any other stays plain text. */}
        <Markdown
          components={components}
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[[rehypeHighlight, highlightOptions]]}
        >
          {children}
        </Markdown>
      </article>
    </BrokenLinks.Provider>
  );
}

const components: Components = {
  a: ({ node: _, ...props }) => <MarkdownLink {...props} />,
  // Only code blocks arrive as <pre>, so inline code keeps the default element.
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  // A wide table scrolls inside this box; focusable so the keyboard can scroll it too.
  table: ({ node: _, ...props }) => (
    <div className="table-scroll" role="group" aria-label="Table" tabIndex={0}>
      <table {...props} />
    </div>
  ),
};

/** A link to another document opens it in the app; any other link is left to the browser. */
function MarkdownLink(props: ComponentProps<'a'>) {
  const broken = useContext(BrokenLinks);
  const slug = props.href === undefined ? undefined : linkedSlug(props.href);
  if (slug === undefined) return <a {...props} />;
  if (broken.includes(slug)) {
    return (
      <s className="broken-link" title="File not found">
        {props.children}
        <span className="sr-only"> (file not found)</span>
      </s>
    );
  }
  return (
    // Keeps the library filters, so the Library link still returns to the same view.
    <Link to="/entries/$slug" params={{ slug }} search={(filters) => filters} title={props.title}>
      {props.children}
    </Link>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const className = isValidElement<{ className?: string }>(children) ? children.props.className : undefined;
  const language = /(?:^| )language-(\S+)/.exec(className ?? '')?.[1];
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    // Read from the page: highlighting splits the code into many elements.
    // The Markdown converter ends every block with a newline that is not part of its text.
    const text = (pre.current?.textContent ?? '').replace(/\n$/, '');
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
      <pre ref={pre}>{children}</pre>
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
