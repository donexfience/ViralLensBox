'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import * as Tooltip from '@radix-ui/react-tooltip';
import { motion } from 'framer-motion';
import type { CitationDTO } from '@virallens/shared';
import { cn } from '@/lib/cn';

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
              className="inline-flex items-center px-1.5 py-0.5 mx-0.5 text-[11px] font-semibold rounded-md bg-slate-100 text-slate-500"
            >
              {num}
            </span>
          );
        }

        const isSelected = activeCitationId === cit.id;
        let colorClasses = isSelected
          ? 'bg-indigo-600 text-white shadow-sm ring-2 ring-indigo-300'
          : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white border border-indigo-200/80';

        if (cit.sourceDeleted) {
          colorClasses =
            'bg-slate-100 text-slate-400 line-through border border-slate-200 hover:bg-slate-200';
        } else if (cit.isSuperseded) {
          colorClasses = isSelected
            ? 'bg-amber-600 text-white ring-2 ring-amber-300'
            : 'bg-amber-50 text-amber-800 hover:bg-amber-500 hover:text-white border border-amber-300';
        }

        return (
          <Tooltip.Root key={idx}>
            <Tooltip.Trigger asChild>
              <motion.button
                whileHover={{ scale: 1.12 }}
                whileTap={{ scale: 0.94 }}
                type="button"
                onClick={() => onSelectCitation?.(cit)}
                className={cn(
                  'inline-flex items-center justify-center align-baseline min-w-[20px] h-[20px] px-1.5 mx-0.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer',
                  colorClasses,
                )}
              >
                {num}
              </motion.button>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                sideOffset={6}
                className="z-50 max-w-xs rounded-xl bg-slate-900 text-white px-3 py-2 text-xs shadow-xl border border-white/10"
              >
                <p className="font-semibold truncate">{cit.documentName}</p>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {cit.sourceDeleted
                    ? 'This file was deleted'
                    : cit.isSuperseded
                      ? `Older version (v${cit.versionNumber}) · Page ${cit.pageStart}`
                      : `Version ${cit.versionNumber} · Page ${cit.pageStart}${cit.isTable ? ' · Table' : ''}`}
                </p>
                <p className="text-[10px] text-indigo-300 mt-1">Click to view source passage</p>
                <Tooltip.Arrow className="fill-slate-900" />
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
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
            <div className="overflow-x-auto my-3 rounded-xl border border-slate-200/90 shadow-sm">
              <table className="my-0 border-0">{children}</table>
            </div>
          ),
          img: ({ alt }) => (
            <span className="inline-block text-xs px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
              External image hidden for privacy{alt ? ` (${alt})` : ''}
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
                className="text-indigo-600 underline decoration-indigo-300 hover:decoration-indigo-600 transition"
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
