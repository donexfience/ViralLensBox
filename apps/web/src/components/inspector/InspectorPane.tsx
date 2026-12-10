'use client';

import React, { useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  History,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CitationDTO, DocumentDTO, DocumentVersionDTO } from '@virallens/shared';
import { api } from '@/lib/api';
import {
  formatFileSize,
  formatFriendlyDate,
  friendlyMatchStrength,
  friendlySafetyCopy,
} from '@/lib/cn';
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

  return (
    <AnimatePresence>
      {mode && (
        <motion.aside
          key="inspector-drawer"
          initial={{ x: 64, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 64, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 360, damping: 32 }}
          className="w-full lg:w-[410px] xl:w-[450px] border-l border-slate-200/80 bg-white/95 backdrop-blur-xl flex flex-col h-full shrink-0 shadow-[-8px_0_32px_rgba(15,23,42,0.04)] z-20"
        >
          {mode.kind === 'citation' ? (
            <CitationView citation={mode.citation} onClose={onClose} />
          ) : (
            <DocumentView
              doc={mode.document}
              versions={mode.versions}
              versionInputRef={versionInputRef}
              onClose={onClose}
              onUploadNewVersion={onUploadNewVersion}
              onDeleteDocument={onDeleteDocument}
              onAskQuestion={onAskQuestion}
            />
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function CitationView({ citation, onClose }: { citation: CitationDTO; onClose: () => void }) {
  const isPdf = citation.documentName.toLowerCase().endsWith('.pdf');

  return (
    <>
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white text-xs font-semibold shadow-sm shrink-0">
            {citation.citationIndex}
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-sm font-semibold text-slate-950 truncate">
              Where this came from
            </h3>
            <p className="text-xs text-slate-500 truncate">{citation.documentName}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-xl text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition"
          aria-label="Close panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {citation.sourceDeleted && (
          <div className="p-4 rounded-2xl bg-slate-100 border border-slate-200 text-xs text-slate-700 flex items-start gap-3">
            <Trash2 className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900">This document was deleted</p>
              <p className="mt-1 text-slate-600 leading-relaxed">
                When you deleted this file, we also removed its saved excerpt so nothing from it
                remains.
              </p>
            </div>
          </div>
        )}

        {!citation.sourceDeleted && citation.isSuperseded && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200/80 text-xs text-amber-900 flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">From an older version (v{citation.versionNumber})</p>
              <p className="mt-1 text-amber-800 leading-relaxed">
                You uploaded a newer version (v{citation.currentVersionNumber ?? citation.versionNumber + 1})
                since this answer was written. Ask again to check the latest file.
              </p>
            </div>
          </div>
        )}

        {/* Friendly Location Badges */}
        <div className="grid grid-cols-2 gap-2.5">
          <InfoChip
            label="Location"
            value={
              citation.pageStart === citation.pageEnd
                ? `Page ${citation.pageStart}`
                : `Pages ${citation.pageStart}–${citation.pageEnd}`
            }
          />
          <InfoChip
            label="Version"
            value={
              citation.sourceDeleted
                ? `v${citation.versionNumber} · Deleted`
                : citation.isSuperseded
                  ? `v${citation.versionNumber} · Older`
                  : `v${citation.versionNumber} · Latest`
            }
          />
          <InfoChip
            label="Format"
            value={citation.isTable ? 'Table data' : 'Document text'}
          />
          <InfoChip
            label="Relevance"
            value={friendlyMatchStrength(citation.denseScore)}
          />
        </div>

        {citation.sectionHeading && (
          <div className="px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200/70">
            <span className="text-[11px] font-medium text-slate-400 block">Section</span>
            <span className="text-xs font-semibold text-slate-800 mt-0.5 block">
              {citation.sectionHeading}
            </span>
          </div>
        )}

        {!citation.sourceDeleted && (
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2.5">
              {citation.isTable ? (
                <Table2 className="w-4 h-4 text-indigo-500" />
              ) : (
                <BookOpen className="w-4 h-4 text-indigo-500" />
              )}
              <span>Exact passage from your file</span>
            </div>
            <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-slate-200/80 shadow-inner">
              <MarkdownWithCitations content={citation.excerpt} citations={[]} />
            </div>
          </div>
        )}

        {!citation.sourceDeleted && citation.documentId && (
          <div className="pt-1 flex items-center gap-2.5">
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
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white text-xs font-semibold transition shadow-sm"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Page {citation.pageStart}
              </a>
            )}
            <a
              href={api.documentDownloadUrl(
                citation.documentId,
                citation.versionId ?? undefined,
                false,
              )}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition"
            >
              <Download className="w-3.5 h-3.5" />
              Download File
            </a>
          </div>
        )}
      </div>
    </>
  );
}

