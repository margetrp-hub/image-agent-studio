import React, { forwardRef } from 'react';

function cx(...values) {
  return values.filter(Boolean).join(' ');
}

/**
 * Shared Select primitive wrapping a real native <select> so browser autofill,
 * form integration, accessibility, and CSS base-select / picker popovers work seamlessly.
 * Use variant="embedded" inside outer pill wrappers (e.g. category filter / param shelf)
 * to eliminate double borders and focus-ring nesting.
 */
export const Select = forwardRef(function Select(
  {
    variant = 'default',
    size = 'md',
    leadingIcon = null,
    className = '',
    selectClassName = '',
    children,
    ...selectProps
  },
  ref
) {
  if (variant === 'embedded') {
    return (
      <select
        ref={ref}
        className={cx('iasSelect', 'iasEmbeddedSelect', size !== 'md' && `iasSelect-${size}`, className, selectClassName)}
        {...selectProps}
      >
        {children}
      </select>
    );
  }

  if (leadingIcon) {
    return (
      <span className={cx('iasSelectField', 'hasLeadingIcon', size !== 'md' && `iasSelectField-${size}`, className)}>
        <span className="iasSelectLeadingIcon" aria-hidden="true">{leadingIcon}</span>
        <select
          ref={ref}
          className={cx('iasSelect', 'iasEmbeddedSelect', selectClassName)}
          {...selectProps}
        >
          {children}
        </select>
      </span>
    );
  }

  return (
    <select
      ref={ref}
      className={cx('iasSelect', 'iasSelectStandalone', size !== 'md' && `iasSelect-${size}`, className, selectClassName)}
      {...selectProps}
    >
      {children}
    </select>
  );
});
