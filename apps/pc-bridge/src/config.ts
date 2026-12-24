import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface BridgeConfig {
  mailboxMode: 'http' | 'gist';
  mailboxUrl: string;
  token: string;
  gistId?: string;
  githubToken?: string;
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
  dshCommand: string;
  dshProfile: string;
  deepseekApiKey?: string;
  restrictedPermissionMode: string;
  fullPermissionMode: string;
  workspaceDir: string;
  enableTray: boolean;
  dzhz?: {
    baseUrl: string;
    accessToken: string;
  };
}

export const BRIDGE_HOME = path.join(os.homedir(), '.shixiang-bridge');
export const CONFIG_PATH = path.join(BRIDGE_HOME, 'config.json');
export const LOG_PATH = path.join(BRIDGE_HOME, 'bridge.log');
export const ATTACHMENTS_DIR = path.join(BRIDGE_HOME, 'attachments');

const GIST_MIN_POLL_MS = 10_000;
const GIST_MIN_HEARTBEAT_MS = 600_000;

function normalizeIntervals(cfg: BridgeConfig): BridgeConfig {
  if (cfg.mailboxMode !== 'gist') return cfg;
  return {
    ...cfg,
    pollIntervalMs: Math.max(cfg.pollIntervalMs || 0, GIST_MIN_POLL_MS),
    heartbeatIntervalMs: Math.max(cfg.heartbeatIntervalMs || 0, GIST_MIN_HEARTBEAT_MS),
  };
}

export function loadOrCreateConfig(): BridgeConfig {
  fs.mkdirSync(BRIDGE_HOME, { recursive: true });
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  const defaults: BridgeConfig = {
    mailboxMode: process.env.MAILBOX_MODE === 'gist' ? 'gist' : 'http',
    mailboxUrl: process.env.MAILBOX_URL ?? 'http://127.0.0.1:8787',
    token: process.env.MAILBOX_TOKEN ?? crypto.randomBytes(20).toString('hex'),
    gistId: process.env.MAILBOX_GIST_ID ?? '',
    githubToken: process.env.MAILBOX_GITHUB_TOKEN ?? '',
    pollIntervalMs: Number(process.env.POLL_INTERVAL_MS ?? 5000),
    heartbeatIntervalMs: Number(process.env.HEARTBEAT_INTERVAL_MS ?? 25000),
    dshCommand: process.env.DSH_CMD ?? (process.platform === 'win32' ? 'dsh.cmd' : 'dsh'),
    dshProfile: process.env.DSH_PROFILE ?? 'headless',
    deepseekApiKey: process.env.DEEPSEEK_API_KEY ?? '',
    restrictedPermissionMode: process.env.DSH_RESTRICTED_MODE ?? 'workspace-write',
    fullPermissionMode: process.env.DSH_FULL_MODE ?? 'danger-full-access',
    workspaceDir: process.env.BRIDGE_WORKSPACE_DIR ?? path.join(BRIDGE_HOME, 'work'),
    enableTray: process.env.BRIDGE_NO_TRAY !== '1' && process.platform === 'win32',
    dzhz: {
      baseUrl: process.env.DZHZ_BASE_URL ?? 'http://127.0.0.1:8123',
      accessToken: process.env.DZHZ_ACCESS_TOKEN ?? '',
    },
  };

  if (!fs.existsSync(CONFIG_PATH)) {
    const normalized = normalizeIntervals(defaults);
    fs.mkdirSync(normalized.workspaceDir, { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(normalized, null, 2), 'utf8');
    return normalized;
  }

  try {
    const existing = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<BridgeConfig>;
    const merged: BridgeConfig = normalizeIntervals({
      ...defaults,
      ...existing,
      mailboxMode:
        (process.env.MAILBOX_MODE as 'http' | 'gist' | undefined) ??
        existing.mailboxMode ??
        defaults.mailboxMode,
      mailboxUrl: process.env.MAILBOX_URL ?? existing.mailboxUrl ?? defaults.mailboxUrl,
      token: process.env.MAILBOX_TOKEN ?? existing.token ?? defaults.token,
      gistId: process.env.MAILBOX_GIST_ID ?? existing.gistId ?? defaults.gistId,
      githubToken: process.env.MAILBOX_GITHUB_TOKEN ?? existing.githubToken ?? defaults.githubToken,
      deepseekApiKey:
        process.env.DEEPSEEK_API_KEY ?? existing.deepseekApiKey ?? defaults.deepseekApiKey,
      dzhz: {
        baseUrl:
          process.env.DZHZ_BASE_URL ??
          existing.dzhz?.baseUrl ??
          defaults.dzhz?.baseUrl ??
          'http://127.0.0.1:8123',
        accessToken:
          process.env.DZHZ_ACCESS_TOKEN ??
          existing.dzhz?.accessToken ??
          defaults.dzhz?.accessToken ??
          '',
      },
    });
    fs.mkdirSync(merged.workspaceDir, { recursive: true });
    return merged;
  } catch {
    const normalized = normalizeIntervals(defaults);
    fs.mkdirSync(normalized.workspaceDir, { recursive: true });
    return normalized;
  }
}

export function saveConfig(config: BridgeConfig): void {
  fs.mkdirSync(BRIDGE_HOME, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
}

export function appendLog(line: string): void {
  const entry = `[${new Date().toISOString()}] ${line}\n`;
  try {
    fs.appendFileSync(LOG_PATH, entry, 'utf8');
  } catch {
    // ignore log disk error
  }
  process.stdout.write(entry);
}
