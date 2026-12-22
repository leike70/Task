import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bot,
  CalendarClock,
  Check,
  Copy,
  FileText,
  FolderSearch,
  Globe,
  History,
  ImagePlus,
  Laptop,
  Loader2,
  Pencil,
  PlusCircle,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  BridgeHeartbeat,
  ChatChannel,
  ChatMessage,
  DispatchPermission,
  DsPendingAction,
  IntakeAttachment,
  QuickAction,
} from '@shixiang/shared';
import { compressImageFile } from '../lib/ai-intake';
import { formatTimeClock } from '../lib/format';

interface ChatViewProps {
  dsMessages: ChatMessage[];
  dshMessages: ChatMessage[];
  dshSessionId?: string;
  apiModel: string;
  hasApiKey: boolean;
  includeTaskContext: boolean;
  defaultDshPermission: DispatchPermission;
  bridgeStatus: BridgeHeartbeat | null;
  directTunnelActive: boolean;
  quickActions: QuickAction[];
  activeDispatchesCount: number;
  isDsBusy: boolean;
  onRunQuickAction: (action: QuickAction) => void;
  onOpenDispatchCenter: () => void;
  onSendDs: (params: {
    text: string;
    attachments?: IntakeAttachment[];
    includeTaskContext: boolean;
  }) => Promise<void>;
  onSendDsh: (params: {
    text: string;
    attachments?: IntakeAttachment[];
    permission: DispatchPermission;
  }) => Promise<void>;
  onStopDs: () => void;
  onStopDsh: (dispatchId?: string) => void;
  onApproveDsAction: (messageId: string, actionId: string) => void;
  onRejectDsAction: (messageId: string, actionId: string) => void;
  onClearDs: () => void;
  onClearDsh: () => void;
  onResetDshSession: () => void;
  onOpenPreferences: () => void;
  onCopyNotice: (msg: string) => void;
  onExtractTextAsIntake: (text: string) => void;
}

interface StarterPrompt {
  title: string;
  prompt: string;
  icon: 'globe' | 'calendar' | 'sparkles' | 'folder' | 'file';
  tone: 'blue' | 'violet' | 'teal';
}

const DS_STARTERS: StarterPrompt[] = [
  {
    title: '联网查资料与网页',
    prompt: '帮我联网搜索并总结今天的重点科技新闻，给出原文链接',
    icon: 'globe',
    tone: 'blue',
  },
  {
    title: '智能排定今日优先级',
    prompt: '帮我把今天和近 3 天的事项按紧迫度和耗时排个执行顺序',
    icon: 'calendar',
    tone: 'teal',
  },
  {
    title: '一句语音/文字管事项',
    prompt: '帮我记一个明天下午3点去图书馆自习的日程，并总结我这周的安排',
    icon: 'sparkles',
    tone: 'violet',
  },
];

const DSH_STARTERS: StarterPrompt[] = [
  {
    title: '联网打开并核查网页',
    prompt: '帮我打开网页核查最新通知或作业截止时间，并把结果同步回手机清单',
    icon: 'globe',
    tone: 'teal',
  },
  {
    title: '扫描电脑最新文件',
    prompt: '帮我检查电脑桌面和下载目录里今天的新文件并汇报摘要',
    icon: 'folder',
    tone: 'blue',
  },
  {
    title: '起草进展简报并落盘',
    prompt: '在电脑工作目录帮我起草一份今日任务进展简报并返回文件路径',
    icon: 'file',
    tone: 'violet',
  },
];

function StarterIcon({ icon }: { icon: StarterPrompt['icon'] }) {
  switch (icon) {
    case 'globe':
      return <Globe size={16} />;
    case 'calendar':
      return <CalendarClock size={16} />;
    case 'folder':
      return <FolderSearch size={16} />;
    case 'file':
      return <FileText size={16} />;
    default:
      return <Sparkles size={16} />;
  }
}

