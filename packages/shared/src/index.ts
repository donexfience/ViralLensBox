import { z } from 'zod';

// ============================================================================
// Auth Schemas
// ============================================================================
export const signupSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(255),
  name: z.string().trim().min(1, 'Name is required').max(100),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(255),
  password: z.string().min(1, 'Password is required').max(128),
});

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

// ============================================================================
// Security Flags & Document Versioning Types
// ============================================================================
export type VersionStatus = 'queued' | 'processing' | 'active' | 'superseded' | 'failed';

export type SecurityFlagSeverity = 'low' | 'medium' | 'high';

export interface SecurityFlag {
  code:
    | 'PROMPT_INJECTION_PATTERN'
    | 'HIDDEN_MICRO_TEXT'
    | 'OFF_PAGE_TEXT'
    | 'MARKDOWN_EXFIL_LINK'
    | 'SCANNED_LOW_TEXT';
  severity: SecurityFlagSeverity;
  message: string;
  page?: number;
  sample?: string;
}

export interface VersionDiffSummary {
  previousVersionNumber: number;
  pageDelta: number;
  tableDelta: number;
  chunkDelta: number;
  sectionsAdded: string[];
  sectionsRemoved: string[];
  summary: string;
}

export interface DocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256Hash: string;
  status: VersionStatus;
  progressStage: string;
  progressPct: number;
  pageCount: number;
  tableCount: number;
  chunkCount: number;
  summary: string | null;
  outline: string[];
  suggestedQuestions: string[];
  securityFlags: SecurityFlag[];
  diffSummary: VersionDiffSummary | null;
  errorMessage: string | null;
  embeddingModel: string | null;
  createdAt: string;
  activatedAt: string | null;
  supersededAt: string | null;
}

export interface DocumentDTO {
  id: string;
  canonicalName: string;
  displayName: string;
  currentVersionId: string | null;
  activeVersion: DocumentVersionDTO | null;
  latestVersion: DocumentVersionDTO | null;
  versionCount: number;
  needsReindex: boolean;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// Chat, Citations & Faithfulness Types
// ============================================================================
export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  scopeDocumentIds: z.array(z.string().uuid()).optional(),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, 'Message cannot be empty').max(4000),
  scopeDocumentIds: z.array(z.string().uuid()).optional(),
});

export type GroundingConfidence = 'high' | 'medium' | 'low' | 'abstained';

export interface FaithfulnessWarning {
  citationIndex: number;
  token: string;
  reason: string;
}

export interface CitationDTO {
  id: string;
  citationIndex: number;
  documentId: string | null;
  versionId: string | null;
  documentName: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  isTable: boolean;
  excerpt: string;
  score: number;
  denseScore: number | null;
  lexicalScore: number | null;
  sourceDeleted: boolean;
  isSuperseded: boolean;
  currentVersionNumber: number | null;
}

export interface RetrievalStatsDTO {
  candidatesDense: number;
  candidatesLexical: number;
  selectedChunks: number;
  expandedSiblings: number;
  topCosineScore: number;
  rewrittenQuery: string | null;
  abstainedReason: string | null;
  faithfulnessWarnings: FaithfulnessWarning[];
  injectionChunksDetected: number;
  providerUsed: string;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  confidence: GroundingConfidence | null;
  citations: CitationDTO[];
  retrievalStats: RetrievalStatsDTO | null;
  createdAt: string;
}

export interface ConversationDTO {
  id: string;
  title: string;
  scopeDocumentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SystemHealthDTO {
  status: 'ok';
  llmProvider: string;
  llmModel: string;
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDim: number;
  secureDeleteEnabled: boolean;
  envelopeEncryptionEnabled: boolean;
}

export interface DynamicSuggestionDTO {
  question: string;
  documentName?: string;
  documentId?: string;
}

// ============================================================================
// SSE Event Contracts
// ============================================================================
export type ChatStreamEvent =
  | { type: 'status'; stage: string }
  | { type: 'token'; delta: string }
  | { type: 'replace'; content: string }
  | { type: 'done'; message: MessageDTO }
  | { type: 'error'; error: string };
