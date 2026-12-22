import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Laptop,
  Loader2,
  Square,
  Wifi,
  XCircle,
} from 'lucide-react';
import type { BridgeHeartbeat, DispatchRecord, QuickAction } from '@shixiang/shared';
import { QuickActionsBar } from './QuickActionsBar';
import { SheetDialog } from './SheetDialog';

interface DispatchCenterSheetProps {
  open: boolean;
  onClose: () => void;
  dispatches: DispatchRecord[];
  quickActions: QuickAction[];
  bridgeStatus: BridgeHeartbeat | null;
  directTunnelActive: boolean;
  onRunQuickAction: (action: QuickAction) => void;
  onCancelDispatch: (dispatchId: string) => void;
  onOpenSettingsActions: () => void;
  onCopyText: (text: string, label: string) => void;
}

function StatusBadge({ status }: { status: DispatchRecord['status'] }) {
  switch (status) {
    case 'completed':
      return (
        <span className="m3-badge green">
          <CheckCircle2 size={12} />
          已完成
        </span>
      );
    case 'failed':
      return (
        <span className="m3-badge urgent">
          <XCircle size={12} />
          失败
        </span>
      );
    case 'cancelled':
      return (
        <span className="m3-badge neutral">
          <Square size={10} fill="currentColor" />
          已终止
        </span>
      );
    case 'running':
    case 'claimed':
      return (
        <span className="m3-badge primary">
          <Loader2 size={12} className="spin" />
          执行中
        </span>
      );
    default:
      return (
        <span className="m3-badge amber">
          <Clock size={12} />
          排队中
        </span>
      );
  }
}

export function DispatchCenterSheet({
  open,
  onClose,
  dispatches,
  quickActions,
  bridgeStatus,
  directTunnelActive,
  onRunQuickAction,
  onCancelDispatch,
  onOpenSettingsActions,
  onCopyText,
}: DispatchCenterSheetProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const isOnline = Boolean(bridgeStatus?.online);

  return (
    <SheetDialog open={open} onClose={onClose} title="电脑版 DSH">
      <div className="m3-sheet-stack">
        {/* Live Connection Hero Card */}
        <div className={`m3-dsh-hero ${isOnline ? 'online' : ''}`}>
          <div className="m3-dsh-hero-icon">
            {directTunnelActive && isOnline ? <Wifi size={20} /> : <Laptop size={20} />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="m3-dsh-hero-title">
              {isOnline
                ? directTunnelActive
                  ? '直连在线 · 实时无冷却'
                  : `${bridgeStatus?.hostname ?? 'Windows 电脑'} 云端在线`
                : '电脑桥接当前离线'}
            </div>
            <div className="m3-dsh-hero-sub">
              {bridgeStatus?.busy
                ? `正在执行：${bridgeStatus.currentDispatchTitle || '任务'}`
                : isOnline
                  ? '可随时派单处理文件、脚本与网络核查'
                  : '新派单会自动排队，电脑启动桥接后立即执行'}
            </div>
          </div>
          {bridgeStatus?.busy && bridgeStatus.currentDispatchId ? (
            <button
              type="button"
              className="m3-btn-stop-inline"
              onClick={() => onCancelDispatch(bridgeStatus.currentDispatchId!)}
            >
              <Square size={11} fill="currentColor" />
              终止
            </button>
          ) : (
            <span
              className={`bridge-dot ${bridgeStatus?.busy ? 'busy' : isOnline ? 'online' : ''}`}
            />
          )}
        </div>

        {/* Quick DSH Actions */}
        <div className="m3-sub-block">
          <div className="m3-group-caption">一键快捷指令</div>
          <QuickActionsBar
            actions={quickActions}
            onRunAction={onRunQuickAction}
            onAddAction={onOpenSettingsActions}
          />
        </div>

        {/* Dispatch History with Clean Accordion Expansion */}
        <div className="m3-sub-block">
          <div className="m3-group-caption">最近执行（{dispatches.length}）</div>
          {dispatches.length === 0 ? (
            <div className="m3-quiet-card" style={{ textAlign: 'center', padding: '26px 16px' }}>
              <Laptop size={24} style={{ color: 'var(--text-tertiary)', marginBottom: 8 }} />
              <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--text-primary)' }}>
                暂无派单记录
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>
                点上方快捷指令，或在事项详情页点「交给 DSH」即可开始。
              </div>
            </div>
          ) : (
            <div className="m3-card-list">
              {dispatches.map((dsp) => {
                const isActive =
                  dsp.status === 'queued' || dsp.status === 'claimed' || dsp.status === 'running';
                const isExpanded =
                  expandedId === dsp.id || isActive || dsp.status === 'failed';
                return (
                  <div key={dsp.id} className="m3-dispatch-card">
                    <button
                      type="button"
                      className="m3-dispatch-toggle"
                      onClick={() => setExpandedId(isExpanded ? null : dsp.id)}
                    >
                      <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                        <div className="m3-dispatch-title-text">{dsp.title}</div>
                        <div className="m3-dispatch-time-text">
                          {new Date(dsp.createdAt).toLocaleString('zh-CN')}
                        </div>
                      </div>
                      <StatusBadge status={dsp.status} />
                      {isExpanded ? (
                        <ChevronUp size={16} className="m3-chevron" />
                      ) : (
                        <ChevronDown size={16} className="m3-chevron" />
                      )}
                    </button>

                    {!isExpanded && dsp.result?.summary && (
                      <div className="m3-dispatch-preview">{dsp.result.summary}</div>
                    )}

                    {isExpanded && (
                      <div className="m3-dispatch-expanded">
                        {dsp.progressMessage && dsp.status !== 'completed' && (
                          <div className="m3-dispatch-sub">{dsp.progressMessage}</div>
                        )}
                        {isActive && (
                          <div className="m3-dispatch-foot" style={{ marginTop: 4 }}>
                            <button
                              type="button"
                              className="m3-btn-stop-inline"
                              onClick={() => onCancelDispatch(dsp.id)}
                            >
                              <Square size={11} fill="currentColor" />
                              终止任务
                            </button>
                          </div>
                        )}
                        {dsp.result?.summary && (
                          <div className="m3-dispatch-summary">{dsp.result.summary}</div>
                        )}
                        {dsp.error && dsp.status !== 'cancelled' && (
                          <div className="m3-inline-feedback err">{dsp.error}</div>
                        )}
                        {dsp.result?.extractedChanges &&
                          dsp.result.extractedChanges.length > 0 && (
                            <div className="m3-badge green" style={{ alignSelf: 'flex-start' }}>
                              已自动同步 {dsp.result.extractedChanges.length} 条事项至首页
                            </div>
                          )}
                        {dsp.result?.artifacts?.map((art, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className="m3-artifact-card"
                            style={{ textAlign: 'left', width: '100%' }}
                            onClick={() => onCopyText(art.path, art.label)}
                          >
                            <span className="m3-artifact-title">{art.label}</span>
                            <span className="mono m3-artifact-path">{art.path}</span>
                          </button>
                        ))}
                        {dsp.sessionId && (
                          <div className="m3-dispatch-foot">
                            <button
                              type="button"
                              className="m3-tonal-chip"
                              onClick={() =>
                                onCopyText(`dsh tui --resume ${dsp.sessionId}`, 'DSH 续聊命令')
                              }
                            >
                              <Copy size={12} />
                              复制电脑续聊命令
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </SheetDialog>
  );
}
