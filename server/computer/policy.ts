import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { isPrivateIp } from '../atlasTools.ts';
import type {
  CommandRiskAssessment,
  CommandRiskLevel,
  ComputerApprovalKind,
} from './types.ts';

interface PolicyRule {
  id: string;
  risk: CommandRiskLevel;
  requiresApproval: boolean;
  reason: string;
  pattern: RegExp;
}

// Ordered from most severe to least severe. The first matching rule sets the
// base risk, but every matching rule contributes a reason to the audit trail.
const COMMAND_RULES: PolicyRule[] = [
  {
    id: 'remote_shell_eval',
    risk: 'critical',
    requiresApproval: true,
    reason: 'Executes remote code piped straight into a shell',
    pattern: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|k|da)?sh\b/i,
  },
  {
    id: 'disk_destructive',
    risk: 'critical',
    requiresApproval: true,
    reason: 'Can destroy disks or filesystems (dd/mkfs/shred/redirect to block device)',
    pattern: /(\bmkfs(\.\w+)?\b|\bdd\b[^\n]*\bof=\/dev\/|\bshred\b|>\s*\/dev\/(sd|nvme|hd|vd)\w*)/i,
  },
  {
    id: 'system_control',
    risk: 'critical',
    requiresApproval: true,
    reason: 'Can stop or reconfigure the machine (shutdown/reboot/systemctl halt/iptables/users)',
    pattern: /(\bshutdown\b|\breboot\b|\bhalt\b|\bpoweroff\b|\binit\s+0\b|\bsystemctl\s+(stop|disable|mask)\b|\biptables\b|\buserdel\b|\bpasswd\b|\bkill\s+-9\s+1\b)/i,
  },
  {
    id: 'recursive_delete',
    risk: 'high',
    requiresApproval: true,
    reason: 'Recursively or forcibly deletes files',
    pattern: /(\brm\s+(-{1,2}[a-z-]*[rf][a-z-]*\s+)|\bfind\b[^\n]*\s-delete\b|\bgit\s+clean\s+-[a-z]*[xdf])/i,
  },
  {
    id: 'git_history_rewrite',
    risk: 'high',
    requiresApproval: true,
    reason: 'Rewrites or force-pushes repository state',
    pattern: /(\bgit\s+push\b[^\n]*\s(--force|-f)\b|\bgit\s+reset\s+--hard\b|\bgit\s+filter-branch\b)/i,
  },
  {
    id: 'database_destructive',
    risk: 'high',
    requiresApproval: true,
    reason: 'Drops or truncates database objects',
    pattern: /(\bDROP\s+(TABLE|DATABASE|SCHEMA)\b|\bTRUNCATE\s+TABLE\b|\bDELETE\s+FROM\b[^\n]*;?\s*$)/i,
  },
  {
    id: 'package_install',
    risk: 'high',
    requiresApproval: true,
    reason: 'Installs packages or changes the toolchain',
    pattern: /(\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b|\bpip3?\s+install\b|\bpython3?\s+-m\s+pip\s+install\b|\bapt(-get)?\s+(install|remove|purge|upgrade)\b|\bapk\s+add\b|\bbrew\s+install\b|\bcargo\s+install\b|\bgo\s+install\b|\bgem\s+install\b|\bconda\s+install\b|\bnpx\s+--yes\b)/i,
  },
  {
    id: 'data_exfiltration',
    risk: 'high',
    requiresApproval: true,
    reason: 'Sends data to an external endpoint (upload, POST, remote shell, mail)',
    pattern: /(\bcurl\b[^\n]*\s(-d|--data(-binary|-raw|-urlencode)?|-F|--form|-T|--upload-file)\b|\bcurl\b[^\n]*\s-X\s*(POST|PUT|PATCH)\b|\bwget\b[^\n]*--post-(data|file)\b|\b(scp|rsync)\b[^\n]*@|\bssh\b|\bnc\b|\bncat\b|\bnetcat\b|\btelnet\b|\bsendmail\b|\bmail\s+-s\b|\bgh\s+(api|pr|issue|release)\b[^\n]*(-X|--method|--input)\b|\bgit\s+push\b|\b(npm|pnpm|yarn|bun)\s+publish\b|\brequests\.(post|put|patch)\b|\bfetch\([^\n]*method:\s*['"]POST['"])/i,
  },
  {
    id: 'credential_read',
    risk: 'high',
    requiresApproval: true,
    reason: 'Reads environment variables or credential files',
    pattern: /(\bcat\s+[^\n]*\.env\b|\bcat\s+[^\n]*\.(pem|key|p12)\b|\bprintenv\b|(^|\s)env(\s|$)|\bexport\s+-p\b|\bcat\s+[^\n]*\/\.ssh\/|\bsudo\b)/i,
  },
  {
    id: 'network_scan',
    risk: 'medium',
    requiresApproval: true,
    reason: 'Performs network probing or port scanning',
    pattern: /(\bnmap\b|\bmasscan\b|\bhydra\b|\bnikto\b)/i,
  },
  {
    id: 'plain_delete',
    risk: 'medium',
    requiresApproval: false,
    reason: 'Deletes a file inside the ephemeral sandbox',
    pattern: /(\brm\s+\S+|\bunlink\b)/i,
  },
  {
    id: 'background_server',
    risk: 'medium',
    requiresApproval: false,
    reason: 'Starts a long-running background process inside the sandbox',
    pattern: /(&\s*$|\bnohup\b|\bsystemctl\s+start\b|\bpython3?\s+-m\s+http\.server\b)/i,
  },
  {
    id: 'network_read',
    risk: 'low',
    requiresApproval: false,
    reason: 'Fetches remote data read-only',
    pattern: /\b(curl|wget)\b/i,
  },
];

const RISK_ORDER: Record<CommandRiskLevel, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const MAX_COMMAND_LENGTH = 8000;

export class ComputerPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComputerPolicyError';
  }
}

