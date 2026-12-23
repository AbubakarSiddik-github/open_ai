import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export interface MarkdownProps {
  content: string;
  className?: string;
}

/**
 * Safe sanitized Markdown renderer for untrusted assistant/catalog text.
 * Uses react-markdown + remark-gfm ONLY (no rehype-raw, no dangerouslySetInnerHTML).
 */
export function Markdown({ content, className = '' }: MarkdownProps) {
  return (
    <div
      className={`text-base leading-[1.6] text-ink space-y-2.5 min-w-0 max-w-full break-words [overflow-wrap:anywhere] ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          h1: ({ children }) => (
            <h1 className="text-xl font-bold text-ink tracking-[-0.015em] mt-3 first:mt-0">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-lg font-bold text-ink tracking-[-0.01em] mt-3 first:mt-0">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-base font-bold text-ink mt-2.5 first:mt-0">{children}</h3>
          ),
          p: ({ children }) => <p className="text-base leading-[1.6] text-ink">{children}</p>,
          ul: ({ children }) => <ul className="list-disc pl-5 space-y-1 text-ink">{children}</ul>,
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 space-y-1 text-ink">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-[1.55]">{children}</li>,
          strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
          em: ({ children }) => <em className="italic text-ink">{children}</em>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-brand-500 bg-brand-50/70 pl-3 py-1 rounded-r-input text-muted text-sm">
              {children}
            </blockquote>
          ),
          code: ({ children, className: codeClass }) => {
            const isBlock = Boolean(codeClass);
            if (isBlock) {
              return (
                <code className="block font-mono text-xs bg-ink text-canvas rounded-input p-3 overflow-x-auto leading-relaxed">
                  {children}
                </code>
              );
            }
            return (
              <code className="font-mono text-[13px] bg-brand-50 text-brand-700 border border-brand-200/70 rounded px-1.5 py-0.5">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <pre className="my-2">{children}</pre>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-700 font-medium underline underline-offset-2 hover:text-brand-800 break-all"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="max-w-full overflow-x-auto rounded-input border border-border bg-surface">
              <table className="w-full text-sm text-left tabular-nums">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="bg-canvas px-3 py-2 font-semibold text-ink border-b border-border">
              {children}
            </th>
          ),
          td: ({ children }) => <td className="px-3 py-2 border-b border-border/60">{children}</td>,
          hr: () => <hr className="border-border my-3" />,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
