import {
  Columns2,
  History,
  KeyRound,
  LayoutList,
  Repeat,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  WandSparkles
} from 'lucide-react';

export function buildDeskPaletteCommands({
  generationActionDisabled,
  handleGenerateAction,
  optimizingPrompt,
  optimizeCurrentPrompt,
  reversingPrompt,
  referenceFiles,
  selectedCanvasNode,
  handleReversePromptFromReference,
  compareBeforeUrl,
  results,
  openCompareForResult,
  workspaceFlowMode,
  switchWorkflowMode,
  onOpenWorkspace,
  onOpenSettings,
  skipSingleConfirm,
  setSkipSingleConfirm,
  activeGenerationQueueItems,
  clearCompletedQueueTasks,
  autoTune,
  t
}) {
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  return [
    {
      id: 'cmd-generate',
      label: t('commandPalette.actionGenerate', '立即执行生成'),
      hint: t('commandPalette.hintGenerate', '使用当前提示词与参数开始生图'),
      group: t('commandPalette.groupActions', '操作'),
      shortcut: isMac ? '⌘↵' : 'Ctrl+Enter',
      icon: Sparkles,
      disabled: generationActionDisabled,
      run: () => handleGenerateAction()
    },
    {
      id: 'cmd-optimize',
      label: t('commandPalette.actionOptimize', 'AI 优化当前提示词'),
      hint: t('commandPalette.hintOptimize', '补全主体、光影、镜头与细节层次'),
      group: t('commandPalette.groupActions', '操作'),
      icon: WandSparkles,
      disabled: optimizingPrompt,
      run: () => optimizeCurrentPrompt()
    },
    {
      id: 'cmd-reverse',
      label: t('commandPalette.actionReversePrompt', '从参考图反推提示词'),
      hint: t('commandPalette.hintReversePrompt', '使用多模态视觉识别生成可编辑提示词'),
      group: t('commandPalette.groupActions', '操作'),
      icon: ScanSearch,
      disabled: reversingPrompt || (!referenceFiles.length && !selectedCanvasNode?.url),
      run: () => handleReversePromptFromReference()
    },
    {
      id: 'cmd-compare',
      label: t('commandPalette.actionCompare', '打开前后 A/B 对比视图'),
      hint: t('commandPalette.hintCompare', '拖拽滑块对比原图与最新生成图'),
      group: t('commandPalette.groupActions', '操作'),
      icon: Columns2,
      disabled: !compareBeforeUrl || !results.length,
      run: () => openCompareForResult(results[results.length - 1], results.length - 1)
    },
    {
      id: 'cmd-toggle-flow',
      label: t('commandPalette.actionToggleFlow', '切换单图 / 自由画布视图'),
      hint: t('commandPalette.hintToggleFlow', '当前为快捷切换视图流'),
      group: t('commandPalette.groupNavigation', '导航'),
      shortcut: isMac ? '⌘⇧L' : 'Ctrl+Shift+L',
      icon: LayoutList,
      run: () => switchWorkflowMode(workspaceFlowMode === 'single' ? 'canvas' : 'single')
    },
    {
      id: 'cmd-history',
      label: t('commandPalette.actionOpenHistory', '打开历史图库'),
      group: t('commandPalette.groupNavigation', '导航'),
      icon: History,
      run: () => onOpenWorkspace?.('history')
    },
    {
      id: 'cmd-inspiration',
      label: t('commandPalette.actionOpenInspiration', '打开灵感广场'),
      group: t('commandPalette.groupNavigation', '导航'),
      icon: Sparkles,
      run: () => onOpenWorkspace?.('inspiration')
    },
    {
      id: 'cmd-settings',
      label: t('commandPalette.actionOpenSettings', '打开供应商与连接设置'),
      group: t('commandPalette.groupSettings', '设置'),
      icon: KeyRound,
      run: () => onOpenSettings?.()
    },
    {
      id: 'cmd-skip-confirm',
      label: t('commandPalette.actionToggleSkipConfirm', '切换：单次生成免逐次确认弹窗'),
      hint: skipSingleConfirm ? t('commandPalette.stateOn', '已开启') : t('commandPalette.stateOff', '已关闭'),
      group: t('commandPalette.groupSettings', '设置'),
      icon: SlidersHorizontal,
      run: () => setSkipSingleConfirm((value) => !value)
    },
    {
      id: 'cmd-clear-queue',
      label: t('commandPalette.actionClearCompleted', '清理已结束队列任务'),
      hint: t('commandPalette.hintClearCompleted', '仅移除已完成、已取消或失败项'),
      group: t('commandPalette.groupActions', '操作'),
      icon: Trash2,
      disabled: !activeGenerationQueueItems.some((item) => item.status !== 'queued' && item.status !== 'running'),
      run: () => clearCompletedQueueTasks()
    },
    {
      id: 'cmd-critique-result',
      label: t('commandPalette.actionCritiqueResult', 'AI 审片调优最新结果'),
      hint: t('commandPalette.hintCritiqueResult', '对最新生成图评分并给出优化提示词'),
      group: t('commandPalette.groupActions', '操作'),
      icon: Sparkles,
      disabled: !results?.length || Boolean(autoTune?.isCritiquing) || Boolean(autoTune?.platformBlocked),
      run: () => autoTune?.critiqueResult?.(results[results.length - 1], results.length - 1)
    },
    {
      id: 'cmd-toggle-continuous',
      label: t('commandPalette.actionToggleContinuous', '切换连续工作模式'),
      hint: t('commandPalette.hintToggleContinuous', '单次生成与连续多轮生成之间快速切换'),
      group: t('commandPalette.groupSettings', '设置'),
      icon: Repeat,
      disabled: Boolean(autoTune?.videoBlocked),
      run: () => autoTune?.setMode?.(autoTune?.mode === 'continuous' ? 'off' : 'continuous')
    }
  ];
}
