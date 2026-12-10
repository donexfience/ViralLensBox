'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useDropzone } from 'react-dropzone';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileText,
  Filter,
  Info,
  Lock,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Plus,
  RefreshCw,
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
  DynamicSuggestionDTO,
  GroundingConfidence,
  MessageDTO,
  SystemHealthDTO,
  UserDTO,
} from '@virallens/shared';
import { API_BASE, api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { MarkdownWithCitations } from '@/components/chat/MarkdownWithCitations';
import { InspectorPane, type InspectorMode } from '@/components/inspector/InspectorPane';
import {
  AmbientAurora,
  LivePulseOrb,
  StreamingShimmerEdge,
  ThinkingAura,
  UploadRing,
} from '@/components/motion/LivingMotion';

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
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [uploading, setUploading] = useState(false);

  const [dynamicSuggestions, setDynamicSuggestions] = useState<DynamicSuggestionDTO[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [followUps, setFollowUps] = useState<string[]>([]);

  const [inspector, setInspector] = useState<InspectorMode>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const quickAttachRef = useRef<HTMLInputElement>(null);
  const versionInputRef = useRef<HTMLInputElement>(null);
  const versionTargetDocRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refreshDocuments = useCallback(async () => {
    try {
      const res = await api.listDocuments();
      setDocuments(res.documents);
    } catch {
      // ignore transient network errors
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

  // Live ingestion progress stream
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
        if (data.status === 'active') {
          refreshDocuments();
          toast.success('Document is ready to chat with!');
        } else if (data.status === 'failed') {
          refreshDocuments();
          toast.error(data.errorMessage || 'Could not process this file.');
        } else {
          setDocuments((prev) =>
            prev.map((d) => {
              if (d.id !== data.documentId || !d.latestVersion) return d;
              return {
                ...d,
                latestVersion: {
                  ...d.latestVersion,
                  status: data.status as NonNullable<DocumentDTO['latestVersion']>['status'],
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
  }, [refreshDocuments]);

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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingContent, sending]);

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

  const activeDocSignature = useMemo(
    () =>
      activeDocuments
        .map((d) => `${d.id}:${d.activeVersion?.id ?? ''}`)
        .sort()
        .join('|'),
    [activeDocuments],
  );

  const scopeSignature = useMemo(() => [...scopeDocIds].sort().join('|'), [scopeDocIds]);

  const fetchDynamicSuggestions = useCallback(
    async (avoid: string[] = []) => {
      if (activeDocuments.length === 0) {
        setDynamicSuggestions([]);
        return;
      }
      setLoadingSuggestions(true);
      try {
        const res = await api.getDynamicSuggestions(scopeDocIds, avoid);
        setDynamicSuggestions(res.suggestions);
      } catch {
        // ignore transient error
      } finally {
        setLoadingSuggestions(false);
      }
    },
    [activeDocuments.length, scopeDocIds],
  );

  // Dynamically regenerate suggestions whenever active files or file focus changes
  useEffect(() => {
    if (activeDocuments.length === 0) {
      setDynamicSuggestions([]);
      return;
    }
    let cancelled = false;
    setLoadingSuggestions(true);
    api
      .getDynamicSuggestions(scopeDocIds, [])
      .then((res) => {
        if (!cancelled) setDynamicSuggestions(res.suggestions);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingSuggestions(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocSignature, scopeSignature]);

  const handleUploadFiles = useCallback(
    async (files: FileList | File[], targetDocumentId?: string) => {
      const list = Array.from(files);
      if (list.length === 0) return;
      setUploading(true);
      try {
        for (const file of list) {
          const res = await api.uploadDocument(file, targetDocumentId);
          if (res.deduplicated) {
            toast.info(`"${file.name}" hasn’t changed since v${res.version.versionNumber}.`);
          } else if (res.isNewVersion) {
            toast.success(
              `Updating "${res.document.displayName}" to v${res.version.versionNumber}.`,
            );
          } else {
            toast.success(`Added "${res.document.displayName}" — reading it now.`);
          }
        }
        await refreshDocuments();
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setUploading(false);
      }
    },
    [refreshDocuments],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: (accepted) => handleUploadFiles(accepted),
    accept: {
      'application/pdf': ['.pdf'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'text/csv': ['.csv', '.tsv'],
      'text/markdown': ['.md', '.markdown'],
      'text/plain': ['.txt'],
    },
    multiple: true,
  });

  const handleOpenDocInspector = async (docId: string) => {
    try {
      const res = await api.getDocument(docId);
      setInspector({ kind: 'document', document: res.document, versions: res.versions });
    } catch {
      toast.error('Could not load document details.');
    }
  };

  const handleDeleteDocument = async (docId: string, displayName: string) => {
    const confirmed = window.confirm(
      `Permanently delete "${displayName}"?\n\nThis removes the file, all older versions, and its saved excerpts. This cannot be undone.`,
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
      toast.success(`"${displayName}" was permanently deleted.`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Could not delete file');
    }
  };

  const handleReindexDocument = async (docId: string) => {
    try {
      await api.reindexDocument(docId);
      toast.info('Refreshing file so it’s ready to search.');
      await refreshDocuments();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Could not refresh file');
    }
  };

  const handleNewChat = async () => {
    try {
      const res = await api.createConversation('New Chat', scopeDocIds);
      setConversations((prev) => [res.conversation, ...prev]);
      setActiveConvId(res.conversation.id);
      setMessages([]);
      setFollowUps([]);
      setInspector(null);
    } catch {
      toast.error('Could not start a new chat.');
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
      toast.success('Chat removed.');
    } catch {
      toast.error('Could not delete chat.');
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
    setFollowUps([]);
    setInput('');
    setSending(true);
    setStreamingContent('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await api.streamMessage(
        targetConvId,
        text,
        effectiveScope,
        (event) => {
          if (event.type === 'token') {
            setStreamingContent((prev) => prev + event.delta);
          } else if (event.type === 'replace') {
            setStreamingContent(event.content);
          } else if (event.type === 'done') {
            setMessages((prev) => [...prev, event.message]);
            setStreamingContent('');
            refreshConversations();
            if (event.message.confidence !== 'abstained' && targetConvId) {
              api
                .getFollowUps(targetConvId)
                .then((res) => setFollowUps(res.followUps))
                .catch(() => {});
            }
          } else if (event.type === 'error') {
            toast.error(event.error);
          }
        },
        controller.signal,
      );
    } catch (err: unknown) {
      if ((err as Error)?.name !== 'AbortError') {
        toast.error(err instanceof Error ? err.message : 'Something went wrong getting an answer.');
      }
    } finally {
      setSending(false);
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
      toast.success('Your account and all files have been permanently deleted.');
      onLogout();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Could not delete account');
    }
  };

  return (
    <div className="h-screen flex bg-[#F7F8FC] overflow-hidden">
      {/* Hidden input for uploading a newer version from the dropdown menu */}
      <input
        ref={versionInputRef}
        type="file"
        accept=".pdf,.docx,.csv,.tsv,.md,.txt"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && versionTargetDocRef.current) {
            handleUploadFiles([file], versionTargetDocRef.current);
            e.target.value = '';
            versionTargetDocRef.current = null;
          }
        }}
      />

      {/* LEFT SIDEBAR: Files & Chats */}
      <aside className="w-[300px] xl:w-[324px] bg-white/90 backdrop-blur-xl border-r border-slate-200/80 flex flex-col shrink-0 z-10">
        {/* Brand Header */}
        <div className="px-4 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <motion.div
              whileHover={{ rotate: 12, scale: 1.06 }}
              className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-white flex items-center justify-center shadow-md shadow-indigo-500/20"
            >
              <Sparkles className="w-4 h-4" />
            </motion.div>
            <div>
              <h1 className="font-display text-sm font-bold text-slate-950 leading-none">
                ViralLens
              </h1>
              <p className="text-[11px] text-slate-400 mt-1">Private document assistant</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAccountModal(true)}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition"
            title="Account & privacy"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>

        {/* Modern Animated Dropzone */}
        <div className="p-3.5 border-b border-slate-100">
          <div
            {...getRootProps()}
            className={cn(
              'relative cursor-pointer rounded-2xl border-2 border-dashed p-4 text-center transition-all overflow-hidden',
              isDragActive
                ? 'border-indigo-500 bg-indigo-50/80 scale-[1.01] shadow-inner'
                : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50/80',
            )}
          >
            <input {...getInputProps()} />
            {isDragActive && (
              <motion.div
                layoutId="dropzone-glow"
                className="absolute inset-0 bg-gradient-to-r from-indigo-500/10 via-violet-500/10 to-cyan-500/10 pointer-events-none"
                animate={{ opacity: [0.4, 0.9, 0.4] }}
                transition={{ duration: 1.4, repeat: Infinity }}
              />
            )}
            <div className="relative z-10 flex flex-col items-center">
              <motion.div
                animate={uploading || isDragActive ? { y: [0, -3, 0] } : {}}
                transition={{ duration: 1.2, repeat: Infinity }}
                className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-2"
              >
                <Upload className="w-4 h-4" />
              </motion.div>
              <span className="text-xs font-semibold text-slate-800">
                {isDragActive ? 'Drop files here' : 'Add documents'}
              </span>
              <span className="text-[11px] text-slate-400 mt-0.5">
                PDF, Word, CSV, Markdown, or Text
              </span>
            </div>
          </div>
        </div>

        {/* Library + Conversations */}
        <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-5 min-h-0">
          {/* Files Section */}
          <div>
            <div className="flex items-center justify-between px-1 mb-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                My Files ({documents.length})
              </span>
              {scopeDocIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setScopeDocIds([])}
                  className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                >
                  Show all
                </button>
              )}
            </div>

            {documents.length === 0 ? (
              <div className="px-3 py-5 rounded-2xl bg-slate-50/80 border border-slate-100 text-center">
                <p className="text-xs text-slate-500 leading-relaxed">
                  Drop a contract, report, or manual above to get started.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <AnimatePresence initial={false}>
                  {documents.map((doc) => {
                    const latest = doc.latestVersion;
                    const active = doc.activeVersion;
                    const isProcessing =
                      latest && (latest.status === 'queued' || latest.status === 'processing');
                    const isScoped = scopeDocIds.includes(doc.id);
                    const hasNotices = (active?.securityFlags.length ?? 0) > 0;

                    return (
                      <motion.div
                        key={doc.id}
                        layout
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.94 }}
                        transition={{ duration: 0.2 }}
                        className={cn(
                          'group relative rounded-2xl border p-3 transition-all',
                          isScoped
                            ? 'border-indigo-300 bg-indigo-50/40 shadow-sm'
                            : 'border-slate-200/75 bg-white hover:border-slate-300 hover:shadow-[0_2px_10px_rgba(15,23,42,0.04)]',
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={isScoped}
                            disabled={!active}
                            onChange={() => handleToggleScope(doc.id)}
                            title="Focus chat on this file"
                            className="mt-1 rounded-md border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />

                          <div
                            className="flex-1 min-w-0 cursor-pointer"
                            onClick={() => handleOpenDocInspector(doc.id)}
                          >
                            <div className="flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                              <span className="text-xs font-semibold text-slate-800 truncate">
                                {doc.displayName}
                              </span>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                              {active && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                                  v{active.versionNumber}
                                </span>
                              )}
                              {active && (
                                <span className="text-slate-400">
                                  {active.pageCount} {active.pageCount === 1 ? 'page' : 'pages'}
                                  {active.tableCount > 0 ? ` · ${active.tableCount} tables` : ''}
                                </span>
                              )}
                              {hasNotices && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[10px] font-medium">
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
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[10px] font-medium"
                                >
                                  <RefreshCw className="w-2.5 h-2.5" />
                                  Refresh
                                </button>
                              )}
                            </div>

                            {latest?.status === 'failed' && (
                              <p className="mt-1.5 text-[11px] text-rose-600 truncate">
                                Couldn’t read file
                              </p>
                            )}
                          </div>

                          {/* Circular animated upload ring OR clean Radix 3-dot menu */}
                          {isProcessing && latest ? (
                            <UploadRing progress={latest.progressPct} />
                          ) : (
                            <DropdownMenu.Root>
                              <DropdownMenu.Trigger asChild>
                                <button
                                  type="button"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 opacity-70 group-hover:opacity-100 transition"
                                  aria-label="File options"
                                >
                                  <MoreHorizontal className="w-4 h-4" />
                                </button>
                              </DropdownMenu.Trigger>
                              <DropdownMenu.Portal>
                                <DropdownMenu.Content
                                  align="end"
                                  sideOffset={4}
                                  className="z-50 min-w-[180px] rounded-2xl bg-white p-1.5 shadow-xl border border-slate-200/90 text-xs"
                                >
                                  <DropdownMenu.Item
                                    onSelect={() => handleOpenDocInspector(doc.id)}
                                    className="flex items-center gap-2 px-3 py-2 rounded-xl text-slate-700 hover:bg-slate-100 cursor-pointer outline-none"
                                  >
                                    <Info className="w-3.5 h-3.5 text-slate-400" />
                                    View details & history
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Item
                                    onSelect={() => {
                                      versionTargetDocRef.current = doc.id;
                                      versionInputRef.current?.click();
                                    }}
                                    className="flex items-center gap-2 px-3 py-2 rounded-xl text-slate-700 hover:bg-slate-100 cursor-pointer outline-none"
                                  >
                                    <Upload className="w-3.5 h-3.5 text-indigo-500" />
                                    Upload newer version
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Item asChild>
                                    <a
                                      href={api.documentDownloadUrl(doc.id)}
                                      className="flex items-center gap-2 px-3 py-2 rounded-xl text-slate-700 hover:bg-slate-100 cursor-pointer outline-none"
                                    >
                                      <Download className="w-3.5 h-3.5 text-slate-400" />
                                      Download original
                                    </a>
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />
                                  <DropdownMenu.Item
                                    onSelect={() => handleDeleteDocument(doc.id, doc.displayName)}
                                    className="flex items-center gap-2 px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 cursor-pointer outline-none font-medium"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Delete permanently
                                  </DropdownMenu.Item>
                                </DropdownMenu.Content>
                              </DropdownMenu.Portal>
                            </DropdownMenu.Root>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </div>

          {/* Chats Section */}
          <div className="pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between px-1 mb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Recent Chats
              </span>
              <button
                type="button"
                onClick={handleNewChat}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                New chat
              </button>
            </div>
            <div className="space-y-1">
              {conversations.map((conv) => (
                <div
                  key={conv.id}
                  onClick={() => {
                    setActiveConvId(conv.id);
                    setScopeDocIds(conv.scopeDocumentIds);
                    setFollowUps([]);
                  }}
                  className={cn(
                    'group flex items-center justify-between px-3 py-2 rounded-xl text-xs cursor-pointer transition-all',
                    activeConvId === conv.id
                      ? 'bg-slate-900 text-white shadow-sm font-medium'
                      : 'text-slate-600 hover:bg-slate-100/90 hover:text-slate-900',
                  )}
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
                    className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-white/15 transition"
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
        <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {user.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{user.name}</p>
              <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              await api.logout();
              onLogout();
            }}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-slate-200/60 transition"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* CENTER CHAT CANVAS */}
      <main className="flex-1 flex flex-col min-w-0 relative overflow-hidden">
        {/* Top Clean Floating Header */}
        <header className="px-6 py-3.5 bg-white/80 backdrop-blur-md border-b border-slate-200/70 flex items-center justify-between gap-3 shrink-0 z-10">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-slate-100/90 text-slate-700">
              <Filter className="w-3.5 h-3.5 text-indigo-600" />
              {scopeDocIds.length > 0
                ? `Focusing on ${scopeDocIds.length} ${scopeDocIds.length === 1 ? 'file' : 'files'}`
                : activeDocuments.length > 0
                  ? `Searching all ${activeDocuments.length} ${activeDocuments.length === 1 ? 'file' : 'files'}`
                  : 'Upload a file to begin'}
            </span>
            {scopeDocIds.length > 0 && (
              <button
                type="button"
                onClick={() => setScopeDocIds([])}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-800 px-2 py-1 rounded-lg hover:bg-indigo-50 transition"
              >
                Clear
              </button>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            <span>Private & encrypted</span>
          </div>
        </header>

        {/* Scrollable Conversation Area */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 relative">
          {messages.length === 0 && !sending && <AmbientAurora variant="light" />}

          <div className="max-w-3xl mx-auto space-y-6 relative z-10">
            {/* Welcoming Empty State */}
            {messages.length === 0 && !sending && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45 }}
                className="py-12 text-center"
              >
                <motion.div
                  animate={{ y: [0, -5, 0] }}
                  transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
                  className="inline-flex items-center justify-center w-14 h-14 rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-white shadow-xl shadow-indigo-500/20 mb-5"
                >
                  <Sparkles className="w-6 h-6" />
                </motion.div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
                  What would you like to know?
                </h2>
                <p className="mt-2 text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                  Ask any question about your uploaded files. Every answer links straight to the
                  exact page and table it came from.
                </p>

                {activeDocuments.length > 0 ? (
                  <div className="mt-8 space-y-3">
                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        disabled={loadingSuggestions}
                        onClick={() =>
                          fetchDynamicSuggestions(dynamicSuggestions.map((s) => s.question))
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-indigo-600 hover:bg-indigo-50/70 disabled:opacity-50 transition"
                        title="Generate fresh question ideas"
                      >
                        <RefreshCw
                          className={cn('w-3.5 h-3.5', loadingSuggestions && 'animate-spin text-indigo-600')}
                        />
                        <span>New ideas</span>
                      </button>
                    </div>

                    {loadingSuggestions && dynamicSuggestions.length === 0 ? (
                      <div className="grid sm:grid-cols-2 gap-3 text-left">
                        {[0, 1, 2, 3].map((idx) => (
                          <div
                            key={idx}
                            className="p-4 rounded-2xl bg-white/80 border border-slate-200/80 space-y-2.5"
                          >
                            <div className="h-2.5 w-28 rounded-full bg-gradient-to-r from-slate-200/70 via-indigo-200/80 to-slate-200/70 bg-[length:220%_100%] animate-shimmer" />
                            <div className="h-3.5 w-full rounded-full bg-gradient-to-r from-slate-200/70 via-indigo-200/70 to-slate-200/70 bg-[length:220%_100%] animate-shimmer" />
                            <div className="h-3.5 w-3/4 rounded-full bg-gradient-to-r from-slate-200/70 via-indigo-200/70 to-slate-200/70 bg-[length:220%_100%] animate-shimmer" />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        className={cn(
                          'grid sm:grid-cols-2 gap-3 text-left transition-opacity duration-300',
                          loadingSuggestions && 'opacity-50 pointer-events-none',
                        )}
                      >
                        {dynamicSuggestions.map((item, idx) => (
                          <motion.button
                            key={`${item.question}-${idx}`}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.06 * idx, duration: 0.3 }}
                            whileHover={{ y: -2 }}
                            type="button"
                            onClick={() => handleSendMessage(item.question)}
                            className="group p-4 rounded-2xl bg-white/90 backdrop-blur border border-slate-200/90 hover:border-indigo-300 hover:shadow-md transition-all flex flex-col justify-between gap-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-indigo-600 truncate">
                                {item.documentName || 'Across your files'}
                              </span>
                              <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-indigo-600 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 shrink-0" />
                            </div>
                            <span className="text-sm text-slate-800 font-medium leading-snug">
                              {item.question}
                            </span>
                          </motion.button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-8 inline-flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-white border border-slate-200/80 text-xs text-slate-500 shadow-sm">
                    <Upload className="w-4 h-4 text-indigo-500" />
                    <span>Drop a PDF, Word file, or spreadsheet on the left to start asking.</span>
                  </div>
                )}
              </motion.div>
            )}

            {/* Chat Messages */}
            <AnimatePresence initial={false}>
              {messages.map((msg) => (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, ease: 'easeOut' }}
                >
                  <MessageBubble
                    message={msg}
                    activeCitationId={inspector?.kind === 'citation' ? inspector.citation.id : null}
                    onSelectCitation={(cit) => setInspector({ kind: 'citation', citation: cit })}
                  />
                </motion.div>
              ))}
            </AnimatePresence>

            {/* PURE LIVING GRAPHICAL MOTION WHILE AI IS RESPONDING (ZERO STATIC TEXT) */}
            <AnimatePresence>
              {sending && (
                <motion.div
                  key="live-response-card"
                  initial={{ opacity: 0, y: 14, scale: 0.99 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.25 }}
                  className="relative bg-white border border-indigo-200/70 rounded-3xl p-6 shadow-[0_8px_30px_rgba(99,102,241,0.08)] overflow-hidden"
                >
                  <StreamingShimmerEdge />
                  {!streamingContent ? (
                    <ThinkingAura />
                  ) : (
                    <div className="space-y-1">
                      <MarkdownWithCitations content={streamingContent} citations={[]} />
                      <div className="pt-1">
                        <LivePulseOrb />
                      </div>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Dynamic Contextual Follow-Up Suggestions */}
            <AnimatePresence>
              {!sending && messages.length > 0 && followUps.length > 0 && (
                <motion.div
                  key="followups"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3 }}
                  className="flex flex-wrap items-center gap-2 pt-1"
                >
                  {followUps.map((q, idx) => (
                    <motion.button
                      key={idx}
                      whileHover={{ y: -1, scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      type="button"
                      onClick={() => handleSendMessage(q)}
                      className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-white border border-slate-200/90 hover:border-indigo-300 hover:bg-indigo-50/50 text-xs font-medium text-slate-700 hover:text-indigo-900 shadow-sm transition-all"
                    >
                      <Sparkles className="w-3 h-3 text-indigo-500 shrink-0" />
                      <span>{q}</span>
                      <ArrowUpRight className="w-3 h-3 text-slate-400 group-hover:text-indigo-600 shrink-0" />
                    </motion.button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            <div ref={chatEndRef} />
          </div>
        </div>

        {/* Modern Floating Glass Composer */}
        <div className="px-4 sm:px-8 pb-5 pt-2 shrink-0 z-10">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage();
            }}
            className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200/90 shadow-[0_8px_30px_rgba(15,23,42,0.06)] focus-within:border-indigo-400 focus-within:ring-4 focus-within:ring-indigo-500/10 transition-all p-2 flex items-end gap-2"
          >
            <input
              ref={quickAttachRef}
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
            <button
              type="button"
              onClick={() => quickAttachRef.current?.click()}
              className="p-2.5 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition shrink-0"
              title="Attach files"
            >
              <Paperclip className="w-4 h-4" />
            </button>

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
                  ? 'Ask a question about your documents...'
                  : 'Upload a document first, then ask anything...'
              }
              className="flex-1 resize-none bg-transparent py-2.5 px-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none max-h-36"
            />

            {sending ? (
              <motion.button
                whileTap={{ scale: 0.94 }}
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="p-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white transition shrink-0"
                title="Stop generating"
              >
                <Square className="w-4 h-4 fill-current" />
              </motion.button>
            ) : (
              <motion.button
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.94 }}
                type="submit"
                disabled={!input.trim()}
                className="p-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-35 text-white transition shadow-sm shrink-0"
                title="Send message"
              >
                <ArrowUp className="w-4 h-4" />
              </motion.button>
            )}
          </form>
        </div>
      </main>

      {/* RIGHT SLIDE-OVER INSPECTOR */}
      <InspectorPane
        mode={inspector}
        onClose={() => setInspector(null)}
        onUploadNewVersion={(docId, file) => handleUploadFiles([file], docId)}
        onDeleteDocument={handleDeleteDocument}
        onAskQuestion={(q, docId) => handleSendMessage(q, [docId])}
      />

      {/* RADIX ACCOUNT & PRIVACY DIALOG */}
      <Dialog.Root
        open={showAccountModal}
        onOpenChange={(open) => {
          setShowAccountModal(open);
          if (!open) setDeleteConfirmText('');
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-slate-200 focus:outline-none">
            <div className="flex items-center justify-between mb-5">
              <Dialog.Title className="font-display text-lg font-bold text-slate-950">
                Account & Privacy
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-800 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </Dialog.Close>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Signed in as</span>
                  <span className="font-semibold text-slate-900">{user.email}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">File privacy</span>
                  <span className="text-emerald-700 font-semibold flex items-center gap-1">
                    <Lock className="w-3 h-3" /> Private & encrypted
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Permanent deletion</span>
                  <span className="text-emerald-700 font-semibold">Enabled</span>
                </div>
                {health && (
                  <div className="flex justify-between pt-1 border-t border-slate-200/70">
                    <span className="text-slate-500">AI assistant engine</span>
                    <span className="font-medium text-slate-700 capitalize">
                      {health.llmProvider} · {health.llmModel}
                    </span>
                  </div>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-rose-50/80 border border-rose-200 space-y-3">
                <p className="font-semibold text-rose-900 flex items-center gap-1.5 text-sm">
                  <Trash2 className="w-4 h-4" />
                  Delete account & all files
                </p>
                <p className="text-rose-800/90 leading-relaxed">
                  This permanently removes your account, every uploaded document, and all chat
                  history. Type <span className="font-bold">DELETE</span> to confirm.
                </p>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="Type DELETE"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-rose-300 bg-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
                <button
                  type="button"
                  disabled={deleteConfirmText !== 'DELETE'}
                  onClick={handleDeleteAccount}
                  className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-semibold transition"
                >
                  Permanently Delete My Account
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function MessageBubble({
  message,
  activeCitationId,
  onSelectCitation,
}: {
  message: MessageDTO;
  activeCitationId: string | null;
  onSelectCitation: (citation: CitationDTO) => void;
}) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] px-5 py-3.5 rounded-3xl rounded-tr-lg bg-gradient-to-br from-slate-900 to-slate-800 text-white text-[15px] leading-relaxed shadow-sm">
          {message.content}
        </div>
      </div>
    );
  }

  const hasSuperseded = message.citations.some((c) => c.isSuperseded);
  const hasDeleted = message.citations.some((c) => c.sourceDeleted);
  const warnings = message.retrievalStats?.faithfulnessWarnings ?? [];

  return (
    <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-[0_2px_14px_rgba(15,23,42,0.03)] space-y-4">
      {/* Friendly Status Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FriendlyStatusBadge confidence={message.confidence} />
        <div className="flex items-center gap-1.5">
          {hasSuperseded && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-800">
              <AlertTriangle className="w-3 h-3" />
              Newer file version available
            </span>
          )}
          {hasDeleted && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-600">
              <Trash2 className="w-3 h-3" />
              Original file deleted
            </span>
          )}
        </div>
      </div>

      {/* Main Answer */}
      <MarkdownWithCitations
        content={message.content}
        citations={message.citations}
        activeCitationId={activeCitationId}
        onSelectCitation={onSelectCitation}
      />

      {/* Plain-English Number Verification Note */}
      {warnings.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-950 space-y-1">
          <p className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            Double-check these figures against the source
          </p>
          {warnings.map((w, idx) => (
            <p key={idx} className="text-[11px] text-amber-900">
              • Please verify <strong>{w.token}</strong> in source [{w.citationIndex}].
            </p>
          ))}
        </div>
      )}

      {/* Clean Clickable Sources Row */}
      {message.citations.length > 0 && (
        <div className="pt-3 border-t border-slate-100">
          <span className="block text-[11px] font-semibold text-slate-400 mb-2">Sources</span>
          <div className="flex flex-wrap gap-2">
            {message.citations.map((cit) => (
              <motion.button
                key={cit.id}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={() => onSelectCitation(cit)}
                className={cn(
                  'inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs border transition-all',
                  activeCitationId === cit.id
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : cit.sourceDeleted
                      ? 'bg-slate-50 text-slate-400 border-slate-200 line-through'
                      : cit.isSuperseded
                        ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                        : 'bg-slate-50/90 text-slate-700 border-slate-200/80 hover:border-indigo-300 hover:bg-indigo-50/50',
                )}
              >
                <span className="font-semibold opacity-80">{cit.citationIndex}</span>
                {cit.isTable && <Table2 className="w-3.5 h-3.5 opacity-70" />}
                <span className="max-w-[170px] truncate font-medium">{cit.documentName}</span>
                <span className="text-[11px] opacity-65">p.{cit.pageStart}</span>
              </motion.button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FriendlyStatusBadge({ confidence }: { confidence: GroundingConfidence | null }) {
  if (!confidence) return null;
  if (confidence === 'high') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-xs font-medium text-emerald-800">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
        Backed by your files
      </span>
    );
  }
  if (confidence === 'medium') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200/80 text-xs font-medium text-sky-800">
        <Info className="w-3.5 h-3.5 text-sky-600" />
        Based on your files
      </span>
    );
  }
  if (confidence === 'abstained') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700">
        <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
        Not found in your files
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200/80 text-xs font-medium text-amber-800">
      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
      Check sources below
    </span>
  );
}
