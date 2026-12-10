'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { CitationDTO } from '@virallens/shared';

interface MarkdownWithCitationsProps {
  content: string;
  citations: CitationDTO[];
  activeCitationId?: string | null;
  onSelectCitation?: (citation: CitationDTO) => void;
}

export function MarkdownWithCitations({
  content,
  citations,
  activeCitationId,
  onSelectCitation,
}: MarkdownWithCitationsProps) {
  const citationMap = new Map<number, CitationDTO>();
  for (const c of citations) {
    citationMap.set(c.citationIndex, c);
  }

  const renderWithInlineCitations = (children: React.ReactNode): React.ReactNode => {
    return React.Children.map(children, (child) => {
      if (typeof child !== 'string') return child;
      const parts = child.split(/(\[\d+\])/g);
      if (parts.length === 1) return child;

      return parts.map((part, idx) => {
        const match = part.match(/^\[(\d+)\]$/);
        if (!match) return <React.Fragment key={idx}>{part}</React.Fragment>;

        const num = Number(match[1]);
        const cit = citationMap.get(num);
        if (!cit) {
          return (
            <span
              key={idx}
              className="inline-flex items-center px-1 py-0.5 mx-0.5 text-[10px] font-mono rounded bg-slate-100 text-slate-500"
            >
              [{num}]
            </span>
          );
        }

        const isSelected = activeCitationId === cit.id;
        let colorClasses = isSelected
          ? 'bg-indigo-600 text-white ring-2 ring-indigo-300'
          : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200';

        if (cit.sourceDeleted) {
          colorClasses =
            'bg-slate-100 text-slate-400 line-through border border-slate-200 hover:bg-slate-200';
        } else if (cit.isSuperseded) {
          colorClasses = isSelected
            ? 'bg-amber-600 text-white ring-2 ring-amber-300'
            : 'bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-300';
        }

        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectCitation?.(cit)}
            title={
              cit.sourceDeleted
                ? `${cit.documentName} — Source deleted`
                : cit.isSuperseded
                  ? `${cit.documentName} v${cit.versionNumber} (Superseded by v${cit.currentVersionNumber}) · Page ${cit.pageStart}`
                  : `${cit.documentName} v${cit.versionNumber} · Page ${cit.pageStart}`
            }
            className={`inline-flex items-center align-baseline px-1.5 py-0.5 mx-0.5 text-[11px] font-mono font-semibold rounded transition cursor-pointer ${colorClasses}`}
          >
            {num}
          </button>
        );
      });
    });
  };

  return (
    <div className="vl-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p>{renderWithInlineCitations(children)}</p>,
          li: ({ children }) => <li>{renderWithInlineCitations(children)}</li>,
          td: ({ children }) => <td>{renderWithInlineCitations(children)}</td>,
          th: ({ children }) => <th>{renderWithInlineCitations(children)}</th>,
          blockquote: ({ children }) => <blockquote>{renderWithInlineCitations(children)}</blockquote>,
          table: ({ children }) => (
            <div className="overflow-x-auto my-2 rounded-lg border border-slate-200">
              <table className="my-0 border-0">{children}</table>
            </div>
          ),
          // Block external images from untrusted document output (exfiltration defense)
          img: ({ alt }) => (
            <span className="inline-block text-xs font-mono px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
              [External image blocked{alt ? `: ${alt}` : ''}]
            </span>
          ),
          a: ({ href, children }) => {
            const safe = href && /^https?:\/\//i.test(href);
            if (!safe) return <span>{children}</span>;
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-indigo-600 underline hover:text-indigo-800"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
