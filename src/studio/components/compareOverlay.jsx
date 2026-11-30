import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Columns2, Download, MoveHorizontal, RotateCcw, SplitSquareHorizontal, X } from 'lucide-react';
import { bindDialogFocusTrap } from '../util/focusTrap.js';
import '../../styles/studio.compare-overlay.css';

export function CompareOverlay({
  open,
  beforeUrl = '',
  afterUrl = '',
  beforeLabel = '',
  afterLabel = '',
  onClose,
  onDownloadAfter,
  t = (key, fallback) => fallback || key
}) {
  const [mode, setMode] = useState('split');
  const [position, setPosition] = useState(50);
  const [showingBefore, setShowingBefore] = useState(false);
  const dialogRef = useRef(null);
  const stageRef = useRef(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setPosition(50);
    setShowingBefore(false);
  }, [open, beforeUrl, afterUrl]);

  useEffect(() => {
    if (!open || !beforeUrl || !afterUrl) return undefined;
    const unbindTrap = bindDialogFocusTrap(dialogRef.current, {
      onEscape: (event) => {
        event.preventDefault();
        onClose?.();
      }
    });
    const onKeyDown = (event) => {
      if (event.key === 'ArrowLeft') {
        setPosition((current) => Math.max(0, current - 4));
      } else if (event.key === 'ArrowRight') {
        setPosition((current) => Math.min(100, current + 4));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unbindTrap?.();
    };
  }, [open, beforeUrl, afterUrl, onClose]);

  const updateFromClientX = useCallback((clientX) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return;
    const ratio = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.round(Math.max(0, Math.min(100, ratio)) * 10) / 10);
  }, []);

  useEffect(() => {
    const onPointerMove = (event) => {
      if (!draggingRef.current) return;
      updateFromClientX(event.clientX);
    };
    const onPointerUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [updateFromClientX]);

  if (!open || !beforeUrl || !afterUrl) return null;

  const beforeText = beforeLabel || t('compare.beforeLabel', '原图 / 参考图');
  const afterText = afterLabel || t('compare.afterLabel', '生成结果');

  return (
    <div
      className="compareOverlayBackdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="compareOverlayDialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('compare.title', '前后对比')}
      >
        <header className="compareOverlayHead">
          <div className="compareOverlayTitle">
            <strong>{t('compare.title', '前后对比')}</strong>
            <span>{beforeText} vs {afterText}</span>
          </div>
          <div className="compareOverlayModes" role="tablist" aria-label={t('compare.viewMode', '对比模式')}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'split'}
              className={mode === 'split' ? 'active' : ''}
              onClick={() => setMode('split')}
            >
              <SplitSquareHorizontal size={14} />
              <span>{t('compare.modeSplit', '滑块对比')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'side'}
              className={mode === 'side' ? 'active' : ''}
              onClick={() => setMode('side')}
            >
              <Columns2 size={14} />
              <span>{t('compare.modeSide', '并排对照')}</span>
            </button>
          </div>
          <div className="compareOverlayActions">
            {mode === 'split' ? (
              <button
                type="button"
                className="compareOverlayAction"
                onClick={() => setPosition(50)}
                title={t('compare.resetSplit', '重置中线')}
              >
                <RotateCcw size={14} />
                <span>{Math.round(position)}%</span>
              </button>
            ) : null}
            <button
              type="button"
              className={`compareOverlayAction ${showingBefore ? 'active' : ''}`}
              onPointerDown={() => setShowingBefore(true)}
              onPointerUp={() => setShowingBefore(false)}
              onPointerLeave={() => setShowingBefore(false)}
              onClick={() => setShowingBefore((current) => !current)}
            >
              <span>{showingBefore ? beforeText : t('compare.holdBefore', '切换原图')}</span>
            </button>
            {onDownloadAfter ? (
              <button
                type="button"
                className="compareOverlayAction primary"
                onClick={onDownloadAfter}
              >
                <Download size={14} />
                <span>{t('canvas.download', '下载')}</span>
              </button>
            ) : null}
            <button
              type="button"
              className="compareOverlayClose"
              onClick={() => onClose?.()}
              aria-label={t('settings.close', '关闭')}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {mode === 'side' ? (
          <div className="compareSideGrid">
            <figure>
              <figcaption>{beforeText}</figcaption>
              <img src={beforeUrl} alt={beforeText} />
            </figure>
            <figure>
              <figcaption>{afterText}</figcaption>
              <img src={afterUrl} alt={afterText} />
            </figure>
          </div>
        ) : (
          <div className="compareSplitBody">
            <div
              ref={stageRef}
              className="compareSplitStage"
              onPointerDown={(event) => {
                draggingRef.current = true;
                updateFromClientX(event.clientX);
              }}
            >
              <img src={afterUrl} alt={afterText} className="compareBaseImage" draggable={false} />
              <div
                className="compareBeforeLayer"
                style={{ clipPath: `inset(0 ${showingBefore ? 0 : 100 - position}% 0 0)` }}
              >
                <img src={beforeUrl} alt={beforeText} className="compareOverlayImage" draggable={false} />
              </div>
              {!showingBefore ? (
                <div className="compareDivider" style={{ left: `${position}%` }}>
                  <span className="compareDividerHandle" aria-hidden="true">
                    <MoveHorizontal size={14} />
                  </span>
                </div>
              ) : null}
              <span className="compareCornerBadge left">{beforeText}</span>
              <span className="compareCornerBadge right">{afterText}</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={position}
              onChange={(event) => setPosition(Number(event.target.value))}
              aria-label={t('compare.sliderLabel', '对比滑块位置')}
              className="compareRangeInput"
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default CompareOverlay;