function renderInlineMarkdown(text: string): ReactNode {
  const tokenRegex =
    /(\*\*[^*\n]+?\*\*|`[^`\n]+?`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"'）)】》]+)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="m3-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    const mdLink = part.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdLink) {
      return (
        <a
          key={idx}
          href={mdLink[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="m3-chat-link"
        >
          {mdLink[1]}
          <ArrowUpRight size={12} className="m3-chat-link-ico" />
        </a>
      );
    }
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="m3-chat-link"
        >
          {part}
        </a>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function CodeBlockView({
  lang,
  code,
  onCopyNotice,
}: {
  lang: string;
  code: string;
  onCopyNotice: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    onCopyNotice('已复制代码块');
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="m3-md-codeblock">
      <div className="m3-md-codehead">
        <span className="m3-md-codelang">{lang || 'code'}</span>
        <button type="button" className="m3-md-codecopy" onClick={handleCopy}>
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="m3-md-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderProseBlocks(raw: string, keyPrefix: string): ReactNode[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const nodes: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed)) {
      nodes.push(<hr key={`${keyPrefix}-hr-${i}`} className="m3-md-hr" />);
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = (headingMatch[1] ?? '#').length;
      const headingText = headingMatch[2] ?? '';
      nodes.push(
        <div
          key={`${keyPrefix}-h-${i}`}
          className={`m3-md-heading level-${Math.min(level, 3)}`}
        >
          {renderInlineMarkdown(headingText)}
        </div>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      nodes.push(
        <blockquote key={`${keyPrefix}-q-${i}`} className="m3-md-quote">
          {quoteLines.map((ql, qi) => (
            <div key={qi}>{renderInlineMarkdown(ql)}</div>
          ))}
        </blockquote>
      );
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ul key={`${keyPrefix}-ul-${i}`} className="m3-md-list">
          {items.map((item, li) => (
            <li key={li}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ol key={`${keyPrefix}-ol-${i}`} className="m3-md-list ordered">
          {items.map((item, li) => (
            <li key={li}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !/^(#{1,4}\s+|>\s?|[-*•]\s+|\d+[.)]\s+|[-*_]{3,}$)/.test((lines[i] ?? '').trim())
    ) {
      paraLines.push(lines[i] ?? '');
      i += 1;
    }
    nodes.push(
      <p key={`${keyPrefix}-p-${i}`} className="m3-md-p">
        {paraLines.map((pl, pi) => (
          <Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInlineMarkdown(pl)}
          </Fragment>
        ))}
      </p>
    );
  }

  return nodes;
}

function MarkdownMessage({
  text,
  onCopyNotice,
}: {
  text: string;
  onCopyNotice: (msg: string) => void;
}) {
  const fenceRegex = /```([\w+-]*)\n?([\s\S]*?)```/g;
  const segments: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let segIndex = 0;

  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const prose = text.slice(lastIndex, match.index);
      segments.push(...renderProseBlocks(prose, `seg-${segIndex++}`));
    }
    segments.push(
      <CodeBlockView
        key={`code-${segIndex++}`}
        lang={(match[1] ?? '').trim()}
        code={(match[2] ?? '').replace(/\n$/, '')}
        onCopyNotice={onCopyNotice}
      />
    );
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push(...renderProseBlocks(text.slice(lastIndex), `seg-${segIndex++}`));
  }

  return <div className="m3-md-root">{segments}</div>;
}

function PendingActionIcon({ type }: { type: DsPendingAction['type'] }) {
  switch (type) {
    case 'dispatch_to_pc_dsh':
      return <Laptop size={14} />;
    case 'create_item':
      return <PlusCircle size={14} />;
    case 'update_item':
      return <Pencil size={14} />;
    case 'delete_item':
      return <Trash2 size={14} />;
    default:
      return <ShieldAlert size={14} />;
  }
}

function getActionToneClass(type: DsPendingAction['type']): string {
  switch (type) {
    case 'delete_item':
      return 'is-danger';
    case 'dispatch_to_pc_dsh':
      return 'is-dsh';
    case 'create_item':
      return 'is-create';
    default:
      return 'is-update';
  }
}

function getStatusPillText(status: ChatMessage['status'], channel: ChatChannel): string | null {
  if (status === 'sending') return channel === 'ds' ? '思考中' : '发送中';
  if (status === 'queued') return '排队中';
  if (status === 'running') return '电脑执行中';
  if (status === 'error') return '未完成';
  return null;
}

export function ChatView({
  dsMessages,
  dshMessages,
  dshSessionId,
  apiModel,
  hasApiKey,
  includeTaskContext,
  defaultDshPermission,
  bridgeStatus,
  directTunnelActive,
  quickActions,
  activeDispatchesCount,
  isDsBusy,
  onRunQuickAction,
  onOpenDispatchCenter,
  onSendDs,
  onSendDsh,
  onStopDs,
  onStopDsh,
  onApproveDsAction,
  onRejectDsAction,
  onClearDs,
  onClearDsh,
  onResetDshSession,
  onOpenPreferences,
  onCopyNotice,
  onExtractTextAsIntake,
}: ChatViewProps) {
  const [channel, setChannel] = useState<ChatChannel>('ds');
  const [inputText, setInputText] = useState('');
  const [attachments, setAttachments] = useState<IntakeAttachment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const composerId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  const activeMessages = channel === 'ds' ? dsMessages : dshMessages;
  const lastMsg = activeMessages[activeMessages.length - 1];

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeMessages.length, lastMsg?.status, lastMsg?.pendingActions?.length, channel]);

  // Progressive fallback for auto-growing textarea when CSS field-sizing: content is unavailable
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [inputText]);

  const handleStreamScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceToBottom > 150);
  };

  const scrollToBottom = () => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  const handlePickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: IntakeAttachment[] = [];
    for (const file of Array.from(files).slice(0, 4)) {
      next.push(await compressImageFile(file));
    }
    setAttachments((prev) => [...prev, ...next].slice(0, 4));
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? inputText).trim();
    if ((!text && attachments.length === 0) || submitting) return;
    setSubmitting(true);
    const pendingAtts = attachments;
    if (!overrideText) setInputText('');
    setAttachments([]);
    try {
      if (channel === 'ds') {
        await onSendDs({
          text,
          attachments: pendingAtts,
          includeTaskContext,
        });
      } else {
        await onSendDsh({
          text,
          attachments: pendingAtts,
          permission: defaultDshPermission,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyMessage = (msgId: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedMsgId(msgId);
    onCopyNotice('已复制回复内容');
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 1600);
  };

  const isOnline = Boolean(bridgeStatus?.online);
  const activeDshMsg = [...dshMessages]
    .reverse()
    .find(
      (m) =>
        m.role === 'assistant' &&
        (m.status === 'sending' || m.status === 'queued' || m.status === 'running')
    );
  const canStopCurrent =
    channel === 'ds'
      ? isDsBusy || submitting
      : Boolean(activeDshMsg || (bridgeStatus?.busy && bridgeStatus?.currentDispatchId));

  const handleStopCurrent = () => {
    if (channel === 'ds') {
      onStopDs();
    } else {
      onStopDsh(activeDshMsg?.dispatchId ?? bridgeStatus?.currentDispatchId);
    }
  };

  const statusTone =
    channel === 'ds'
      ? hasApiKey
        ? 'ready'
        : 'warn'
      : isOnline
        ? 'online'
        : 'warn';

  return (
    <section
      className={`m3-chat-shell ${channel === 'dsh' ? 'is-dsh' : 'is-ds'}`}
      aria-label="AI 双通道对话"
    >
      {/* Ambient Soft Top Aura */}
      <div className="m3-chat-aura" aria-hidden="true" />

      {/* Flagship Glass Header */}
      <header className="m3-chat-header">
        <div className="m3-chat-top-row">
          <div className="m3-chat-switcher" role="tablist" aria-label="对话通道切换">
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'ds'}
              className={`m3-chat-switch-tab ${channel === 'ds' ? 'active' : ''}`}
              onClick={() => setChannel('ds')}
            >
              <Sparkles size={14} />
              <span>内置 DS</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'dsh'}
              className={`m3-chat-switch-tab ${channel === 'dsh' ? 'active' : ''}`}
              onClick={() => setChannel('dsh')}
            >
              <span className="m3-nav-icon-wrap">
                <Laptop size={14} />
                {isOnline && <span className="m3-tiny-online-dot" />}
              </span>
              <span>电脑 DSH</span>
            </button>
          </div>

          <div className="m3-chat-header-actions">
            {channel === 'dsh' && (
              <button
                type="button"
                className="m3-dsh-center-btn"
                onClick={onOpenDispatchCenter}
                aria-label="打开 DSH 快捷指令与执行记录"
                title="快捷指令与执行记录"
              >
                <History size={14} />
                <span>记录</span>
                {activeDispatchesCount > 0 && (
                  <span className="m3-inline-badge">{activeDispatchesCount}</span>
                )}
              </button>
            )}

            {channel === 'dsh' && dshSessionId ? (
              <button
                type="button"
                className="m3-chat-ghost-icon"
                onClick={onResetDshSession}
                aria-label="新开 DSH 会话"
                title="新会话"
              >
                <RotateCcw size={16} />
              </button>
            ) : null}

            {activeMessages.length > 0 && (
              <button
                type="button"
                className="m3-chat-ghost-icon"
                onClick={channel === 'ds' ? onClearDs : onClearDsh}
                aria-label="清空当前对话"
                title="清空对话"
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Quiet Context Pill Bar */}
        <button type="button" className="m3-chat-status-pill" onClick={onOpenPreferences}>
          <span className={`m3-chat-status-dot ${statusTone}`} />
          {channel === 'ds' ? (
            <span className="m3-chat-status-text">
              <strong>{hasApiKey ? apiModel || 'deepseek-flash' : '未配 API Key'}</strong>
              <span className="m3-chat-status-sep">·</span>
              <span>联网直读</span>
              <span className="m3-chat-status-sep">·</span>
              <span>{includeTaskContext ? '变更需确认' : '纯对话'}</span>
            </span>
          ) : (
            <span className="m3-chat-status-text">
              <strong>{isOnline ? (directTunnelActive ? '直连无冷却' : '云端在线') : '离线排队'}</strong>
              <span className="m3-chat-status-sep">·</span>
              <span>{defaultDshPermission === 'full' ? '全权限自主' : '受限安全'}</span>
            </span>
          )}
          <SlidersHorizontal size={12} className="m3-chat-status-gear" />
        </button>

        {/* Merged PC DSH Quick Actions Strip */}
        {channel === 'dsh' && quickActions.length > 0 && (
          <div className="m3-dsh-quick-rail h-scroll" aria-label="DSH 一键快捷指令">
            {quickActions.map((qa) => (
              <button
                key={qa.id}
                type="button"
                className="m3-dsh-quick-pill"
                onClick={() => onRunQuickAction(qa)}
              >
                <Zap size={12} />
                <span>{qa.title}</span>
              </button>
            ))}
            <button
              type="button"
              className="m3-dsh-quick-pill more"
              onClick={onOpenDispatchCenter}
            >
              <span>全部指令</span>
              <ArrowUpRight size={12} />
            </button>
          </div>
        )}
      </header>

      {/* Editorial Messages Stream */}
      <div
        ref={streamRef}
        className="m3-chat-stream"
        onScroll={handleStreamScroll}
      >
        {activeMessages.length === 0 ? (
          <div className="m3-chat-welcome">
            <div className="m3-welcome-orb" aria-hidden="true">
              <div className="m3-welcome-orb-ring" />
              <div className="m3-welcome-orb-core">
                {channel === 'ds' ? <Sparkles size={26} /> : <Laptop size={26} />}
              </div>
            </div>

            <div className="m3-welcome-copy">
              <h2 className="m3-chat-welcome-title">
                {channel === 'ds' ? (
                  <>
                    你好，我是 <span className="m3-gradient-text">DeepSeek</span>
                  </>
                ) : (
                  <>
                    <span className="m3-gradient-text is-dsh">电脑版 DSH</span> 远程中枢
                  </>
                )}
              </h2>
              <p className="m3-chat-welcome-desc">
                {channel === 'ds'
                  ? '查网页、理日程、拆任务一步到位；凡是修改清单或向电脑派单，都会先弹确认卡片由你点头。'
                  : '手机直连电脑执行脚本、打开网页、整理桌面文件，进度实时回传，随时一键终止。'}
              </p>
            </div>

            <div className="m3-welcome-caps">
              {channel === 'ds' ? (
                <>
                  <span className="m3-cap-chip">
                    <Globe size={11} /> 实时联网
                  </span>
                  <span className="m3-cap-chip">
                    <ShieldAlert size={11} /> 操作先审批
                  </span>
                  <span className="m3-cap-chip">
                    <Sparkles size={11} /> 看图识事项
                  </span>
                </>
              ) : (
                <>
                  <span className="m3-cap-chip">
                    <Zap size={11} /> {directTunnelActive ? '直连秒达' : '跨网联动'}
                  </span>
                  <span className="m3-cap-chip">
                    <Laptop size={11} /> 本机文件/网页
                  </span>
                  <span className="m3-cap-chip">
                    <Square size={10} /> 随时急停
                  </span>
                </>
              )}
            </div>

            <div className="m3-starter-grid">
              {(channel === 'ds' ? DS_STARTERS : DSH_STARTERS).map((item, idx) => (
                <button
                  key={item.title}
                  type="button"
                  className="m3-starter-card"
                  style={{ animationDelay: `${idx * 45}ms` }}
                  onClick={() => void handleSend(item.prompt)}
                >
                  <span className={`m3-starter-icon tone-${item.tone}`}>
                    <StarterIcon icon={item.icon} />
                  </span>
                  <span className="m3-starter-body">
                    <span className="m3-starter-title">{item.title}</span>
                    <span className="m3-starter-prompt">{item.prompt}</span>
                  </span>
                  <ArrowUpRight size={15} className="m3-starter-arrow" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          activeMessages.map((msg) => {
            const isUser = msg.role === 'user';
            const isRunning =
              msg.status === 'sending' || msg.status === 'queued' || msg.status === 'running';
            const statusLabel = getStatusPillText(msg.status, channel);

            if (isUser) {
              return (
                <div key={msg.id} className="m3-bubble-row is-user">
                  <div className="m3-user-col">
                    <div className="m3-bubble user">
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="chat-bubble-images">
                          {msg.attachments.map((att) => (
                            <button
                              key={att.id}
                              type="button"
                              className="chat-bubble-img-btn"
                              onClick={() => setPreviewImage({ src: att.dataUrl, alt: att.name })}
                            >
                              <img src={att.dataUrl} alt={att.name} />
                            </button>
                          ))}
                        </div>
                      )}
                      {msg.text && (
                        <div className="m3-user-text">{renderInlineMarkdown(msg.text)}</div>
                      )}
                    </div>
                    <span className="m3-user-time">{formatTimeClock(msg.createdAt)}</span>
                  </div>
                </div>
              );
            }

            return (
              <article
                key={msg.id}
                className={`m3-assistant-turn ${msg.status === 'error' ? 'is-error' : ''}`}
              >
                {/* Assistant Identity Bar */}
                <div className="m3-turn-head">
                  <div className={`m3-turn-avatar ${channel === 'dsh' ? 'is-dsh' : 'is-ds'}`}>
                    {channel === 'dsh' ? <Laptop size={13} /> : <Bot size={13} />}
                  </div>
                  <span className="m3-turn-sender">
                    {channel === 'dsh' ? '电脑 DSH' : 'DeepSeek'}
                  </span>
                  {statusLabel && (
                    <span
                      className={`m3-turn-status ${
                        isRunning ? 'is-live' : msg.status === 'error' ? 'is-error' : ''
                      }`}
                    >
                      {isRunning && <span className="m3-live-pulse-dot" />}
                      {statusLabel}
                    </span>
                  )}
                  <span className="m3-turn-time">{formatTimeClock(msg.createdAt)}</span>
                </div>

                {/* Assistant Content Card */}
                <div className={`m3-assistant-surface ${msg.status === 'error' ? 'is-error' : ''}`}>
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="chat-bubble-images">
                      {msg.attachments.map((att) => (
                        <button
                          key={att.id}
                          type="button"
                          className="chat-bubble-img-btn"
                          onClick={() => setPreviewImage({ src: att.dataUrl, alt: att.name })}
                        >
                          <img src={att.dataUrl} alt={att.name} />
                        </button>
                      ))}
                    </div>
                  )}

                  {msg.actions && msg.actions.length > 0 && (
                    <div className="m3-bubble-tool-chips">
                      {msg.actions.map((act, idx) => (
                        <span key={`${act}-${idx}`} className="m3-tool-pill">
                          {act.includes('网页') || act.includes('搜索') ? (
                            <Globe size={11} />
                          ) : (
                            <Zap size={11} />
                          )}
                          <span>{act}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {isRunning ? (
                    <div className="m3-thinking-panel">
                      <div className="m3-thinking-row">
                        <span className="m3-thinking-dots" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span className="m3-thinking-label">{msg.text || '正在处理你的请求…'}</span>
                      </div>
                      <div className="m3-thinking-shimmer" aria-hidden="true" />
                    </div>
                  ) : (
                    <MarkdownMessage text={msg.text} onCopyNotice={onCopyNotice} />
                  )}

                  {msg.pendingActions && msg.pendingActions.length > 0 && (
                    <div className="m3-confirm-action-list">
                      {msg.pendingActions.map((act) => (
                        <div
                          key={act.id}
                          className={`m3-confirm-action-card ${getActionToneClass(act.type)} ${
                            act.status !== 'pending' ? 'is-settled' : ''
                          }`}
                        >
                          <div className="m3-confirm-action-head">
                            <span className="m3-confirm-action-label">
                              <span className="m3-confirm-icon-badge">
                                <PendingActionIcon type={act.type} />
                              </span>
                              <span>{act.label}</span>
                            </span>
                            {act.status === 'pending' && (
                              <span className="m3-confirm-state-pill pending">
                                <span className="m3-confirm-state-dot" />
                                待你确认
                              </span>
                            )}
                            {act.status === 'approved' && (
                              <span className="m3-confirm-state-pill approved">
                                <Check size={11} strokeWidth={2.8} />
                                已执行
                              </span>
                            )}
                            {act.status === 'rejected' && (
                              <span className="m3-confirm-state-pill rejected">已取消</span>
                            )}
                          </div>

                          <div className="m3-confirm-action-summary">{act.summary}</div>

                          {act.status === 'pending' && (
                            <div className="m3-confirm-action-btns">
                              <button
                                type="button"
                                className="m3-confirm-btn-cancel"
                                onClick={() => onRejectDsAction(msg.id, act.id)}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className={`m3-confirm-btn-ok ${
                                  act.type === 'delete_item' ? 'danger' : ''
                                }`}
                                onClick={() => onApproveDsAction(msg.id, act.id)}
                              >
                                <Check size={13} strokeWidth={2.7} />
                                <span>确认执行</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.artifacts && msg.artifacts.length > 0 && (
                    <div className="chat-artifacts">
                      {msg.artifacts.map((art, idx) => (
                        <button
                          key={`${art.path}-${idx}`}
                          type="button"
                          className="m3-artifact-card"
                          style={{ textAlign: 'left', width: '100%' }}
                          onClick={() => {
                            void navigator.clipboard?.writeText(art.path);
                            onCopyNotice(`已复制路径：${art.label}`);
                          }}
                        >
                          <span
                            className="m3-artifact-title"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                          >
                            <Copy size={12} />
                            {art.label}
                          </span>
                          <span className="mono m3-artifact-path">{art.path}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Clean Footer Action Bar */}
                {(isRunning || msg.status === 'done') && (
                  <div className="m3-turn-footer">
                    {isRunning && (
                      <button
                        type="button"
                        className="m3-bubble-action-btn danger"
                        onClick={() =>
                          channel === 'ds' ? onStopDs() : onStopDsh(msg.dispatchId)
                        }
                      >
                        <Square size={10} fill="currentColor" />
                        <span>终止任务</span>
                      </button>
                    )}

                    {msg.status === 'done' && (
                      <>
                        <button
                          type="button"
                          className={`m3-bubble-action-btn ${copiedMsgId === msg.id ? 'copied' : ''}`}
                          onClick={() => handleCopyMessage(msg.id, msg.text)}
                        >
                          {copiedMsgId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedMsgId === msg.id ? '已复制' : '复制'}</span>
                        </button>
                        <button
                          type="button"
                          className="m3-bubble-action-btn primary"
                          onClick={() => onExtractTextAsIntake(msg.text)}
                        >
                          <PlusCircle size={12} />
                          <span>转为事项</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
        <div ref={scrollEndRef} className="m3-chat-scroll-anchor" />
      </div>

      {/* Scroll-to-bottom Floating Button */}
      {showScrollBottom && activeMessages.length > 0 && (
        <button
          type="button"
          className="m3-scroll-bottom-fab"
          onClick={scrollToBottom}
          aria-label="滚动到最新消息"
        >
          <ArrowDown size={16} />
        </button>
      )}

      {/* Floating Glass Composer Dock */}
      <form
        className="m3-composer-wrap"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        {attachments.length > 0 && (
          <div className="chat-att-strip">
            {attachments.map((att) => (
              <div key={att.id} className="chat-att-thumb">
                <img src={att.dataUrl} alt={att.name} />
                <button
                  type="button"
                  className="thumb-remove"
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  aria-label="移除图片"
                >
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="m3-composer-pill">
          <button
            type="button"
            className="m3-composer-icon"
            onClick={() => fileInputRef.current?.click()}
            aria-label="添加图片"
          >
            <ImagePlus size={19} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              void handlePickFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <label htmlFor={composerId} className="sr-only">
            {channel === 'ds' ? '发送给内置 DS 的消息' : '发送给电脑版 DSH 的指令'}
          </label>
          <textarea
            id={composerId}
            ref={textareaRef}
            className="m3-composer-input"
            rows={1}
            placeholder={
              channel === 'ds'
                ? '问点什么、贴网址，或直接让我帮你排日程…'
                : '给电脑版 DSH 下达指令…'
            }
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  return;
                }
                void handleSend();
              }
            }}
          />

          {canStopCurrent ? (
            <button
              type="button"
              className="m3-composer-stop"
              onClick={handleStopCurrent}
              aria-label="终止当前任务"
              title="终止当前任务"
            >
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              className="m3-composer-send"
              disabled={submitting || (!inputText.trim() && attachments.length === 0)}
              aria-label="发送"
            >
              {submitting ? <Loader2 size={17} className="spin" /> : <ArrowUp size={18} strokeWidth={2.5} />}
            </button>
          )}
        </div>
      </form>

      {/* Fullscreen Chat Image Preview Lightbox */}
      {previewImage && (
        <div
          className="m3-chat-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="查看聊天图片"
          onClick={() => setPreviewImage(null)}
        >
          <button
            type="button"
            className="m3-chat-lightbox-close"
            onClick={() => setPreviewImage(null)}
            aria-label="关闭图片预览"
          >
            <X size={20} />
          </button>
          <img
            src={previewImage.src}
            alt={previewImage.alt}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </section>
  );
}