export function assessCommand(rawCommand: string): CommandRiskAssessment {
  const command = String(rawCommand || '').trim();
  if (!command) {
    throw new ComputerPolicyError('Sandbox command is empty.');
  }
  if (command.length > MAX_COMMAND_LENGTH) {
    throw new ComputerPolicyError(`Sandbox command exceeds ${MAX_COMMAND_LENGTH} characters.`);
  }
  if (command.includes('\0')) {
    throw new ComputerPolicyError('Sandbox command contains a NUL byte.');
  }

  const matched = COMMAND_RULES.filter((rule) => rule.pattern.test(command));
  if (matched.length === 0) {
    return { risk: 'low', requiresApproval: false, reasons: [], matchedRules: [] };
  }
  const risk = matched.reduce<CommandRiskLevel>(
    (worst, rule) => (RISK_ORDER[rule.risk] > RISK_ORDER[worst] ? rule.risk : worst),
    'low'
  );
  return {
    risk,
    requiresApproval: matched.some((rule) => rule.requiresApproval),
    reasons: Array.from(new Set(matched.map((rule) => rule.reason))),
    matchedRules: matched.map((rule) => rule.id),
  };
}

export function hashCommand(command: string): string {
  return crypto.createHash('sha256').update(command.trim()).digest('hex');
}

const ALLOWED_ROOTS = ['/home/user', '/tmp'];
const MAX_PATH_LENGTH = 1024;

/**
 * Resolves a sandbox path and rejects traversal outside the sandbox workspace.
 * Absolute paths must live under /home/user or /tmp; relative paths are joined
 * with the sandbox home directory.
 */
export function resolveComputerPath(input: string, home = '/home/user'): string {
  const raw = String(input || '').trim();
  if (!raw) throw new ComputerPolicyError('Sandbox path is empty.');
  if (raw.length > MAX_PATH_LENGTH) throw new ComputerPolicyError('Sandbox path is too long.');
  if (raw.includes('\0')) throw new ComputerPolicyError('Sandbox path contains a NUL byte.');

  const normalized = raw.replace(/\\/g, '/');
  if (normalized.split('/').includes('..')) {
    throw new ComputerPolicyError('Sandbox path traversal ("..") is blocked.');
  }

  const absolute = normalized.startsWith('/') ? normalized : `${home}/${normalized}`;
  const resolved = path.posix.normalize(absolute);
  const insideAllowedRoot = ALLOWED_ROOTS.some(
    (root) => resolved === root || resolved.startsWith(`${root}/`)
  );
  if (!insideAllowedRoot) {
    throw new ComputerPolicyError(
      `Sandbox path must stay inside ${ALLOWED_ROOTS.join(' or ')} (received "${resolved}").`
    );
  }
  return resolved;
}

export interface ComputerApprovalRecord {
  id: string;
  ownerUid: string;
  sessionId: string;
  kind: ComputerApprovalKind;
  command: string;
  commandHash: string;
  risk: CommandRiskLevel;
  reasons: string[];
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface ComputerApprovalStoreOptions {
  ttlMs?: number;
  now?: () => number;
  maxPerOwner?: number;
}

/**
 * Server-side approval queue for high-risk cloud computer actions. Approvals are bound
 * to the exact owner, session and command hash so a granted approval cannot be
 * replayed for a different command or session.
 */
export class ComputerApprovalStore {
  private readonly approvals = new Map<string, ComputerApprovalRecord>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly maxPerOwner: number;

