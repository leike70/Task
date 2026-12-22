import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDshExecutionPrompt,
  parseDshExecutionResult,
  type DispatchRecord,
  type DispatchResult,
} from '@shixiang/shared';
import { ATTACHMENTS_DIR, appendLog, type BridgeConfig } from './config.ts';

const BRIDGE_PATCH_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'dsh-bridge.patch.yml'
);

function saveDispatchAttachments(dispatch: DispatchRecord): string[] {
  if (!dispatch.attachments || dispatch.attachments.length === 0) return [];
  const dir = path.join(ATTACHMENTS_DIR, dispatch.id);
  fs.mkdirSync(dir, { recursive: true });
  const saved: string[] = [];

  for (let i = 0; i < dispatch.attachments.length; i++) {
    const att = dispatch.attachments[i];
    if (!att) continue;
    const ext = att.mimeType.includes('png')
      ? '.png'
      : att.mimeType.includes('webp')
        ? '.webp'
        : '.jpg';
    const baseName = (att.name || `image-${i + 1}${ext}`).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_');
    const filePath = path.join(dir, baseName.endsWith(ext) ? baseName : `${baseName}${ext}`);
    const base64 = att.dataUrl.includes(',') ? att.dataUrl.split(',')[1] ?? '' : att.dataUrl;
    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
    saved.push(filePath);
  }

  return saved;
}

function extractTextFromJsonEvent(event: Record<string, unknown>): {
  sessionId?: string;
  progress?: string;
  finalText?: string;
} {
  const sessionId =
    typeof event.sessionId === 'string'
      ? event.sessionId
      : typeof event.session_id === 'string'
        ? event.session_id
        : undefined;

  const type = typeof event.type === 'string' ? event.type : '';
  let progress: string | undefined;
  let finalText: string | undefined;

  if (type.includes('tool') && typeof event.name === 'string') {
    const toolName = event.name;
    if (toolName.includes('web') || toolName.includes('fetch') || toolName.includes('search')) {
      progress = `DSH 正在联网访问：${toolName}`;
    } else if (toolName.includes('pwsh') || toolName.includes('bash')) {
      progress = `DSH 正在电脑端执行操作：${toolName}`;
    } else {
      progress = `DSH 正在调用工具：${toolName}`;
    }
  } else if (typeof event.message === 'string' && type.includes('status')) {
    progress = event.message;
  }

  if (typeof event.text === 'string' && (type.includes('final') || type.includes('result') || type.includes('assistant'))) {
    finalText = event.text;
  } else if (typeof event.content === 'string' && (type.includes('final') || type.includes('message'))) {
    finalText = event.content;
  } else if (typeof event.output === 'string' && type.includes('result')) {
    finalText = event.output;
  }

  return { sessionId, progress, finalText };
}

export class DshCancelledError extends Error {
  constructor(message = '任务已由用户手动终止') {
    super(message);
    this.name = 'AbortError';
  }
}

function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (process.platform === 'win32' && pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {
        try {
          child.kill();
        } catch {
          // ignore
        }
      });
    } catch {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    return;
  }

  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
  setTimeout(() => {
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }, 1500);
}

