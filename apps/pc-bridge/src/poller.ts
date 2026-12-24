import os from 'node:os';
import type {
  BridgeHeartbeat,
  DispatchRecord,
  DispatchStatus,
  MailboxDispatchUpdateInput,
} from '@shixiang/shared';
import { appendLog, type BridgeConfig } from './config.ts';
import { detectDshVersion, runDshDispatch } from './dsh-runner.ts';
import { startWindowsTray, type TrayController } from './tray.ts';
import { tryStartFreeDirectTunnel, type DirectTunnelHandle } from './tunnel.ts';

const GIST_FILENAME = 'shixiang-mailbox.json';
const REMOTE_FETCH_TIMEOUT_MS = 15_000;
const GIST_EFFECTIVE_HEARTBEAT_MS = 360_000; // 6 min: safely under mobile 15-min TTL while well below GitHub write limits
const WAKE_JUMP_THRESHOLD_MS = 30_000;

interface GistBlob {
  dispatches: DispatchRecord[];
  heartbeat: BridgeHeartbeat | null;
}

interface MailboxTransport {
  sendHeartbeat(hb: Omit<BridgeHeartbeat, 'online' | 'lastSeenAt'>): Promise<void>;
  claimNextDispatch(): Promise<DispatchRecord | null>;
  patchDispatch(id: string, patch: MailboxDispatchUpdateInput): Promise<void>;
  getDispatchStatus(id: string): Promise<DispatchStatus | null>;
}