  constructor(options: ComputerApprovalStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? 15 * 60_000;
    this.now = options.now ?? (() => Date.now());
    this.maxPerOwner = options.maxPerOwner ?? 25;
  }

  request(params: {
    ownerUid: string;
    sessionId: string;
    command: string;
    assessment: CommandRiskAssessment;
    kind?: ComputerApprovalKind;
  }): ComputerApprovalRecord {
    const { ownerUid, sessionId, command, assessment } = params;
    const kind: ComputerApprovalKind = params.kind ?? 'shell_command';
    const commandHash = hashCommand(command);
    for (const existing of this.approvals.values()) {
      if (
        existing.ownerUid === ownerUid &&
        existing.sessionId === sessionId &&
        existing.kind === kind &&
        existing.commandHash === commandHash &&
        existing.status === 'pending'
      ) {
        return existing;
      }
    }
    const owned = [...this.approvals.values()].filter((a) => a.ownerUid === ownerUid);
    while (owned.length >= this.maxPerOwner) {
      const oldest = owned.shift();
      if (oldest) this.approvals.delete(oldest.id);
    }
    const record: ComputerApprovalRecord = {
      id: `cap-${crypto.randomBytes(8).toString('hex')}`,
      ownerUid,
      sessionId,
      kind,
      command,
      commandHash,
      risk: assessment.risk,
      reasons: assessment.reasons,
      status: 'pending',
      createdAt: new Date(this.now()).toISOString(),
      expiresAt: new Date(this.now() + this.ttlMs).toISOString(),
    };
    this.approvals.set(record.id, record);
    return record;
  }

  decide(
    approvalId: string,
    ownerUid: string,
    decision: 'approved' | 'rejected',
    note = ''
  ): ComputerApprovalRecord {
    const record = this.getForOwner(approvalId, ownerUid);
    if (record.status !== 'pending') {
      throw new ComputerPolicyError(`Approval ${approvalId} is already ${record.status}.`);
    }
    record.status = decision;
    record.decidedAt = new Date(this.now()).toISOString();
    record.decisionNote = String(note || '').slice(0, 1000);
    return record;
  }

  getForOwner(approvalId: string, ownerUid: string): ComputerApprovalRecord {
    const record = this.approvals.get(approvalId);
    if (!record || record.ownerUid !== ownerUid) {
      throw new ComputerPolicyError(`Approval ${approvalId} was not found for this owner.`);
    }
    if (record.status === 'pending' && Date.parse(record.expiresAt) <= this.now()) {
      record.status = 'expired';
    }
    return record;
  }

  listForOwner(ownerUid: string): ComputerApprovalRecord[] {
    const list: ComputerApprovalRecord[] = [];
    for (const record of this.approvals.values()) {
      if (record.ownerUid !== ownerUid) continue;
      if (record.status === 'pending' && Date.parse(record.expiresAt) <= this.now()) {
        record.status = 'expired';
      }
      list.push(record);
    }
    return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * Validates a granted approval against the exact session + command and marks it
   * consumed so it cannot authorize a second execution.
   */
  consume(approvalId: string, ownerUid: string, sessionId: string, command: string): ComputerApprovalRecord {
    const record = this.getForOwner(approvalId, ownerUid);
    if (record.status !== 'approved') {
      throw new ComputerPolicyError(`Approval ${approvalId} is ${record.status}, not approved.`);
    }
    if (record.sessionId !== sessionId) {
      throw new ComputerPolicyError('Approval belongs to a different sandbox session.');
    }
    if (record.commandHash !== hashCommand(command)) {
      throw new ComputerPolicyError('Approval does not match this exact command.');
    }
    record.status = 'consumed';
    return record;
  }
}

const MAX_URL_LENGTH = 2048;

/**
 * Allows only public http(s) URLs for cloud browser actions. Localhost, .local,
 * .internal and private/loopback IPs are rejected.
 */
export function assertPublicHttpUrl(rawUrl: string): URL {
  const value = String(rawUrl || '').trim();
  if (!value) throw new ComputerPolicyError('URL is empty.');
  if (value.length > MAX_URL_LENGTH) throw new ComputerPolicyError('URL is too long.');
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ComputerPolicyError('Invalid URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ComputerPolicyError('Only public http:// and https:// URLs are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host) throw new ComputerPolicyError('URL has no hostname.');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new ComputerPolicyError('Local and internal hostnames are blocked.');
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new ComputerPolicyError('Private and loopback IP addresses are blocked.');
  }
  return parsed;
}
