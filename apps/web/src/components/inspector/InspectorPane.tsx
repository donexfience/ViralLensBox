'use client';

import React, { useRef } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  GitBranch,
  History,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CitationDTO, DocumentDTO, DocumentVersionDTO } from '@virallens/shared';
import { api } from '@/lib/api';
import { MarkdownWithCitations } from '@/components/chat/MarkdownWithCitations';

export type InspectorMode =
  | { kind: 'citation'; citation: CitationDTO }
  | { kind: 'document'; document: DocumentDTO; versions: DocumentVersionDTO[] }
  | null;

interface InspectorPaneProps {
  mode: InspectorMode;
  onClose: () => void;
  onUploadNewVersion: (documentId: string, file: File) => void;
  onDeleteDocument: (documentId: string, displayName: string) => void;
  onAskQuestion: (question: string, documentId: string) => void;
}

export function InspectorPane({
  mode,
  onClose,
  onUploadNewVersion,
  onDeleteDocument,
  onAskQuestion,
}: InspectorPaneProps) {
  const versionInputRef = useRef<HTMLInputElement>(null);

  if (!mode) return null;

  if (mode.kind === 'citation') {
    const { citation } = mode;
    const isPdf = citation.documentName.toLowerCase().endsWith('.pdf');

    return (
      <aside className="w-full lg:w-[400px] xl:w-[440px] border-l border-slate-200 bg-white flex flex-col h-full shrink-0">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-indigo-600 text-white text-xs font-mono font-semibold shrink-0">
              {citation.citationIndex}
            </span>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-900 truncate">Source Inspector</h3>
              <p className="text-[11px] text-slate-500 truncate">{citation.documentName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
            aria-label="Close inspector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Status Warnings */}
          {citation.sourceDeleted && (
            <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
              <Trash2 className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-900">Source permanently deleted</p>
                <p className="mt-1 text-slate-600 leading-relaxed">
                  This document was hard-deleted. Its raw file, search chunks, embeddings, and
                  verbatim citation excerpt have been scrubbed.
                </p>
              </div>
            </div>
          )}

          {!citation.sourceDeleted && citation.isSuperseded && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Superseded Version (v{citation.versionNumber})</p>
                <p className="mt-1 text-amber-800 leading-relaxed">
                  This answer cited <strong>v{citation.versionNumber}</strong>, which has since been
                  replaced by <strong>v{citation.currentVersionNumber ?? citation.versionNumber + 1}</strong>.
                  Ask again to query the latest active version.
                </p>
              </div>
            </div>
          )}

          {/* Provenance Metadata Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <MetaPill
              label="Version"
              value={
                citation.sourceDeleted
                  ? `v${citation.versionNumber} (Deleted)`
                  : citation.isSuperseded
                    ? `v${citation.versionNumber} (Superseded)`
                    : `v${citation.versionNumber} · Active`
              }
            />
            <MetaPill
              label="Location"
              value={
                citation.pageStart === citation.pageEnd
                  ? `Page ${citation.pageStart}`
                  : `Pages ${citation.pageStart}–${citation.pageEnd}`
              }
            />
            <MetaPill
              label="Block Type"
              value={citation.isTable ? 'Structured Table' : 'Text Passage'}
            />
            <MetaPill
              label="Retrieval Score"
              value={
                citation.denseScore !== null
                  ? `Cos ${citation.denseScore.toFixed(2)} · RRF ${citation.score.toFixed(3)}`
                  : `RRF ${citation.score.toFixed(3)}`
              }
            />
          </div>

          {citation.sectionHeading && (
            <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block">
                Section Breadcrumb
              </span>
              <span className="text-slate-800 font-medium">{citation.sectionHeading}</span>
            </div>
          )}

          {/* Verbatim Source Passage */}
          {!citation.sourceDeleted && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  {citation.isTable ? (
                    <Table2 className="w-3.5 h-3.5 text-indigo-500" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
                  )}
                  Verbatim Source Excerpt
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <MarkdownWithCitations content={citation.excerpt} citations={[]} />
              </div>
            </div>
          )}

          {/* File Actions */}
          {!citation.sourceDeleted && citation.documentId && (
            <div className="pt-2 flex items-center gap-2">
              {isPdf && (
                <a
                  href={api.documentDownloadUrl(
                    citation.documentId,
                    citation.versionId ?? undefined,
                    true,
                    citation.pageStart,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open PDF (p.{citation.pageStart})
                </a>
              )}
              <a
                href={api.documentDownloadUrl(
                  citation.documentId,
                  citation.versionId ?? undefined,
                  false,
                )}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-medium transition"
              >
                <Download className="w-3.5 h-3.5" />
                Download Original
              </a>
            </div>
          )}
        </div>
      </aside>
    );
  }

  // Document Inspector Mode
  const { document: doc, versions } = mode;
  const active = doc.activeVersion ?? doc.latestVersion;

  return (
    <aside className="w-full lg:w-[400px] xl:w-[440px] border-l border-slate-200 bg-white flex flex-col h-full shrink-0">
      <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-slate-900 truncate">{doc.displayName}</h3>
            <p className="text-[11px] text-slate-500">
              {active ? `v${active.versionNumber} · ${active.status}` : 'Processing'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
          aria-label="Close inspector"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Quick Actions: Upload New Version + Download + Hard Delete */}
        <div className="flex items-center gap-2">
          <input
            ref={versionInputRef}
            type="file"
            accept=".pdf,.docx,.csv,.tsv,.md,.txt"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onUploadNewVersion(doc.id, file);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => versionInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload New Version
          </button>
          <a
            href={api.documentDownloadUrl(doc.id)}
            className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-medium transition"
            title="Download active version"
          >
            <Download className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => onDeleteDocument(doc.id, doc.displayName)}
            className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium transition"
            title="Permanently hard-delete document"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Structural Stats */}
        {active && (
          <div className="grid grid-cols-3 gap-2">
            <MetaPill label="Pages" value={`${active.pageCount}`} />
            <MetaPill label="Tables" value={`${active.tableCount}`} />
            <MetaPill label="Chunks" value={`${active.chunkCount}`} />
          </div>
        )}

        {/* AI Document Brief */}
        {active?.summary && (
          <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-100">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-700 block mb-1">
              Document Overview
            </span>
            <p className="text-xs text-slate-700 leading-relaxed">{active.summary}</p>
          </div>
        )}

        {/* Suggested Questions for Unfamiliar Docs */}
        {active && active.suggestedQuestions.length > 0 && (
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block mb-2">
              Suggested Questions
            </span>
            <div className="space-y-1.5">
              {active.suggestedQuestions.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onAskQuestion(q, doc.id)}
                  className="w-full text-left px-3 py-2 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-xs text-slate-700 transition"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Security & Forensics Report */}
        {active && (
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block mb-2">
              Untrusted Content & Forensics Scan
            </span>
            {active.securityFlags.length === 0 ? (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>No prompt-injection patterns, hidden micro-text, or anomalies detected.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {active.securityFlags.map((flag, i) => (
                  <div
                    key={i}
                    className={`p-3 rounded-xl border text-xs ${
                      flag.severity === 'high'
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>{flag.code.replace(/_/g, ' ')}</span>
                      {flag.page ? <span className="font-mono text-[10px]">(p.{flag.page})</span> : null}
                    </div>
                    <p className="mt-1 leading-relaxed">{flag.message}</p>
                    {flag.sample && (
                      <code className="block mt-1.5 text-[10px] font-mono bg-white/70 px-2 py-1 rounded border border-black/10 truncate">
                        {flag.sample}
                      </code>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Section Outline */}
        {active && active.outline.length > 0 && (
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block mb-2">
              Detected Outline ({active.outline.length})
            </span>
            <ul className="space-y-1 max-h-40 overflow-y-auto pr-1">
              {active.outline.map((heading, i) => (
                <li
                  key={i}
                  className="text-xs text-slate-600 px-2.5 py-1 rounded bg-slate-50 border border-slate-100 truncate"
                >
                  {heading}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Version History Timeline */}
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-2">
            <History className="w-3.5 h-3.5" />
            Version History ({versions.length})
          </span>
          <div className="space-y-2">
            {versions.map((v) => (
              <div
                key={v.id}
                className={`p-3 rounded-xl border text-xs ${
                  v.status === 'active'
                    ? 'bg-emerald-50/40 border-emerald-200'
                    : v.status === 'failed'
                      ? 'bg-rose-50/50 border-rose-200'
                      : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900 flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-slate-500" />
                    v{v.versionNumber}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                      v.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800'
                        : v.status === 'superseded'
                          ? 'bg-slate-200 text-slate-600'
                          : v.status === 'failed'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-indigo-100 text-indigo-700'
                    }`}
                  >
                    {v.status === 'superseded' ? 'Superseded · Index Purged' : v.status}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1 truncate">{v.fileName}</p>
                {v.diffSummary && (
                  <p className="mt-1.5 text-[11px] text-indigo-800 bg-indigo-50 px-2 py-1 rounded border border-indigo-100">
                    {v.diffSummary.summary}
                  </p>
                )}
                {v.errorMessage && (
                  <p className="mt-1.5 text-[11px] text-rose-700">{v.errorMessage}</p>
                )}
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 font-mono">
                  <span>{new Date(v.createdAt).toLocaleString()}</span>
                  <span>{v.sha256Hash.slice(0, 10)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}

function MetaPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200">
      <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </span>
      <span className="block text-xs font-semibold text-slate-800 mt-0.5 truncate">{value}</span>
    </div>
  );
}
