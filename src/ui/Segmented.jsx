import React from 'react';

function cx(...values) {
  return values.filter(Boolean).join(' ');
}

/**
 * Pill segmented control aligned with Glisse / iOS 27 Liquid Glass semantics.
 */
export function Segmented({
  options = [],
  value,
  onChange,
  ariaLabel = '',
  className = '',
  size = 'md'
}) {
  return (
    <div
      className={cx('iasSegmented', size !== 'md' && `iasSegmented-${size}`, className)}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const active = option.value === value;
        const Icon = option.icon || null;
        return (
          <button
            key={option.value}
            type="button"
            className={cx('iasSegmentedItem', active && 'active', option.className)}
            aria-pressed={active}
            disabled={option.disabled}
            onClick={() => onChange?.(option.value)}
          >
            {Icon ? <Icon size={14} aria-hidden="true" /> : null}
            <span>{option.label}</span>
            {option.count !== undefined && option.count !== null ? <em>{option.count}</em> : null}
          </button>
        );
      })}
    </div>
  );
}