function createHttpTransport(config: BridgeConfig): MailboxTransport {
  async function req<T>(endpoint: string, init?: RequestInit): Promise<T> {
    const base = config.mailboxUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}${endpoint}`, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.token}`,
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Mailbox HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  return {
    async sendHeartbeat(hb) {
      await req('/api/bridge/heartbeat', { method: 'POST', body: JSON.stringify(hb) });
    },
    async claimNextDispatch() {
      const { dispatch } = await req<{ dispatch: DispatchRecord | null }>('/api/bridge/claim', {
        method: 'POST',
      });
      return dispatch;
    },
    async patchDispatch(id, patch) {
      await req(`/api/dispatches/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    },
    async getDispatchStatus(id) {
      try {
        const { dispatch } = await req<{ dispatch: DispatchRecord }>(
          `/api/dispatches/${encodeURIComponent(id)}`
        );
        return dispatch.status;
      } catch {
        return null;
      }
    },
  };
}

function createGistTransport(config: BridgeConfig): MailboxTransport {
  const gistId = config.gistId?.trim() ?? '';
  const githubToken = config.githubToken?.trim() ?? '';
  if (!gistId || !githubToken) {
    throw new Error('Gist 模式缺少 gistId 或 githubToken，请先运行 setup-gist');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${githubToken}`,
  };

  let cachedEtag: string | null = null;
  let cachedBlob: GistBlob | null = null;

  async function readBlob(bypassCache = false): Promise<GistBlob> {
    const reqHeaders: Record<string, string> = { ...headers };
    if (!bypassCache && cachedEtag && cachedBlob) {
      reqHeaders['If-None-Match'] = cachedEtag;
    }
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      headers: reqHeaders,
      cache: 'no-store',
      signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
    });
    if (res.status === 304 && cachedBlob) {
      return cachedBlob;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitHub Gist GET ${res.status}: ${text.slice(0, 140)}`);
    }
    const nextEtag = res.headers.get('etag');
    const data = (await res.json()) as { files?: Record<string, { content?: string }> };
    const raw = data.files?.[GIST_FILENAME]?.content;
    let blob: GistBlob = { dispatches: [], heartbeat: null };
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<GistBlob>;
        blob = {
          dispatches: Array.isArray(parsed.dispatches) ? parsed.dispatches : [],
          heartbeat: parsed.heartbeat ?? null,
        };
      } catch {
        blob = { dispatches: [], heartbeat: null };
      }
    }
    if (nextEtag) cachedEtag = nextEtag;
    cachedBlob = blob;
    return blob;
  }

  async function writeBlob(blob: GistBlob): Promise<void> {
    const trimmed: GistBlob = {
      heartbeat: blob.heartbeat,
      dispatches: blob.dispatches
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 60),
    };
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: 'PATCH',
      headers,
      signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: { content: JSON.stringify(trimmed, null, 2) },
        },
      }),
    });
    if (!res.ok) {
      const retryAfter = res.headers.get('retry-after');
      const text = await res.text().catch(() => '');
      throw new Error(
        `GitHub Gist PATCH ${res.status}${retryAfter ? ` (Retry-After=${retryAfter}s)` : ''}: ${text.slice(0, 140)}`
      );
    }
    const nextEtag = res.headers.get('etag');
    if (nextEtag) cachedEtag = nextEtag;
    cachedBlob = trimmed;
  }

  return {
    async sendHeartbeat(hb) {
      const blob = await readBlob(true);
      blob.heartbeat = { ...hb, online: true, lastSeenAt: new Date().toISOString() };
      await writeBlob(blob);
    },
    async claimNextDispatch() {
      const preview = await readBlob(false);
      const hasQueued = preview.dispatches.some((d) => d.status === 'queued');
      if (!hasQueued) return null;

      const blob = await readBlob(true);
      const oldest = [...blob.dispatches]
        .filter((d) => d.status === 'queued')
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
      if (!oldest) return null;

      const now = new Date().toISOString();
      const updated: DispatchRecord = {
        ...oldest,
        status: 'running',
        progressMessage: '电脑版 DSH 已领单，正在执行任务…',
        updatedAt: now,
      };
      blob.dispatches = blob.dispatches.map((d) => (d.id === updated.id ? updated : d));
      if (blob.heartbeat) {
        blob.heartbeat = {
          ...blob.heartbeat,
          online: true,
          busy: true,
          currentDispatchId: updated.id,
          currentDispatchTitle: updated.title,
          lastSeenAt: now,
        };
      }
      await writeBlob(blob);
      return updated;
    },
    async patchDispatch(id, patch) {
      const isTerminal =
        patch.status === 'completed' ||
        patch.status === 'failed' ||
        patch.status === 'cancelled';
      if (!isTerminal) {
        // Avoid intermediate Gist PATCHes to stay well under GitHub secondary write rate limits
        return;
      }
      const blob = await readBlob(true);
      const now = new Date().toISOString();
      blob.dispatches = blob.dispatches.map((existing) => {
        if (existing.id !== id) return existing;
        if (existing.status === 'cancelled' && patch.status !== 'cancelled') return existing;
        const nextStatus = patch.status ?? existing.status;
        return {
          ...existing,
          status: nextStatus,
          progressMessage: patch.progressMessage ?? existing.progressMessage,
          sessionId: patch.sessionId ?? patch.result?.sessionId ?? existing.sessionId,
          result: patch.result ?? existing.result,
          error: patch.error ?? existing.error,
          attachments: undefined,
          updatedAt: now,
          completedAt: now,
        };
      });
      if (blob.heartbeat) {
        blob.heartbeat = {
          ...blob.heartbeat,
          online: true,
          busy: false,
          currentDispatchId: undefined,
          currentDispatchTitle: undefined,
          lastSeenAt: now,
        };
      }
      await writeBlob(blob);
    },
    async getDispatchStatus(id) {
      try {
        const blob = await readBlob(false);
        return blob.dispatches.find((d) => d.id === id)?.status ?? null;
      } catch {
        return null;
      }
    },
  };
}

export async function runBridgeDaemon(config: BridgeConfig): Promise<void> {
  const transport =
    config.mailboxMode === 'gist' ? createGistTransport(config) : createHttpTransport(config);

  const hostname = os.hostname();
  let dshVersion: string | undefined;
  void detectDshVersion(config.dshCommand).then((v) => {
    dshVersion = v;
  });

  let paused = false;
  let stopped = false;
  let currentDispatch: DispatchRecord | null = null;
  let activeAbortController: AbortController | null = null;
  let directTunnel: DirectTunnelHandle | null = null;
  let heartbeatInFlight = false;
  let heartbeatFailCount = 0;
  let heartbeatRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let tunnelUrlSyncTimer: ReturnType<typeof setTimeout> | null = null;

  const handleCancelSignal = (cancelId: string) => {
    if (currentDispatch && currentDispatch.id === cancelId && activeAbortController) {
      appendLog(`收到手机端终止指令 [${cancelId}]，立即中止 DSH 执行`);
      activeAbortController.abort();
    }
  };

  let onShutdown: () => void = () => {
    process.exit(0);
  };

  const tray: TrayController = config.enableTray
    ? startWindowsTray((cmd) => {
        if (cmd === 'pause') {
          paused = true;
          appendLog('已通过托盘暂停接单');
          tray.setStatus('paused', '已暂停接单');
        } else if (cmd === 'resume') {
          paused = false;
          appendLog('已恢复接单');
          tray.setStatus(
            'online',
            directTunnel?.isAlive() ? '直连无冷却在线' : '在线等待派单'
          );
        } else if (cmd === 'quit') {
          appendLog('收到托盘退出指令，正在停止桥接…');
          onShutdown();
        }
      })
    : { setStatus() {}, close() {} };

  const buildHeartbeatPayload = () => {
    const tunnelAlive = Boolean(directTunnel?.isAlive() && directTunnel.publicUrl);
    return {
      busy: Boolean(currentDispatch),
      currentDispatchId: currentDispatch?.id,
      currentDispatchTitle: currentDispatch?.title,
      hostname,
      dshVersion: dshVersion ?? 'dsh',
      ...(tunnelAlive && directTunnel
        ? {
            directTunnelUrl: directTunnel.publicUrl,
            directTunnelToken: directTunnel.token,
          }
        : {}),
    };
  };

  const syncLocalTunnelHeartbeat = () => {
    if (!directTunnel) return;
    directTunnel.setHeartbeat({
      ...buildHeartbeatPayload(),
      online: true,
      lastSeenAt: new Date().toISOString(),
    });
  };

  const scheduleHeartbeatRetry = () => {
    if (stopped || heartbeatRetryTimer) return;
    const delayMs = Math.min(15_000 * Math.pow(2, Math.max(0, heartbeatFailCount - 1)), 120_000);
    heartbeatRetryTimer = setTimeout(() => {
      heartbeatRetryTimer = null;
      if (!stopped) void sendHeartbeat('retry');
    }, delayMs);
  };

  const sendHeartbeat = async (reason = 'interval') => {
    syncLocalTunnelHeartbeat();
    if (heartbeatInFlight || stopped) return;
    heartbeatInFlight = true;
    try {
      await transport.sendHeartbeat(buildHeartbeatPayload());
      heartbeatFailCount = 0;
      if (heartbeatRetryTimer) {
        clearTimeout(heartbeatRetryTimer);
        heartbeatRetryTimer = null;
      }
      if (!currentDispatch) {
        tray.setStatus(
          paused ? 'paused' : 'online',
          paused
            ? '已暂停接单'
            : directTunnel?.isAlive()
              ? '直连无冷却在线'
              : '云端信箱在线'
        );
      }
    } catch (err) {
      heartbeatFailCount += 1;
      appendLog(
        `心跳上报失败 (${reason}, 第${heartbeatFailCount}次): ${err instanceof Error ? err.message : String(err)}`
      );
      if (!directTunnel?.isAlive()) {
        tray.setStatus('offline', '信箱连接异常，重试中');
      }
      scheduleHeartbeatRetry();
    } finally {
      heartbeatInFlight = false;
    }
  };

  if (config.mailboxMode === 'gist') {
    directTunnel = await tryStartFreeDirectTunnel(
      config.token,
      handleCancelSignal,
      (nextUrl) => {
        if (stopped) return;
        if (nextUrl) {
          appendLog(`直连隧道地址已更新，正在同步至云端信箱: ${nextUrl}`);
        } else {
          appendLog('直连隧道暂时断开，等待自动重连（期间自动由云端信箱兜底）');
          if (!currentDispatch && !paused) {
            tray.setStatus('online', '直连重连中（信箱兜底）');
          }
        }
        if (tunnelUrlSyncTimer) clearTimeout(tunnelUrlSyncTimer);
        tunnelUrlSyncTimer = setTimeout(() => {
          tunnelUrlSyncTimer = null;
          if (!stopped) void sendHeartbeat(nextUrl ? 'tunnel-updated' : 'tunnel-lost');
        }, 2_000);
      }
    );
  }

  const patchDispatch = async (id: string, patch: MailboxDispatchUpdateInput) => {
    try {
      await transport.patchDispatch(id, patch);
    } catch (err) {
      appendLog(`更新派单 ${id} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const effectiveHeartbeatMs =
    config.mailboxMode === 'gist'
      ? Math.min(config.heartbeatIntervalMs, GIST_EFFECTIVE_HEARTBEAT_MS)
      : config.heartbeatIntervalMs;

  const targetDesc =
    config.mailboxMode === 'gist' ? `GitHub Private Gist (${config.gistId})` : config.mailboxUrl;
  appendLog(
    `事项清单 DSH 桥接已启动 | 通道: ${targetDesc} | 心跳: ${Math.round(effectiveHeartbeatMs / 1000)}s | DSH: ${config.dshCommand}`
  );
  await sendHeartbeat('startup');

  const hbTimer = setInterval(() => {
    if (!stopped) void sendHeartbeat('interval');
  }, effectiveHeartbeatMs);

  const shutdown = () => {
    if (stopped) return;
    stopped = true;
    activeAbortController?.abort();
    clearInterval(hbTimer);
    if (heartbeatRetryTimer) clearTimeout(heartbeatRetryTimer);
    if (tunnelUrlSyncTimer) clearTimeout(tunnelUrlSyncTimer);
    directTunnel?.close();
    tray.close();
    process.exit(0);
  };
  onShutdown = shutdown;
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  let lastRemotePollAt = 0;
  let lastLoopTickAt = Date.now();

  while (!stopped) {
    const tickNow = Date.now();
    const tickGapMs = tickNow - lastLoopTickAt;
    lastLoopTickAt = tickNow;
    if (tickGapMs > WAKE_JUMP_THRESHOLD_MS) {
      appendLog(`检测到系统休眠唤醒（间隔 ${Math.round(tickGapMs / 1000)}s），立即校验隧道并刷新心跳`);
      void directTunnel?.checkHealthAndRecover('system-wake');
      void sendHeartbeat('system-wake');
    }

    if (!paused && !currentDispatch) {
      try {
        let fromTunnel = false;
        let dispatch: DispatchRecord | null = null;

        if (directTunnel) {
          dispatch = directTunnel.claimNextDispatch();
          if (dispatch) fromTunnel = true;
        }

        const nowMs = Date.now();
        if (!dispatch && nowMs - lastRemotePollAt >= config.pollIntervalMs) {
          lastRemotePollAt = nowMs;
          dispatch = await transport.claimNextDispatch();
        }

        if (dispatch) {
          currentDispatch = dispatch;
          syncLocalTunnelHeartbeat();
          appendLog(
            `领单成功 [${dispatch.id}] (${fromTunnel ? '免费直连无冷却' : '云端信箱'}) ${dispatch.title} (permission=${dispatch.permission})`
          );
          tray.setStatus('busy', `执行中: ${dispatch.title}`);

          const updateActive = async (patch: MailboxDispatchUpdateInput) => {
            if (fromTunnel && directTunnel) {
              directTunnel.patchDispatch(dispatch!.id, patch);
            } else {
              await patchDispatch(dispatch!.id, patch);
            }
          };

          if (!fromTunnel && config.mailboxMode !== 'gist') {
            await sendHeartbeat();
            await updateActive({
              status: 'running',
              progressMessage: '电脑版 DSH 正在执行任务…',
            });
          }

          const abortController = new AbortController();
          activeAbortController = abortController;
          let cancelPollTimer: ReturnType<typeof setInterval> | null = null;
          if (!fromTunnel) {
            const checkIntervalMs = config.mailboxMode === 'gist' ? 8000 : 2500;
            cancelPollTimer = setInterval(() => {
              if (abortController.signal.aborted || !currentDispatch) return;
              void transport.getDispatchStatus(dispatch!.id).then((st) => {
                if (st === 'cancelled' && !abortController.signal.aborted) {
                  appendLog(`云端信箱检测到终止信号 [${dispatch!.id}]，立即中止 DSH 执行`);
                  abortController.abort();
                }
              });
            }, checkIntervalMs);
          }

          try {
            const result = await runDshDispatch(
              dispatch,
              config,
              (msg, sid) => {
                if (abortController.signal.aborted) return;
                if (fromTunnel || config.mailboxMode !== 'gist') {
                  void updateActive({
                    status: 'running',
                    progressMessage: msg,
                    sessionId: sid,
                  });
                }
              },
              abortController.signal
            );
            if (!abortController.signal.aborted) {
              await updateActive({
                status: 'completed',
                progressMessage: '已完成，结果已回传至手机',
                sessionId: result.sessionId,
                result,
              });
              appendLog(
                `派单完成 [${dispatch.id}] session=${result.sessionId ?? '-'} changes=${result.extractedChanges?.length ?? 0}`
              );
            }
          } catch (err) {
            const isCancelled =
              abortController.signal.aborted || (err instanceof Error && err.name === 'AbortError');
            if (isCancelled) {
              appendLog(`派单已手动终止 [${dispatch.id}]`);
              await updateActive({
                status: 'cancelled',
                progressMessage: '已由手机端手动终止',
                error: '任务已手动终止',
              });
            } else {
              const message = err instanceof Error ? err.message : String(err);
              appendLog(`派单失败 [${dispatch.id}]: ${message}`);
              await updateActive({
                status: 'failed',
                progressMessage: '执行失败',
                error: message,
              });
            }
          } finally {
            if (cancelPollTimer) clearInterval(cancelPollTimer);
            activeAbortController = null;
            currentDispatch = null;
            syncLocalTunnelHeartbeat();
            tray.setStatus(
              paused ? 'paused' : 'online',
              paused
                ? '已暂停接单'
                : directTunnel?.isAlive()
                  ? '直连无冷却在线'
                  : '云端信箱在线'
            );
            if (!fromTunnel && config.mailboxMode !== 'gist') {
              await sendHeartbeat('post-dispatch');
            }
          }
        }
      } catch (err) {
        appendLog(`轮询信箱异常: ${err instanceof Error ? err.message : String(err)}`);
        if (!directTunnel?.isAlive()) {
          tray.setStatus('offline', '信箱连接异常');
        }
      }
    }

    await new Promise((r) => setTimeout(r, directTunnel ? 1000 : config.pollIntervalMs));
  }
}
