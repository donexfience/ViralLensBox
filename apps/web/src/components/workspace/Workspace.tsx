'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Filter,
  GitBranch,
  Info,
  Loader2,
  Lock,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CitationDTO,
  ConversationDTO,
  DocumentDTO,
  GroundingConfidence,
  MessageDTO,
  SystemHealthDTO,
  UserDTO,
} from '@virallens/shared';
import { API_BASE, api } from '@/lib/api';
import { MarkdownWithCitations } from '@/components/chat/MarkdownWithCitations';
import { InspectorPane, type InspectorMode } from '@/components/inspector/InspectorPane';

interface WorkspaceProps {
  user: UserDTO;
  onLogout: () => void;
}

export function Workspace({ user, onLogout }: WorkspaceProps) {
  const [health, setHealth] = useState<SystemHealthDTO | null>(null);
  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [scopeDocIds, setScopeDocIds] = useState<string[]>([]);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streamStage, setStreamStage] = useState<string | null>(null);
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<{ kind: 'info' | 'error' | 'success'; text: string } | null>(
    null,
  );

  const [inspector, setInspector] = useState<InspectorMode>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const showToast = useCallback((kind: 'info' | 'error' | 'success', text: string) => {
    setToast({ kind, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  const refreshDocuments = useCallback(async () => {
    try {
      const res = await api.listDocuments();
      setDocuments(res.documents);
    } catch {
      // ignore transient poll errors
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    try {
      const res = await api.listConversations();
      setConversations(res.conversations);
      return res.conversations;
    } catch {
      return [];
    }
  }, []);

  // Initial load
  useEffect(() => {
    api.health().then(setHealth).catch(() => {});
    refreshDocuments();
    refreshConversations().then((convs) => {
      if (convs.length > 0) {
        setActiveConvId(convs[0].id);
        setScopeDocIds(convs[0].scopeDocumentIds);
      }
    });
  }, [refreshDocuments, refreshConversations]);

  // Live SSE subscription for document ingestion progress
  useEffect(() => {
    const es = new EventSource(`${API_BASE}/api/documents/events`, { withCredentials: true });
    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data) as {
          documentId: string;
          status: string;
          progressStage: string;
          progressPct: number;
          errorMessage?: string;
        };
        if (data.status === 'active' || data.status === 'failed') {
          refreshDocuments();
          if (data.status === 'failed' && data.errorMessage) {
            showToast('error', `Ingestion failed: ${data.errorMessage}`);
          }
        } else {
          setDocuments((prev) =>
            prev.map((d) => {
              if (d.id !== data.documentId || !d.latestVersion) return d;
              return {
                ...d,
                latestVersion: {
                  ...d.latestVersion,
                  status: data.status as DocumentDTO['latestVersion'] extends infer V
                    ? V extends { status: infer S }
                      ? S
                      : never
                    : never,
                  progressStage: data.progressStage,
                  progressPct: data.progressPct,
                },
              };
            }),
          );
        }
      } catch {
        // ignore keepalives
      }
    };
    return () => es.close();
  }, [refreshDocuments, showToast]);

  // Load messages whenever active conversation changes
  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    api
      .getMessages(activeConvId)
      .then((res) => setMessages(res.messages))
      .catch(() => setMessages([]));
  }, [activeConvId]);

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingContent, streamStage]);

  // Refresh open Document Inspector when documents change
  useEffect(() => {
    if (inspector?.kind === 'document') {
      const stillExists = documents.some((d) => d.id === inspector.document.id);
      if (!stillExists) {
        setInspector(null);
      } else {
        api
          .getDocument(inspector.document.id)
          .then((res) =>
            setInspector({ kind: 'document', document: res.document, versions: res.versions }),
          )
          .catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents]);

  const activeDocuments = useMemo(
    () => documents.filter((d) => d.activeVersion?.status === 'active'),
    [documents],
  );

  const starterQuestions = useMemo(() => {
    const scopedDocs =
      scopeDocIds.length > 0
        ? activeDocuments.filter((d) => scopeDocIds.includes(d.id))
        : activeDocuments;
    const qs: Array<{ question: string; docName: string; docId: string }> = [];
    for (const d of scopedDocs) {
      const list = d.activeVersion?.suggestedQuestions ?? [];
      for (const q of list.slice(0, 2)) {
        qs.push({ question: q, docName: d.displayName, docId: d.id });
      }
    }
    return qs.slice(0, 4);
  }, [activeDocuments, scopeDocIds]);

  const handleUploadFiles = async (files: FileList | File[], targetDocumentId?: string) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    try {
      for (const file of list) {
        const res = await api.uploadDocument(file, targetDocumentId);
        if (res.deduplicated) {
          showToast(
            'info',
            `"${file.name}" is identical to active v${res.version.versionNumber} — skipped redundant re-indexing.`,
          );
        } else if (res.isNewVersion) {
          showToast(
            'success',
            `Uploading v${res.version.versionNumber} of "${res.document.displayName}". Previous version stays live until cutover.`,
          );
        } else {
          showToast('success', `Uploaded "${res.document.displayName}" — indexing started.`);
        }
      }
      await refreshDocuments();
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleOpenDocInspector = async (docId: string) => {
    try {
      const res = await api.getDocument(docId);
      setInspector({ kind: 'document', document: res.document, versions: res.versions });
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load document details');
    }
  };

  const handleDeleteDocument = async (docId: string, displayName: string) => {
    const confirmed = window.confirm(
      `Permanently delete "${displayName}"?\n\nThis will immediately shred all encrypted files, delete all versions, purge vector & full-text search indexes, and scrub citation excerpts from chat history. This cannot be undone.`,
    );
    if (!confirmed) return;

    try {
      await api.deleteDocument(docId);
      setScopeDocIds((prev) => prev.filter((id) => id !== docId));
      if (inspector?.kind === 'document' && inspector.document.id === docId) {
        setInspector(null);
      }
      await refreshDocuments();
      if (activeConvId) {
        const msgRes = await api.getMessages(activeConvId);
        setMessages(msgRes.messages);
      }
      showToast('success', `"${displayName}" and all indexed data permanently purged.`);
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleReindexDocument = async (docId: string) => {
    try {
      await api.reindexDocument(docId);
      showToast('info', 'Re-indexing started with current embedding provider.');
      await refreshDocuments();
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Re-index failed');
    }
  };

  const handleNewChat = async () => {
    try {
      const res = await api.createConversation('New Chat', scopeDocIds);
      setConversations((prev) => [res.conversation, ...prev]);
      setActiveConvId(res.conversation.id);
      setMessages([]);
      setInspector(null);
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Failed to create conversation');
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      await api.deleteConversation(convId);
      const remaining = conversations.filter((c) => c.id !== convId);
      setConversations(remaining);
      if (activeConvId === convId) {
        setActiveConvId(remaining[0]?.id ?? null);
        setScopeDocIds(remaining[0]?.scopeDocumentIds ?? []);
      }
    } catch {
      showToast('error', 'Failed to delete chat thread');
    }
  };

  const handleSendMessage = async (overrideText?: string, overrideScope?: string[]) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    const effectiveScope = overrideScope ?? scopeDocIds;
    if (overrideScope) setScopeDocIds(overrideScope);

    let targetConvId = activeConvId;
    if (!targetConvId) {
      const created = await api.createConversation(text.slice(0, 64), effectiveScope);
      setConversations((prev) => [created.conversation, ...prev]);
      targetConvId = created.conversation.id;
      setActiveConvId(targetConvId);
    }

    const optimisticUserMsg: MessageDTO = {
      id: `temp-${Date.now()}`,
      conversationId: targetConvId,
      role: 'user',
      content: text,
      confidence: null,
      citations: [],
      retrievalStats: null,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setInput('');
    setSending(true);
    setStreamStage('Starting retrieval...');
    setStreamingContent('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await api.streamMessage(
        targetConvId,
        text,
        effectiveScope,
        (event) => {
          if (event.type === 'status') {
            setStreamStage(event.stage);
          } else if (event.type === 'token') {
            setStreamStage(null);
            setStreamingContent((prev) => prev + event.delta);
          } else if (event.type === 'replace') {
            setStreamingContent(event.content);
          } else if (event.type === 'done') {
            setMessages((prev) => [...prev, event.message]);
            setStreamingContent('');
            setStreamStage(null);
            refreshConversations();
          } else if (event.type === 'error') {
            showToast('error', event.error);
          }
        },
        controller.signal,
      );
    } catch (err: unknown) {
      if ((err as Error)?.name !== 'AbortError') {
        showToast('error', err instanceof Error ? err.message : 'Failed to get answer');
      }
    } finally {
      setSending(false);
      setStreamStage(null);
      setStreamingContent('');
      abortRef.current = null;
    }
  };

  const handleToggleScope = (docId: string) => {
    setScopeDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== 'DELETE') return;
    try {
      await api.deleteAccount();
      onLogout();
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Account deletion failed');
    }
  };

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-xl shadow-lg border text-xs font-medium flex items-center gap-2.5 ${
            toast.kind === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : toast.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-slate-900 border-slate-700 text-white'
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Pane Layout */}
      <div className="flex-1 flex min-h-0">
        {/* LEFT SIDEBAR: Documents + Threads */}
        <aside className="w-[300px] xl:w-[320px] bg-white border-r border-slate-200 flex flex-col shrink-0">
          {/* Brand Header */}
          <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h1 className="text-sm font-semibold text-slate-900 leading-none">ViralLens Docs</h1>
                {health && (
                  <p className="text-[10px] font-mono text-slate-500 mt-1 truncate max-w-[165px]">
                    {health.llmProvider}/{health.llmModel}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100"
              title="Account & Privacy Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          {/* Document Upload Dropzone */}
          <div className="p-3 border-b border-slate-100">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.csv,.tsv,.md,.txt"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  handleUploadFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files?.length) {
                  handleUploadFiles(e.dataTransfer.files);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-3.5 text-center transition ${
                dragOver
                  ? 'border-indigo-500 bg-indigo-50'
                  : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-center gap-2 text-xs font-medium text-slate-700">
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                ) : (
                  <Upload className="w-4 h-4 text-indigo-600" />
                )}
                <span>{uploading ? 'Uploading...' : 'Upload Documents'}</span>
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                PDF (with tables), DOCX, CSV, MD, TXT · Re-upload same filename for v2
              </p>
            </div>
          </div>

          {/* Document Library List */}
          <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-4 min-h-0">
            <div>
              <div className="flex items-center justify-between px-1 mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Your Documents ({documents.length})
                </span>
                {scopeDocIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setScopeDocIds([])}
                    className="text-[10px] text-indigo-600 hover:underline font-medium"
                  >
                    Clear filter ({scopeDocIds.length})
                  </button>
                )}
              </div>

              {documents.length === 0 ? (
                <p className="text-xs text-slate-400 px-2 py-3 text-center">
                  No documents yet. Drop a PDF or contract above to begin.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {documents.map((doc) => {
                    const latest = doc.latestVersion;
                    const active = doc.activeVersion;
                    const isProcessing =
                      latest && (latest.status === 'queued' || latest.status === 'processing');
                    const isScoped = scopeDocIds.includes(doc.id);
                    const hasSecurityFlags = (active?.securityFlags.length ?? 0) > 0;

                    return (
                      <div
                        key={doc.id}
                        className={`group rounded-xl border p-2.5 transition ${
                          isScoped
                            ? 'border-indigo-300 bg-indigo-50/40'
                            : 'border-slate-200/80 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={isScoped}
                            disabled={!active}
                            onChange={() => handleToggleScope(doc.id)}
                            title="Filter chat to this document"
                            className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />
                          <div
                            className="flex-1 min-w-0 cursor-pointer"
                            onClick={() => handleOpenDocInspector(doc.id)}
                          >
                            <div className="flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="text-xs font-medium text-slate-800 truncate">
                                {doc.displayName}
                              </span>
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                              {active && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono font-semibold inline-flex items-center gap-0.5">
                                  <GitBranch className="w-2.5 h-2.5" />v{active.versionNumber}
                                </span>
                              )}
                              {active && (
                                <span className="text-slate-500">
                                  {active.pageCount}p
                                  {active.tableCount > 0 ? ` · ${active.tableCount} tbl` : ''}
                                </span>
                              )}
                              {hasSecurityFlags && (
                                <span
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-medium"
                                  title="Untrusted content notice detected — click to inspect"
                                >
                                  <ShieldAlert className="w-2.5 h-2.5" />
                                  Notice
                                </span>
                              )}
                              {doc.needsReindex && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleReindexDocument(doc.id);
                                  }}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100"
                                >
                                  <RefreshCw className="w-2.5 h-2.5" />
                                  Re-index
                                </button>
                              )}
                            </div>

                            {/* Live Ingestion Progress Bar */}
                            {isProcessing && latest && (
                              <div className="mt-2">
                                <div className="flex items-center justify-between text-[10px] text-indigo-700 mb-1">
                                  <span className="truncate">{latest.progressStage}</span>
                                  <span className="font-mono">{latest.progressPct}%</span>
                                </div>
                                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-indigo-600 transition-all duration-300"
                                    style={{ width: `${Math.max(8, latest.progressPct)}%` }}
                                  />
                                </div>
                              </div>
                            )}

                            {latest?.status === 'failed' && (
                              <p className="mt-1 text-[10px] text-rose-600 truncate">
                                v{latest.versionNumber} failed: {latest.errorMessage}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition">
                            <button
                              type="button"
                              onClick={() => handleOpenDocInspector(doc.id)}
                              className="p-1 rounded hover:bg-slate-100 text-slate-500 hover:text-indigo-600"
                              title="Inspect document, security scan & versions"
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDocument(doc.id, doc.displayName)}
                              className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                              title="Permanently hard-delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Chat Threads */}
            <div className="pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between px-1 mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Chats ({conversations.length})
                </span>
                <button
                  type="button"
                  onClick={handleNewChat}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New
                </button>
              </div>
              <div className="space-y-1">
                {conversations.map((conv) => (
                  <div
                    key={conv.id}
                    onClick={() => {
                      setActiveConvId(conv.id);
                      setScopeDocIds(conv.scopeDocumentIds);
                    }}
                    className={`group flex items-center justify-between px-2.5 py-2 rounded-lg text-xs cursor-pointer transition ${
                      activeConvId === conv.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      <span className="truncate">{conv.title}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteConversation(conv.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-white/15"
                      title="Delete chat"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* User Footer */}
          <div className="px-3.5 py-2.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800 truncate">{user.name}</p>
              <p className="text-[10px] text-slate-500 truncate">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await api.logout();
                onLogout();
              }}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </aside>

        {/* CENTER PANE: Grounded Chat Canvas */}
        <main className="flex-1 flex flex-col min-w-0 bg-slate-50">
          {/* Top Scope & Privacy Bar */}
          <header className="px-5 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-700">
                <Filter className="w-3.5 h-3.5 text-indigo-600" />
                {scopeDocIds.length > 0
                  ? `Scoped to ${scopeDocIds.length} document${scopeDocIds.length === 1 ? '' : 's'}`
                  : `Searching all ${activeDocuments.length} active document${activeDocuments.length === 1 ? '' : 's'}`}
              </span>
              {scopeDocIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setScopeDocIds([])}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="hidden sm:flex items-center gap-2 text-[11px] text-slate-500">
              <Lock className="w-3.5 h-3.5 text-emerald-600" />
              <span>Private tenant index · Active versions only</span>
            </div>
          </header>

          {/* Messages Scroll Container */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.length === 0 && !sending && (
                <div className="py-10 text-center">
                  <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 mb-4">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Ask anything across your active documents
                  </h2>
                  <p className="mt-1.5 text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    Every factual answer is grounded in retrieved passages with clickable inline
                    citations. If evidence is missing, ViralLens abstains instead of guessing.
                  </p>

                  {starterQuestions.length > 0 && (
                    <div className="mt-7 grid sm:grid-cols-2 gap-2.5 text-left">
                      {starterQuestions.map((item, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleSendMessage(item.question)}
                          className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 hover:shadow-sm transition group"
                        >
                          <span className="text-[10px] font-mono text-indigo-600 block mb-1 truncate">
                            {item.docName}
                          </span>
                          <span className="text-xs text-slate-800 group-hover:text-indigo-900 leading-snug">
                            {item.question}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  activeCitationId={inspector?.kind === 'citation' ? inspector.citation.id : null}
                  onSelectCitation={(cit) => setInspector({ kind: 'citation', citation: cit })}
                  traceExpanded={Boolean(expandedTraceIds[msg.id])}
                  onToggleTrace={() =>
                    setExpandedTraceIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                  }
                />
              ))}

              {/* Active Streaming Turn */}
              {sending && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
                  <div className="flex items-center gap-2 text-xs text-indigo-600 font-medium mb-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{streamStage ?? 'Streaming grounded answer...'}</span>
                  </div>
                  {streamingContent && (
                    <MarkdownWithCitations content={streamingContent} citations={[]} />
                  )}
                </div>
              )}

              <div ref={chatEndRef} />
            </div>
          </div>

          {/* Chat Composer */}
          <div className="p-4 bg-white border-t border-slate-200 shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="max-w-3xl mx-auto flex items-end gap-2.5"
            >
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
                placeholder={
                  activeDocuments.length > 0
                    ? 'Ask a question about pricing tables, contract clauses, policies...'
                    : 'Upload a document on the left to start chatting...'
                }
                className="flex-1 resize-none rounded-xl border border-slate-300 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 max-h-36"
              />
              {sending ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-1.5 transition shadow-sm"
                >
                  <Send className="w-3.5 h-3.5" />
                  Ask
                </button>
              )}
            </form>
          </div>
        </main>

        {/* RIGHT COLLAPSIBLE INSPECTOR */}
        <InspectorPane
          mode={inspector}
          onClose={() => setInspector(null)}
          onUploadNewVersion={(docId, file) => handleUploadFiles([file], docId)}
          onDeleteDocument={handleDeleteDocument}
          onAskQuestion={(q, docId) => handleSendMessage(q, [docId])}
        />
      </div>

      {/* Account & Privacy Modal */}
      {showAccountModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900">Account & Privacy</h3>
              <button
                type="button"
                onClick={() => {
                  setShowAccountModal(false);
                  setDeleteConfirmText('');
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Signed in as</span>
                  <span className="font-medium text-slate-900">{user.email}</span>
                </div>
                {health && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Chat Model</span>
                      <span className="font-mono text-slate-800">
                        {health.llmProvider}/{health.llmModel}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Embedding Model</span>
                      <span className="font-mono text-slate-800">
                        {health.embeddingProvider}/{health.embeddingModel} ({health.embeddingDim}d)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">File Encryption</span>
                      <span className="text-emerald-700 font-medium">AES-256-GCM Envelope DEK</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">SQLite Secure Delete</span>
                      <span className="text-emerald-700 font-medium">
                        {health.secureDeleteEnabled ? 'ON (Zero-Overwrite)' : 'OFF'}
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5">
                <p className="font-semibold text-rose-900 flex items-center gap-1.5">
                  <Trash2 className="w-4 h-4" />
                  Danger Zone — Delete Account & All Data
                </p>
                <p className="text-rose-800 leading-relaxed">
                  Permanently shreds all encrypted documents, destroys DEK keys, zeroes SQLite
                  vectors/FTS indexes, and removes all chat threads. Type{' '}
                  <code className="font-mono font-bold">DELETE</code> below to confirm.
                </p>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="Type DELETE to confirm"
                  className="w-full px-3 py-2 rounded-lg border border-rose-300 bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
                <button
                  type="button"
                  disabled={deleteConfirmText !== 'DELETE'}
                  onClick={handleDeleteAccount}
                  className="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-medium transition"
                >
                  Permanently Delete Everything
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MessageBubble({
  message,
  activeCitationId,
  onSelectCitation,
  traceExpanded,
  onToggleTrace,
}: {
  message: MessageDTO;
  activeCitationId: string | null;
  onSelectCitation: (citation: CitationDTO) => void;
  traceExpanded: boolean;
  onToggleTrace: () => void;
}) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] px-4 py-3 rounded-2xl rounded-tr-sm bg-slate-900 text-white text-sm leading-relaxed shadow-sm">
          {message.content}
        </div>
      </div>
    );
  }

  const hasSuperseded = message.citations.some((c) => c.isSuperseded);
  const hasDeleted = message.citations.some((c) => c.sourceDeleted);
  const faithfulnessWarnings = message.retrievalStats?.faithfulnessWarnings ?? [];

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
      {/* Header Row: Grounding Confidence + Stale Alerts */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ConfidenceBadge confidence={message.confidence} />
        <div className="flex items-center gap-1.5">
          {hasSuperseded && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-medium text-amber-800">
              <AlertTriangle className="w-3 h-3" />
              Cites superseded version
            </span>
          )}
          {hasDeleted && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-medium text-slate-600">
              <Trash2 className="w-3 h-3" />
              Source deleted
            </span>
          )}
        </div>
      </div>

      {/* Main Grounded Response */}
      <MarkdownWithCitations
        content={message.content}
        citations={message.citations}
        activeCitationId={activeCitationId}
        onSelectCitation={onSelectCitation}
      />

      {/* Deterministic Numeric/Entity Faithfulness Audit Warnings */}
      {faithfulnessWarnings.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 space-y-1">
          <p className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            Faithfulness Audit — Verify Specific Figures
          </p>
          {faithfulnessWarnings.map((w, idx) => (
            <p key={idx} className="text-[11px] text-amber-800">
              • {w.reason}
            </p>
          ))}
        </div>
      )}

      {/* Citation Chips Bar */}
      {message.citations.length > 0 && (
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap gap-1.5">
          {message.citations.map((cit) => (
            <button
              key={cit.id}
              type="button"
              onClick={() => onSelectCitation(cit)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border transition ${
                activeCitationId === cit.id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : cit.sourceDeleted
                    ? 'bg-slate-50 text-slate-400 border-slate-200 line-through'
                    : cit.isSuperseded
                      ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50'
              }`}
            >
              <span className="font-mono font-semibold">[{cit.citationIndex}]</span>
              {cit.isTable && <Table2 className="w-3 h-3 opacity-70" />}
              <span className="max-w-[160px] truncate">{cit.documentName}</span>
              <span className="font-mono opacity-70">
                v{cit.versionNumber} · p.{cit.pageStart}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Collapsible Retrieval Trace */}
      {message.retrievalStats && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onToggleTrace}
            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-600 font-mono"
          >
            {traceExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            Retrieval Trace ({message.retrievalStats.selectedChunks} chunks · top cos{' '}
            {message.retrievalStats.topCosineScore.toFixed(2)})
          </button>
          {traceExpanded && (
            <div className="mt-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-600 grid sm:grid-cols-2 gap-1.5">
              <span>Dense candidates: {message.retrievalStats.candidatesDense}</span>
              <span>FTS5 BM25 hits: {message.retrievalStats.candidatesLexical}</span>
              <span>Parent siblings added: {message.retrievalStats.expandedSiblings}</span>
              <span>Provider: {message.retrievalStats.providerUsed}</span>
              {message.retrievalStats.rewrittenQuery && (
                <span className="sm:col-span-2 text-indigo-700">
                  Rewritten query: &ldquo;{message.retrievalStats.rewrittenQuery}&rdquo;
                </span>
              )}
              {message.retrievalStats.injectionChunksDetected > 0 && (
                <span className="sm:col-span-2 text-amber-700">
                  Untrusted directives isolated: {message.retrievalStats.injectionChunksDetected}{' '}
                  chunk(s) spotlighted
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ConfidenceBadge({ confidence }: { confidence: GroundingConfidence | null }) {
  if (!confidence) return null;
  if (confidence === 'high') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-medium text-emerald-800">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
        Verified Grounding
      </span>
    );
  }
  if (confidence === 'medium') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[11px] font-medium text-sky-800">
        <Info className="w-3.5 h-3.5 text-sky-600" />
        Grounded · Review Sources
      </span>
    );
  }
  if (confidence === 'abstained') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-medium text-slate-700">
        <ShieldCheck className="w-3.5 h-3.5 text-slate-600" />
        Insufficient Evidence — Abstained
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-800">
      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
      Low Grounding — Check Sources
    </span>
  );
}