export async function runDshDispatch(
  dispatch: DispatchRecord,
  config: BridgeConfig,
  onProgress: (msg: string, sessionId?: string) => void,
  signal?: AbortSignal
): Promise<DispatchResult> {
  if (signal?.aborted) {
    throw new DshCancelledError();
  }

  const savedPaths = saveDispatchAttachments(dispatch);

  if (process.env.BRIDGE_DRY_RUN === '1') {
    onProgress('Dry-run 模拟执行中…', 'session-dryrun-demo');
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, 600);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DshCancelledError());
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    const tomorrow = new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString();
    return {
      summary: `[Dry-Run] 已完成「${dispatch.title}」，模拟检测到 1 项新作业截止时间。`,
      sessionId: dispatch.sessionId || 'session-dryrun-demo',
      artifacts: [
        {
          label: '模拟核查报告',
          path: path.join(config.workspaceDir, `${dispatch.id}-report.md`),
        },
      ],
      extractedChanges: [
        {
          action: 'create',
          kind: 'task',
          title: `DSH 同步：${dispatch.title} 后续待办`,
          notes: '由电脑端 DSH 桥接 Dry-Run 模式自动回写',
          dueAt: tomorrow,
          tags: ['学业/MOOC'],
          confidence: 'high',
        },
      ],
    };
  }

  const prompt = buildDshExecutionPrompt(dispatch, savedPaths);
  const args: string[] = [
    '--profile',
    config.dshProfile,
  ];
  if (fs.existsSync(BRIDGE_PATCH_PATH)) {
    args.push('--patch', BRIDGE_PATCH_PATH);
  }
  args.push(
    '--json',
    '--approval-policy',
    'never',
    '--permission-mode',
    dispatch.permission === 'full' ? config.fullPermissionMode : config.restrictedPermissionMode
  );

  if (dispatch.sessionId) {
    args.push('--session-id', dispatch.sessionId);
  }
  if (savedPaths.length > 0) {
    args.push('--add-dir', path.dirname(savedPaths[0]!));
  }
  args.push('-'); // read task prompt cleanly from stdin

  appendLog(`spawning ${config.dshCommand} ${args.join(' ')}`);
  onProgress('正在启动电脑版 DSH 执行引擎…');

  return await new Promise<DispatchResult>((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const childEnv: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
    if (process.env.BRIDGE_USE_PROXY !== '1') {
      for (const key of [
        'HTTP_PROXY',
        'HTTPS_PROXY',
        'ALL_PROXY',
        'http_proxy',
        'https_proxy',
        'all_proxy',
      ]) {
        delete childEnv[key];
      }
      childEnv.NO_PROXY = '*';
      childEnv.no_proxy = '*';
    }
    if (config.deepseekApiKey?.trim()) {
      childEnv.DEEPSEEK_API_KEY = config.deepseekApiKey.trim();
    }

    const child = spawn(
      isWin ? 'cmd.exe' : config.dshCommand,
      isWin ? ['/d', '/s', '/c', config.dshCommand, ...args] : args,
      {
        cwd: config.workspaceDir,
        shell: false,
        env: childEnv,
        windowsHide: true,
      }
    );

    let capturedSessionId = dispatch.sessionId;
    let lastAssistantText = '';
    const rawLines: string[] = [];
    let stderrBuf = '';
    let stdoutRemainder = '';
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      appendLog(`收到终止信号，正在强杀 DSH 进程树 (pid=${child.pid ?? '?'})`);
      killProcessTree(child);
      reject(new DshCancelledError());
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      stdoutRemainder += chunk.toString('utf8');
      const lines = stdoutRemainder.split(/\r?\n/);
      stdoutRemainder = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        rawLines.push(trimmed);
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          const info = extractTextFromJsonEvent(parsed);
          if (info.sessionId) capturedSessionId = info.sessionId;
          if (info.progress) onProgress(info.progress, capturedSessionId);
          if (info.finalText) lastAssistantText = info.finalText;
        } catch {
          // Non-JSON plain output fallback
          lastAssistantText += (lastAssistantText ? '\n' : '') + trimmed;
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`启动 dsh 失败: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (stdoutRemainder.trim()) {
        rawLines.push(stdoutRemainder.trim());
        try {
          const parsed = JSON.parse(stdoutRemainder.trim()) as Record<string, unknown>;
          const info = extractTextFromJsonEvent(parsed);
          if (info.sessionId) capturedSessionId = info.sessionId;
          if (info.finalText) lastAssistantText = info.finalText;
        } catch {
          lastAssistantText += (lastAssistantText ? '\n' : '') + stdoutRemainder.trim();
        }
      }

      if (code !== 0 && !lastAssistantText.trim()) {
        reject(new Error(`dsh 退出码 ${code}: ${stderrBuf.slice(0, 600) || '无错误输出'}`));
        return;
      }

      const finalOutput = lastAssistantText.trim() || rawLines.join('\n');
      resolve(parseDshExecutionResult(finalOutput, capturedSessionId));
    });

    child.stdin.write(prompt, 'utf8');
    child.stdin.end();
  });
}

export async function detectDshVersion(dshCommand: string): Promise<string | undefined> {
  return await new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const child = spawn(
      isWin ? 'cmd.exe' : dshCommand,
      isWin ? ['/d', '/s', '/c', dshCommand, '--version'] : ['--version'],
      {
        shell: false,
        windowsHide: true,
      }
    );
    let out = '';
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.on('error', () => resolve(undefined));
    child.on('close', () => resolve(out.trim().split(/\r?\n/).pop() || undefined));
    setTimeout(() => {
      child.kill();
      resolve(undefined);
    }, 6000);
  });
}
