import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bot,
  Check,
  Copy,
  FileText,
  Globe,
  GraduationCap,
  History,
  ImagePlus,
  Laptop,
  Loader2,
  Paperclip,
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
import {
  createId,
  type BridgeHeartbeat,
  type ChatChannel,
  type ChatFileAttachment,
  type ChatMessage,
  type DispatchPermission,
  type DsPendingAction,
  type IntakeAttachment,
} from '@shixiang/shared';
import { compressImageFile } from '../lib/ai-intake';
import { normalizePickedNativeFiles, parseWebChatFiles } from '../lib/file-parser';
import { formatTimeClock } from '../lib/format';
import {
  isNativeAndroidPlatform,
  pickNativeChatFiles,
  type SharedIntentPayload,
} from '../lib/native-bridge';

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
  activeDispatchesCount: number;
  isDsBusy: boolean;
  incomingDsFile?: SharedIntentPayload | null;
  onConsumeIncomingDsFile?: () => void;
  onOpenDispatchCenter: () => void;
  onSendDs: (params: {
    text: string;
    attachments?: IntakeAttachment[];
    files?: ChatFileAttachment[];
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

function renderInlineMarkdown(text: string): ReactNode {
  const tokenRegex =
    /(\*\*[^*\n]+?\*\*|~~[^~\n]+?~~|`[^`\n]+?`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"'）)】》]+|\*(?!\s)[^*\n]+?(?<!\s)\*)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return <del key={idx}>{part.slice(2, -2)}</del>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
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

function splitTableCells(row: string): string[] {
  const cleaned = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  return cleaned.split('|').map((c) => c.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const t = line.trim();
  if (!t.includes('-')) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(t);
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

    // Markdown pipe table (header row + separator row + optional data rows)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1] ?? '')
    ) {
      const headers = splitTableCells(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const rowTrim = (lines[i] ?? '').trim();
        if (!rowTrim || !rowTrim.includes('|')) break;
        if (isTableSeparatorLine(rowTrim)) {
          i += 1;
          continue;
        }
        bodyRows.push(splitTableCells(rowTrim));
        i += 1;
      }
      nodes.push(
        <div key={`${keyPrefix}-tbl-${i}`} className="m3-md-table-wrap">
          <table className="m3-md-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInlineMarkdown(h)}</th>
                ))}
              </tr>
            </thead>
            {bodyRows.length > 0 && (
              <tbody>
                {bodyRows.map((row, ri) => (
                  <tr key={ri}>
                    {headers.map((_, ci) => (
                      <td key={ci}>{renderInlineMarkdown(row[ci] ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>
      );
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
      !/^(#{1,4}\s+|>\s?|[-*•]\s+|\d+[.)]\s+|[-*_]{3,}$)/.test((lines[i] ?? '').trim()) &&
      !(
        (lines[i] ?? '').includes('|') &&
        i + 1 < lines.length &&
        isTableSeparatorLine(lines[i + 1] ?? '')
      )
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
    const tail = text.slice(lastIndex);
    const openFence = tail.match(/^([\s\S]*?)```([\w+-]*)\n?([\s\S]*)$/);
    if (openFence) {
      if (openFence[1]) {
        segments.push(...renderProseBlocks(openFence[1], `seg-${segIndex++}`));
      }
      segments.push(
        <CodeBlockView
          key={`code-${segIndex++}`}
          lang={(openFence[2] ?? '').trim()}
          code={(openFence[3] ?? '').replace(/\n$/, '')}
          onCopyNotice={onCopyNotice}
        />
      );
    } else {
      segments.push(...renderProseBlocks(tail, `seg-${segIndex++}`));
    }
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
  activeDispatchesCount,
  isDsBusy,
  incomingDsFile,
  onConsumeIncomingDsFile,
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
  const [attachedFiles, setAttachedFiles] = useState<ChatFileAttachment[]>([]);
  const [pickingFiles, setPickingFiles] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const composerId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  const activeMessages = channel === 'ds' ? dsMessages : dshMessages;
  const lastMsg = activeMessages[activeMessages.length - 1];

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeMessages.length, lastMsg?.status, lastMsg?.pendingActions?.length, channel]);

  // Receive Android "Open with Task" file / image / PDF directly into Built-in DS chat
  useEffect(() => {
    if (!incomingDsFile) return;
    setChannel('ds');
    if (incomingDsFile.text) {
      setInputText(incomingDsFile.text);
    }
    if (incomingDsFile.files && incomingDsFile.files.length > 0) {
      const normalized = normalizePickedNativeFiles(incomingDsFile.files);
      if (normalized.files.length > 0) {
        setAttachedFiles((prev) => [...prev, ...normalized.files].slice(0, 4));
      }
      if (normalized.images.length > 0) {
        setAttachments((prev) => [...prev, ...normalized.images].slice(0, 6));
      }
    } else if (incomingDsFile.images && incomingDsFile.images.length > 0) {
      setAttachments(
        incomingDsFile.images.slice(0, 6).map((img) => ({
          id: createId('att'),
          name: img.name,
          mimeType: img.mimeType,
          dataUrl: img.dataUrl,
        }))
      );
    }
    onCopyNotice(
      `已通过「${incomingDsFile.fileName || '外部文件'}」打开内置 DS，可直接发送提问`
    );
    onConsumeIncomingDsFile?.();
    window.setTimeout(() => textareaRef.current?.focus(), 120);
  }, [incomingDsFile, onConsumeIncomingDsFile, onCopyNotice]);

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
    setAttachments((prev) => [...prev, ...next].slice(0, 6));
  };

  const handlePickDocuments = async () => {
    if (pickingFiles) return;
    if (isNativeAndroidPlatform()) {
      setPickingFiles(true);
      try {
        const res = await pickNativeChatFiles();
        if (!res.cancelled && res.files.length > 0) {
          const normalized = normalizePickedNativeFiles(res.files);
          if (normalized.files.length > 0) {
            setAttachedFiles((prev) => [...prev, ...normalized.files].slice(0, 4));
          }
          if (normalized.images.length > 0) {
            setAttachments((prev) => [...prev, ...normalized.images].slice(0, 6));
          }
          const totalCount = normalized.files.length + normalized.images.length;
          if (totalCount > 0) {
            onCopyNotice(`已载入 ${totalCount} 个文件，可直接发送给内置 DS`);
          }
        }
      } catch (err) {
        onCopyNotice(`读取文件失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setPickingFiles(false);
      }
      return;
    }
    docInputRef.current?.click();
  };

  const handleWebDocumentsSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setPickingFiles(true);
    try {
      const parsed = await parseWebChatFiles(fileList);
      if (parsed.files.length > 0) {
        setAttachedFiles((prev) => [...prev, ...parsed.files].slice(0, 4));
      }
      if (parsed.images.length > 0) {
        setAttachments((prev) => [...prev, ...parsed.images].slice(0, 6));
      }
      const totalCount = parsed.files.length + parsed.images.length;
      if (totalCount > 0) {
        onCopyNotice(`已载入 ${totalCount} 个文件，可直接发送给内置 DS`);
      }
    } catch (err) {
      onCopyNotice(`解析文件失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPickingFiles(false);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? inputText).trim();
    const hasFiles = channel === 'ds' && attachedFiles.length > 0;
    if ((!text && attachments.length === 0 && !hasFiles) || submitting) return;
    setSubmitting(true);
    const pendingAtts = attachments;
    const pendingFiles = channel === 'ds' ? attachedFiles : [];
    if (!overrideText) setInputText('');
    setAttachments([]);
    if (channel === 'ds') setAttachedFiles([]);
    try {
      if (channel === 'ds') {
        await onSendDs({
          text,
          attachments: pendingAtts,
          files: pendingFiles,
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
                aria-label="打开 DSH 执行记录"
                title="执行记录"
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
                  <span className="m3-gradient-text">DeepSeek</span>
                ) : (
                  <span className="m3-gradient-text is-dsh">电脑版 DSH</span>
                )}
              </h2>
              <p className="m3-chat-welcome-desc">
                {channel === 'ds'
                  ? '查资料、理日程或发图提问，涉及清单改动会先经你确认。'
                  : '直接下达指令远程操控电脑，结果实时回传。'}
              </p>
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
                      {msg.files && msg.files.length > 0 && (
                        <div className="chat-bubble-files">
                          {msg.files.map((file) => (
                            <div key={file.id} className="chat-bubble-file-card">
                              <FileText size={14} className="chat-bubble-file-ico" />
                              <div className="chat-bubble-file-meta">
                                <span className="chat-bubble-file-name">{file.name}</span>
                                <span className="chat-bubble-file-sub">{file.summary}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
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
                          ) : act.includes('校园') || act.includes('学校') || act.includes('教务') || act.includes('岱宗') ? (
                            <GraduationCap size={11} />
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
        {channel === 'ds' && attachedFiles.length > 0 && (
          <div className="chat-file-strip">
            {attachedFiles.map((file) => (
              <div key={file.id} className="chat-file-chip">
                <FileText size={15} className="chat-file-chip-ico" />
                <div className="chat-file-chip-body">
                  <span className="chat-file-chip-name">{file.name}</span>
                  <span className="chat-file-chip-sub">{file.summary}</span>
                </div>
                <button
                  type="button"
                  className="chat-file-chip-remove"
                  onClick={() =>
                    setAttachedFiles((prev) => prev.filter((f) => f.id !== file.id))
                  }
                  aria-label={`移除文件 ${file.name}`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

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
          {channel === 'ds' && (
            <>
              <button
                type="button"
                className="m3-composer-icon"
                onClick={() => void handlePickDocuments()}
                disabled={pickingFiles}
                aria-label="添加文件（PDF / Office / 文本）"
                title="添加文件（PDF / Word / Excel / PPT / 文本）"
              >
                {pickingFiles ? <Loader2 size={18} className="spin" /> : <Paperclip size={18} />}
              </button>
              <input
                ref={docInputRef}
                type="file"
                accept="image/*,.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.log,.xml,.html,.htm"
                multiple
                hidden
                onChange={(e) => {
                  void handleWebDocumentsSelected(e.target.files);
                  e.target.value = '';
                }}
              />
            </>
          )}
          <button
            type="button"
            className="m3-composer-icon"
            onClick={() => fileInputRef.current?.click()}
            aria-label="添加图片"
            title="添加图片"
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
                ? '问点什么、发文件/图片，或直接让我帮你排日程…'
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
              disabled={
                submitting ||
                (!inputText.trim() &&
                  attachments.length === 0 &&
                  !(channel === 'ds' && attachedFiles.length > 0))
              }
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
