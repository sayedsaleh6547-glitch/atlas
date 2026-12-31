export type CommandRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface CommandRiskAssessment {
  risk: CommandRiskLevel;
  requiresApproval: boolean;
  reasons: string[];
  matchedRules: string[];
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
}

export type ComputerFileKind = 'file' | 'dir' | 'unknown';

export interface ComputerFileEntry {
  name: string;
  path: string;
  kind: ComputerFileKind;
  sizeBytes: number;
}

export interface ComputerWriteResult {
  path: string;
  byteLength: number;
  sha256: string;
  durationMs: number;
}

export interface ComputerReadResult {
  path: string;
  content: string;
  byteLength: number;
  truncated: boolean;
  sha256: string;
  durationMs: number;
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

export interface ComputerProviderStatus {
  provider: string;
  configured: boolean;
  template: string;
  reason?: string;
  resolution: [number, number];
}

export interface ComputerCommandRequest {
  command: string;
  cwd?: string;
  timeoutMs?: number;
  approvalId?: string;
  signal?: AbortSignal;
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
}

export interface ComputerCommandExecution extends ComputerCommandResult {
  approval?: ComputerApprovalDecisionInfo;
}

export type ComputerApprovalKind = 'shell_command' | 'desktop_control';

export interface ComputerApprovalDecisionInfo {
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';
  approvalId: string;
  kind: ComputerApprovalKind;
  risk: CommandRiskLevel;
  reasons: string[];
  commandHash: string;
  canRetryWithApprovalId: boolean;
}

export interface ComputerRuntimeCommandOptions {
  cwd?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface ComputerPageReadResult {
  url: string;
  title: string;
  text: string;
  textLength: number;
  truncated: boolean;
  httpStatus: number | null;
  rendered: false;
  command: ComputerCommandResult;
}

export interface ComputerRuntime {
  readonly providerId: string;
  readonly sandboxId: string;
  readonly template: string;
  readonly resolution: [number, number];
  runCommand(command: string, options: ComputerRuntimeCommandOptions): Promise<ComputerCommandResult>;
  writeFile(path: string, content: string): Promise<ComputerWriteResult>;
  readTextFile(path: string, maxBytes: number): Promise<ComputerReadResult>;
  listFiles(path: string): Promise<ComputerFileEntry[]>;
  screenshot(): Promise<{ bytes: Buffer; sha256: string; width?: number; height?: number }>;
  click(x: number, y: number, button: 'left' | 'right' | 'middle'): Promise<void>;
  type(text: string): Promise<void>;
  press(key: string): Promise<void>;
  scroll(direction: 'up' | 'down', amount: number): Promise<void>;
  openUrl(url: string): Promise<{ command: ComputerCommandResult; browser: string }>;
  readPage(url: string): Promise<ComputerPageReadResult>;
  getStreamUrl(): Promise<string | undefined>;
  kill(): Promise<boolean>;
  extendTimeout(timeoutMs: number): Promise<void>;
}

export interface ComputerSessionCreateOptions {
  timeoutMs?: number;
  resolution?: [number, number];
}

export interface ComputerProvider {
  readonly id: string;
  readonly available: boolean;
  readonly template: string;
  readonly resolution: [number, number];
  readonly reason: string;
  createRuntime(ownerUid: string, options: ComputerSessionCreateOptions): Promise<ComputerRuntime>;
  status(): ComputerProviderStatus;
}
