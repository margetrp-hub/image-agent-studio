import React, { forwardRef } from 'react';
import { Search, X } from 'lucide-react';

function cx(...values) {
  return values.filter(Boolean).join(' ');
}

/**
 * Unified glass pill search field with embedded borderless input and clear trigger.
 * Focus ring is owned solely by the outer wrapper (:focus-within) to avoid double boxes.
 */
export const SearchField = forwardRef(function SearchField(
  {
    value = '',
    onChange,
    onClear,
    placeholder = '',
    ariaLabel = '',
    clearLabel = '清空',
    className = '',
    inputClassName = '',
    iconSize = 15,
    ...inputProps
  },
  ref
) {
  const hasValue = String(value || '').length > 0;
  return (
    <div className={cx('iasSearchField', className)}>
      <Search size={iconSize} aria-hidden="true" className="iasSearchIcon" />
      <input
        ref={ref}
        type="search"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        className={cx('iasEmbeddedInput', inputClassName)}
        {...inputProps}
      />
      {hasValue && onClear ? (
        <button
          type="button"
          className="iasSearchClear"
          onClick={onClear}
          aria-label={clearLabel}
          title={clearLabel}
        >
          <X size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
});
