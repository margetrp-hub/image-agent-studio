import { ImageIcon, LayoutList, Network, Sparkles, SquarePen, Video } from 'lucide-react';

export function WorkbenchModeSwitch({ activeWorkspace, onChange, t }) {
  const items = [
    { value: 'image', label: t('workspace.image', '图片创作'), icon: ImageIcon },
    { value: 'video', label: t('workspace.video', '视频创作'), icon: Video }
  ];

  return (
    <div className="workbenchModeSwitch" role="group" aria-label={t('workspace.creationType', '创作类型')}>
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeWorkspace === item.value;
        return (
          <button
            key={item.value}
            type="button"
            className={active ? 'active' : ''}
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(item.value);
            }}
          >
            <Icon size={15} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function WorkflowModeSwitch({ activeMode, onChange, t }) {
  const items = [
    { value: 'single', label: t('workspace.quickGeneration', '快速生成'), shortcut: 'Alt+1', icon: Sparkles },
    {
      value: 'canvas',
      label: t('workspace.creativeWorkflow', '创作工作流'),
      ariaLabel: t('workspace.creativeWorkflowAria', '创作工作流（无限画布）'),
      shortcut: 'Alt+2',
      icon: SquarePen
    }
  ];

  return (
    <div className="workbenchModeSwitch workflowModeSwitch" role="group" aria-label={t('workspace.workflowMode', '创作模式')}>
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeMode === item.value;
        return (
          <button
            key={item.value}
            type="button"
            className={active ? 'active' : ''}
            aria-label={item.ariaLabel || item.label}
            aria-pressed={active}
            title={`${item.ariaLabel || item.label} (${item.shortcut})`}
            onClick={() => {
              if (!active) onChange(item.value);
            }}
          >
            <Icon size={15} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function WorkflowViewSwitch({ activeView, onChange, t }) {
  const items = [
    { value: 'board', label: t('workspace.storyboardView', '分镜'), icon: LayoutList },
    { value: 'canvas', label: t('workspace.canvasView', '画布'), icon: Network }
  ];

  return (
    <div className="workflowViewSwitch" role="group" aria-label={t('workspace.workflowView', '工作流视图')}>
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeView === item.value;
        return (
          <button
            key={item.value}
            type="button"
            className={active ? 'active' : ''}
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(item.value);
            }}
          >
            <Icon size={14} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
