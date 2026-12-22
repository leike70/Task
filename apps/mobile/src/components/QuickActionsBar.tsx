import { Calendar, FileText, Mail, Plus, Radar, Sparkles, Terminal } from 'lucide-react';
import type { QuickAction } from '@shixiang/shared';

interface QuickActionsBarProps {
  actions: QuickAction[];
  onRunAction: (action: QuickAction) => void;
  onAddAction: () => void;
}

function ActionIcon({ icon }: { icon: QuickAction['icon'] }) {
  switch (icon) {
    case 'radar':
      return <Radar size={17} />;
    case 'file':
      return <FileText size={17} />;
    case 'terminal':
      return <Terminal size={17} />;
    case 'calendar':
      return <Calendar size={17} />;
    case 'mail':
      return <Mail size={17} />;
    default:
      return <Sparkles size={17} />;
  }
}

export function QuickActionsBar({ actions, onRunAction, onAddAction }: QuickActionsBarProps) {
  return (
    <section aria-label="一键派单给电脑版 DSH">
      <div className="m3-quick-grid">
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            className="m3-quick-tile"
            onClick={() => onRunAction(action)}
          >
            <span className="m3-tonal-icon tone-blue">
              <ActionIcon icon={action.icon} />
            </span>
            <div className="m3-quick-tile-copy">
              <div className="m3-quick-tile-title">{action.title}</div>
              {action.subtitle && <div className="m3-quick-tile-sub">{action.subtitle}</div>}
            </div>
          </button>
        ))}

        <button type="button" className="m3-quick-tile dashed" onClick={onAddAction}>
          <span className="m3-tonal-icon tone-neutral">
            <Plus size={17} />
          </span>
          <div className="m3-quick-tile-copy">
            <div className="m3-quick-tile-title">新增快捷指令</div>
            <div className="m3-quick-tile-sub">自定义 DSH 技能</div>
          </div>
        </button>
      </div>
    </section>
  );
}
