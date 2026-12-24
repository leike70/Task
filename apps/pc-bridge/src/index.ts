import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BRIDGE_HOME, CONFIG_PATH, appendLog, loadOrCreateConfig, saveConfig } from './config.ts';
import { runBridgeDaemon } from './poller.ts';

const PID_PATH = path.join(BRIDGE_HOME, 'bridge.pid');

function ensureSingleBridgeInstance(): void {
  fs.mkdirSync(BRIDGE_HOME, { recursive: true });
  try {
    if (fs.existsSync(PID_PATH)) {
      const oldPid = Number(fs.readFileSync(PID_PATH, 'utf8').trim());
      if (Number.isInteger(oldPid) && oldPid > 0 && oldPid !== process.pid) {
        let alive = false;
        try {
          process.kill(oldPid, 0);
          alive = true;
        } catch {
          alive = false;
        }
        if (alive) {
          appendLog(`检测到旧桥接实例 (pid=${oldPid})，正在平滑替换以防多开冲突…`);
          if (process.platform === 'win32') {
            spawnSync('taskkill', ['/PID', String(oldPid), '/T', '/F'], {
              shell: false,
              windowsHide: true,
              stdio: 'ignore',
            });
          } else {
            try {
              process.kill(oldPid, 'SIGTERM');
            } catch {
              // ignore
            }
          }
        }
      }
    }
  } catch {
    // ignore stale lock read errors
  }

  try {
    fs.writeFileSync(PID_PATH, `${process.pid}\n`, 'utf8');
  } catch {
    // ignore
  }

  const cleanupPid = () => {
    try {
      if (fs.existsSync(PID_PATH) && fs.readFileSync(PID_PATH, 'utf8').trim() === String(process.pid)) {
        fs.unlinkSync(PID_PATH);
      }
    } catch {
      // ignore
    }
  };
  process.on('exit', cleanupPid);
}

process.on('uncaughtException', (err) => {
  appendLog(`捕获未处理异常（保持进程存活）: ${err.stack ?? err.message}`);
});

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
  appendLog(`捕获未处理 Promise 拒绝（保持进程存活）: ${msg}`);
});

// Default to pure DIRECT networking (bypass stale/switching system proxy env vars)
if (process.env.BRIDGE_USE_PROXY !== '1') {
  for (const key of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
    'npm_config_proxy',
    'npm_config_https_proxy',
  ]) {
    delete process.env[key];
  }
  process.env.NO_PROXY = '*';
  process.env.no_proxy = '*';
}

const cmd = process.argv[2] ?? 'start';
const config = loadOrCreateConfig();

if (cmd === 'setup-gist') {
  const token =
    process.env.MAILBOX_GITHUB_TOKEN ||
    config.githubToken ||
    execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();

  if (!token) {
    console.error('未检测到 GitHub Token，请先运行 gh auth login 或设置 MAILBOX_GITHUB_TOKEN');
    process.exit(1);
  }

  let gistId = config.gistId?.trim() || '';
  if (!gistId) {
    const res = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        description: '事项清单 · 手机与电脑版 DSH 跨网中转信箱（私有）',
        public: false,
        files: {
          'shixiang-mailbox.json': {
            content: JSON.stringify({ dispatches: [], heartbeat: null }, null, 2),
          },
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`创建私有 Gist 失败 (${res.status}): ${await res.text()}`);
    }
    const created = (await res.json()) as { id: string };
    gistId = created.id;
  }

  const next = {
    ...config,
    mailboxMode: 'gist' as const,
    gistId,
    githubToken: token,
    pollIntervalMs: Math.max(config.pollIntervalMs, 10000),
    heartbeatIntervalMs: Math.max(config.heartbeatIntervalMs, 600000),
  };
  saveConfig(next);
  console.log(`已配置免费跨网私有 Gist 信箱: ${gistId}`);
  console.log(`配置文件已保存至: ${CONFIG_PATH}`);
  process.exit(0);
}

if (cmd === 'pair') {
  const payload =
    config.mailboxMode === 'gist'
      ? JSON.stringify({
          mode: 'gist',
          gistId: config.gistId,
          githubToken: config.githubToken,
        })
      : JSON.stringify({
          mode: 'http',
          mailboxUrl: config.mailboxUrl,
          token: config.token,
        });
  console.log('\n=== 事项清单 · 手机端配对信息 ===');
  console.log(`配置文件路径: ${CONFIG_PATH}`);
  console.log(`通道模式: ${config.mailboxMode === 'gist' ? '云端私有 Gist（4G/5G 跨网免服务器）' : config.mailboxUrl}`);
  console.log('\n复制下方整行 JSON 到手机 App「设置 → 导入电脑配对信息」：');
  console.log(payload);
  console.log('');
  process.exit(0);
}

ensureSingleBridgeInstance();
await runBridgeDaemon(config);