function DocumentView({
  doc,
  versions,
  versionInputRef,
  onClose,
  onUploadNewVersion,
  onDeleteDocument,
  onAskQuestion,
}: {
  doc: DocumentDTO;
  versions: DocumentVersionDTO[];
  versionInputRef: React.RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onUploadNewVersion: (documentId: string, file: File) => void;
  onDeleteDocument: (documentId: string, displayName: string) => void;
  onAskQuestion: (question: string, documentId: string) => void;
}) {
  const active = doc.activeVersion ?? doc.latestVersion;

  return (
    <>
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="font-display text-sm font-semibold text-slate-950 truncate">
              {doc.displayName}
            </h3>
            <p className="text-xs text-slate-500">
              {active
                ? `Version ${active.versionNumber} · ${formatFileSize(active.fileSize)}`
                : 'Preparing file'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-xl text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition"
          aria-label="Close panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* Actions */}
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
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white text-xs font-semibold transition shadow-sm"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Newer Version
          </button>
          <a
            href={api.documentDownloadUrl(doc.id)}
            className="inline-flex items-center justify-center p-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 transition"
            title="Download file"
          >
            <Download className="w-4 h-4" />
          </a>
          <button
            type="button"
            onClick={() => onDeleteDocument(doc.id, doc.displayName)}
            className="inline-flex items-center justify-center p-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200/80 transition"
            title="Delete permanently"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        {/* Friendly Stats */}
        {active && (
          <div className="grid grid-cols-3 gap-2.5">
            <InfoChip label="Pages" value={`${active.pageCount}`} />
            <InfoChip label="Tables" value={`${active.tableCount}`} />
            <InfoChip label="Updated" value={formatFriendlyDate(active.createdAt)} />
          </div>
        )}

        {/* Overview */}
        {active?.summary && (
          <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-50/80 to-violet-50/50 border border-indigo-100">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-900 mb-1.5">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              What’s inside
            </span>
            <p className="text-xs text-slate-700 leading-relaxed">{active.summary}</p>
          </div>
        )}

        {/* Suggested Questions */}
        {active && active.suggestedQuestions.length > 0 && (
          <div>
            <span className="text-xs font-semibold text-slate-700 block mb-2.5">
              Try asking about this file
            </span>
            <div className="space-y-2">
              {active.suggestedQuestions.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onAskQuestion(q, doc.id)}
                  className="group w-full text-left px-3.5 py-2.5 rounded-xl border border-slate-200/90 hover:border-indigo-300 hover:bg-indigo-50/40 text-xs text-slate-700 flex items-center justify-between gap-2 transition"
                >
                  <span className="leading-snug">{q}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Friendly Safety Check */}
        {active && (
          <div>
            <span className="text-xs font-semibold text-slate-700 block mb-2.5">Safety check</span>
            {active.securityFlags.length === 0 ? (
              <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 text-xs text-emerald-900 flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>All clear — no hidden text or unusual instructions found.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {active.securityFlags.map((flag, i) => {
                  const friendly = friendlySafetyCopy(flag);
                  return (
                    <div
                      key={i}
                      className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200/90 text-xs text-amber-950"
                    >
                      <div className="flex items-center gap-2 font-semibold">
                        <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>{friendly.title}</span>
                      </div>
                      <p className="mt-1 text-amber-900/90 leading-relaxed">{friendly.detail}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Sections */}
        {active && active.outline.length > 0 && (
          <div>
            <span className="text-xs font-semibold text-slate-700 block mb-2">
              Sections ({active.outline.length})
            </span>
            <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
              {active.outline.map((heading, i) => (
                <div
                  key={i}
                  className="text-xs text-slate-600 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-100 truncate"
                >
                  {heading}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Friendly Version History */}
        <div>
          <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-2.5">
            <History className="w-3.5 h-3.5 text-slate-500" />
            Version history
          </span>
          <div className="space-y-2.5">
            {versions.map((v) => (
              <div
                key={v.id}
                className={`p-3.5 rounded-2xl border text-xs ${
                  v.status === 'active'
                    ? 'bg-emerald-50/40 border-emerald-200/90'
                    : v.status === 'failed'
                      ? 'bg-rose-50/50 border-rose-200'
                      : 'bg-slate-50/80 border-slate-200/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">Version {v.versionNumber}</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      v.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800'
                        : v.status === 'superseded'
                          ? 'bg-slate-200/80 text-slate-600'
                          : v.status === 'failed'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-indigo-100 text-indigo-700'
                    }`}
                  >
                    {v.status === 'active' && <CheckCircle2 className="w-3 h-3" />}
                    {v.status === 'active'
                      ? 'Current'
                      : v.status === 'superseded'
                        ? 'Replaced'
                        : v.status === 'failed'
                          ? 'Could not read'
                          : 'Updating'}
                  </span>
                </div>

                {v.diffSummary && (
                  <p className="mt-2 text-[11px] text-indigo-900 bg-indigo-50/80 px-2.5 py-1.5 rounded-lg border border-indigo-100">
                    {v.diffSummary.summary}
                  </p>
                )}

                {v.errorMessage && (
                  <p className="mt-2 text-[11px] text-rose-700">{v.errorMessage}</p>
                )}

                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Clock className="w-3 h-3" />
                  <span>{formatFriendlyDate(v.createdAt)}</span>
                  <span>·</span>
                  <span>{formatFileSize(v.fileSize)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function InfoChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3.5 py-2.5 rounded-2xl bg-slate-50/90 border border-slate-200/70">
      <span className="block text-[11px] text-slate-400 font-medium">{label}</span>
      <span className="block text-xs font-semibold text-slate-800 mt-0.5 truncate">{value}</span>
    </div>
  );
}
