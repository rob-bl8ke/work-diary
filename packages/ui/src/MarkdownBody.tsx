import { Link } from '@tanstack/react-router';
import { linkedAsset, linkedSlug, type Delimiters } from '@work-diary/shared';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import powershell from 'highlight.js/lib/languages/powershell';
import { common } from 'lowlight';
import { createContext, isValidElement, useContext, useRef, type ComponentProps, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import rehypeHighlight, { type Options as HighlightOptions } from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { imageUrl } from './api';
import { CopyButton } from './CopyButton';
import { DiagramBlock, type DrawWithConsent } from './DiagramBlock';
import { openMermaidFrame } from './openMermaidFrame';
import { drawWithPlantUml } from './plantUml';
import { usePlaceholderTint } from './placeholderTint';

// Naming any languages replaces the default set, so the common ones are listed alongside the extras.
const highlightOptions: HighlightOptions = { languages: { ...common, dockerfile, powershell } };

/** The Slugs of linked documents that no longer exist. */
const BrokenLinks = createContext<readonly string[]>([]);

/** The entry the body belongs to, whose assets folder its images are in. */
const EntrySlug = createContext('');

/** Where to fetch what a link points to: an image of the entry's folder comes from the API. */
function useAssetUrl(url: string | undefined): string | undefined {
  const slug = useContext(EntrySlug);
  const name = url === undefined ? undefined : linkedAsset(url);
  return name === undefined ? url : imageUrl(slug, name);
}

/** Rendered Markdown in the reading view (uix.md §16). Every body there goes through here. */
export function MarkdownBody({
  children,
  slug,
  brokenLinks = [],
  tintPlaceholders,
}: {
  children: string;
  /** The entry whose body this is. */
  slug: string;
  brokenLinks?: readonly string[];
  /** Given a template's delimiters, its placeholders are tinted. */
  tintPlaceholders?: Delimiters;
}) {
  const article = useRef<HTMLElement>(null);
  usePlaceholderTint(article, children, tintPlaceholders);
  return (
    <EntrySlug.Provider value={slug}>
      <BrokenLinks.Provider value={brokenLinks}>
        <article ref={article} className="document-body">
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
    </EntrySlug.Provider>
  );
}

const components: Components = {
  a: ({ node: _, ...props }) => <MarkdownLink {...props} />,
  img: ({ node: _, ...props }) => <MarkdownImage {...props} />,
  // Only code blocks arrive as <pre>, so inline code keeps the default element.
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  // A wide table scrolls inside this box; focusable so the keyboard can scroll it too.
  table: ({ node: _, ...props }) => (
    <div className="table-scroll" role="group" aria-label="Table" tabIndex={0}>
      <table {...props} />
    </div>
  ),
};

function MarkdownImage({ src, alt = '', ...props }: ComponentProps<'img'>) {
  return <img {...props} src={useAssetUrl(src)} alt={alt} />;
}

/** A link to another document opens it in the app; any other link is left to the browser. */
function MarkdownLink(props: ComponentProps<'a'>) {
  const broken = useContext(BrokenLinks);
  const href = useAssetUrl(props.href);
  const slug = props.href === undefined ? undefined : linkedSlug(props.href);
  if (slug === undefined) return <a {...props} href={href} />;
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

const drawWithMermaid: DrawWithConsent = async (source) => ({ svg: await (await openMermaidFrame())(source) });

const plantUml = { kind: 'PlantUML', draw: drawWithPlantUml };

/** The fence languages that are drawn as diagrams. */
const diagramLanguages = new Map<string, { kind: string; draw: DrawWithConsent }>([
  ['mermaid', { kind: 'Mermaid', draw: drawWithMermaid }],
  ['plantuml', plantUml],
  ['puml', plantUml],
]);

function CodeBlock({ children }: { children?: ReactNode }) {
  const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : undefined;
  const language = /(?:^| )language-(\S+)/.exec(code?.className ?? '')?.[1];
  const pre = useRef<HTMLPreElement>(null);

  const diagram = language ? diagramLanguages.get(language) : undefined;
  if (diagram) {
    // Highlighting knows no diagram language, so the code is still the one string that was written.
    return <DiagramBlock {...diagram} source={withoutFinalNewline(String(code?.children ?? ''))} />;
  }

  return (
    <div className="code-block">
      <div className="code-block-controls">
        {language ? <span className="code-language">{language}</span> : null}
        {/* Read from the page: highlighting splits the code into many elements. */}
        <CopyButton label="Copy code" text={() => withoutFinalNewline(pre.current?.textContent ?? '')} />
      </div>
      <pre ref={pre}>{children}</pre>
    </div>
  );
}

/** The Markdown converter ends every block with a newline that is not part of its text. */
function withoutFinalNewline(text: string): string {
  return text.replace(/\n$/, '');
}
