export type ComputerTaskStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ComputerProviderStatus {
  provider: string;
  configured: boolean;
  template: string;
  reason?: string;
  resolution: [number, number];
  activeSessions: number;
  maxSessionsPerOwner: number;
  maxSessionsTotal: number;
  idleTimeoutMs: number;
  sessionTimeoutMs: number;
  defaultCommandTimeoutMs: number;
  maxFileBytes: number;
}

export interface ComputerSessionInfo {
  id: string;
  provider: string;
  sandboxId: string;
  template: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  artifactCount: number;
  resolution: [number, number];
  streamUrl?: string;
  desktopControlApprovedAt?: string;
}

export interface ComputerApproval {
  id: string;
  ownerUid: string;
  sessionId: string;
  kind: 'shell_command' | 'desktop_control';
  command: string;
  commandHash: string;
  risk: 'low' | 'medium' | 'high' | 'critical';
  reasons: string[];
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface ComputerCommandResult {
  ok: boolean;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timedOut: boolean;
  truncated: boolean;
  cancelled: boolean;
  error?: string;
  requiresApproval?: boolean;
  approval?: {
    status: string;
    approvalId: string;
    kind: 'shell_command' | 'desktop_control';
    risk: string;
    reasons: string[];
    canRetryWithApprovalId: boolean;
  };
}

export interface ComputerArtifact {
  id: string;
  sessionId: string;
  kind: 'screenshot' | 'file';
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  sha256: string;
  dataUrl?: string;
}

export interface ComputerActionOutcome {
  ok: boolean;
  action: string;
  sessionId: string;
  at: string;
  url?: string;
  title?: string;
  text?: string;
  textLength?: number;
  truncated?: boolean;
  httpStatus?: number | null;
  browser?: string;
  artifact?: ComputerArtifact;
  requiresApproval?: boolean;
  approval?: {
    status: string;
    approvalId: string;
    kind: 'shell_command' | 'desktop_control';
    risk: string;
    reasons: string[];
    canRetryWithApprovalId: boolean;
  };
  command?: ComputerCommandResult;
  reason?: string;
  error?: string;
}

export interface ComputerFileEntry {
  name: string;
  path: string;
  kind: 'file' | 'dir' | 'unknown';
  sizeBytes: number;
}

export interface ComputerTaskStep {
  id: string;
  index: number;
  at: string;
  type: 'status' | 'tool' | 'approval' | 'final' | 'error';
  title: string;
  detail?: string;
  ok?: boolean;
  tool?: string;
  durationMs?: number;
}

export interface ComputerTerminalChunk {
  at: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface ComputerTaskSnapshot {
  id: string;
  prompt: string;
  language: 'ar' | 'en';
  status: ComputerTaskStatus;
  sessionId?: string;
  maxSteps: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  stopRequested: boolean;
  steps: ComputerTaskStep[];
  terminal: ComputerTerminalChunk[];
  pendingApprovalIds: string[];
  result?: {
    ok: boolean;
    verified: boolean;
    reply: string;
    stepsUsed: number;
    cancelled?: boolean;
    error?: string;
    evidenceTraceIds?: string[];
  };
  error?: string;
}
