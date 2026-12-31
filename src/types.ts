import type { Timestamp } from 'firebase/firestore';

export type Language = 'ar' | 'en';
export type ThemeMode = 'light' | 'dark';

export type NavTab =
  | 'dashboard'
  | 'core'
  | 'computer'
  | 'avatars'
  | 'tools'
  | 'agents'
  | 'approvals'
  | 'crm'
  | 'services'
  | 'knowledge'
  | 'monitoring'
  | 'docs';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  centralOwnerEmail: string;
  language: Language;
  theme: ThemeMode;
  seededAgents: boolean;
  seededKnowledge: boolean;
  telegramConfigured: boolean;
  aiRequestsCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface PlanStep {
  stepNumber: number;
  title: string;
  agentCode: string;
  requiresApproval: boolean;
  status: 'pending' | 'completed' | 'failed' | 'awaiting_approval';
  output?: string;
}

export interface TaskRecord {
  id: string;
  ownerId: string;
  title: string;
  prompt: string;
  language: Language;
  assignedAgentId: string;
  delegatedAgents: string[];
  planSteps: PlanStep[];
  status: TaskStatus;
  priority: TaskPriority;
  retryCount: number;
  maxRetries: number;
  checkpoint: string;
  resultSummary: string;
  errorMessage: string;
  approvalRequired: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type AgentCategory =
  | 'core'
  | 'growth'
  | 'engineering'
  | 'operations'
  | 'knowledge'
  | 'finance';

export interface AgentProfile {
  id: string;
  ownerId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  roleAr: string;
  roleEn: string;
  category: AgentCategory;
  permissions: string[];
  requiresApprovalFor: string[];
  systemPrompt: string;
  status: 'ready' | 'busy' | 'paused';
  tasksCompleted: number;
  tasksFailed: number;
  isCustom: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ApprovalActionType =
  | 'publish'
  | 'delete'
  | 'pricing'
  | 'external_message'
  | 'customer_contact'
  | 'financial'
  | 'purchase'
  | 'ownership'
  | 'security'
  | 'irreversible';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface ApprovalRequest {
  id: string;
  ownerId: string;
  title: string;
  actionType: ApprovalActionType;
  riskLevel: RiskLevel;
  requestedByAgentId: string;
  relatedTaskId: string;
  payloadSummary: string;
  decision: 'pending' | 'approved' | 'rejected';
  decisionNote: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type LeadRegion = 'gulf' | 'egypt' | 'arab' | 'international';
export type LeadStatus =
  | 'new'
  | 'researched'
  | 'qualified'
  | 'proposal_drafted'
  | 'awaiting_approval'
  | 'won'
  | 'archived';

export interface LeadRecord {
  id: string;
  ownerId: string;
  businessName: string;
  sector: string;
  region: LeadRegion;
  country: string;
  city: string;
  contactInfo: string;
  sourceUrl: string;
  evidenceNotes: string;
  status: LeadStatus;
  score: number;
  proposalDraft: string;
  draftMessage: string;
  duplicateKey: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CustomerRecord {
  id: string;
  ownerId: string;
  businessName: string;
  contactName: string;
  sector: string;
  country: string;
  phone: string;
  email: string;
  status: 'active' | 'follow_up' | 'paused' | 'closed';
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface InvoiceRecord {
  id: string;
  ownerId: string;
  customerId: string;
  customerName: string;
  title: string;
  recordType: 'invoice' | 'payment' | 'expense' | 'debt';
  amount: number;
  currency: 'EGP' | 'SAR' | 'AED' | 'USD' | 'EUR';
  status: 'draft' | 'pending' | 'paid' | 'overdue';
  dueDate: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type KnowledgeDocType =
  | 'memory'
  | 'skill'
  | 'workflow'
  | 'documentation'
  | 'archive';

export interface KnowledgeDoc {
  id: string;
  ownerId: string;
  title: string;
  docType: KnowledgeDocType;
  version: string;
  category: string;
  content: string;
  tags: string[];
  securityReviewed: boolean;
  approvedByOwner: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CloudFile {
  id: string;
  ownerId: string;
  fileName: string;
  category: 'document' | 'backup' | 'report' | 'config' | 'skill' | 'archive';
  storageProvider: 'firestore_inline' | 'google_drive' | 'nextcloud_ref' | 'export_bundle';
  mimeType: string;
  sizeBytes: number;
  contentText: string;
  externalUrl: string;
  version: string;
  checksum: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ScheduleJob {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  agentId: string;
  prompt: string;
  cadence: 'once' | 'hourly' | 'daily' | 'weekly' | 'monthly';
  nextRunLabel: string;
  enabled: boolean;
  lastRunStatus: 'never' | 'completed' | 'failed' | 'awaiting_approval';
  runCount: number;
  requiresApproval: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  ownerId: string;
  actorType: 'owner' | 'agent' | 'system';
  actorId: string;
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  summary: string;
  targetPath: string;
  createdAt?: Timestamp;
}

export type ServiceModuleKey =
  | 'business_automation'
  | 'content_publishing'
  | 'audio_language'
  | 'education_knowledge'
  | 'creative_design'
  | 'research_specialist'
  | 'personal_assistant';

export interface ServiceOutput {
  id: string;
  ownerId: string;
  moduleKey: ServiceModuleKey;
  title: string;
  inputPrompt: string;
  outputText: string;
  agentId: string;
  status: 'draft' | 'approved' | 'archived';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ServerHealth {
  status: string;
  service: string;
  zeroCostMode: boolean;
  model: string;
  geminiConfigured: boolean;
  emailConfigured: boolean;
  emailProvider?: string;
  tavilyConfigured?: boolean;
  googleSearchCooldownSec?: number;
  reportEmail: string;
  firebaseProjectId: string | null;
  firestoreDatabaseId: string | null;
  nodeVersion: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  serverTime: string;
}

export type SearchProviderName = 'tavily' | 'google_search' | 'wikipedia' | 'duckduckgo';

export interface SearchSource {
  title: string;
  url: string;
  snippet?: string;
  provider: SearchProviderName;
}

export interface SearchAttempt {
  provider: SearchProviderName;
  ok: boolean;
  error?: string;
  sourceCount: number;
}

export interface EmailReportEntry {
  id: string;
  actionName: string;
  subject: string;
  to: string;
  sent: boolean;
  provider: string;
  error?: string;
  timestamp: string;
}

export interface AppNotification {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  timestamp: string;
}

export interface ToolExecutionTrace {
  id: string;
  tool: string;
  agentCode: string;
  ok: boolean;
  verified: boolean;
  httpStatus?: number;
  durationMs: number;
  summary: string;
  evidence?: string;
  error?: string;
  timestamp: string;
}

export interface DiagnosticsCheck {
  name: string;
  ok: boolean;
  httpStatus?: number;
  latencyMs: number;
  detail: string;
}

export interface BootDiagnosticsReport {
  checkedAt: string;
  allCoreToolsVerified: boolean;
  checks: DiagnosticsCheck[];
}

export interface WorkspaceFileEntry {
  path: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface CodeRunResult {
  ok: boolean;
  verified: boolean;
  stdout: string[];
  stderr: string[];
  returnValue: string;
  assertionsPassed: number;
  assertionsFailed: number;
  elapsedMs: number;
  error?: string;
}

