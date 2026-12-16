import React, { useEffect, useState } from 'react';

export interface ManualTimeInputProps {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  title?: string;
  'aria-label'?: string;
}

const normalizeInitial = (val?: string): string => {
  if (!val) return '';
  const trimmed = val.trim();
  const match = trimmed.match(/^(\d{2}:\d{2})(?::\d{2})?$/);
  return match ? match[1] : trimmed;
};

/**
 * Shared 24-hour HH:MM direct-typing time input (matching Into-Plane Ops).
 * Auto-inserts the colon as digits are typed, clamps hours to 00-23 and minutes to 00-59,
 * opens the numeric keypad on mobile, and supports both controlled (value/onChange)
 * and uncontrolled FormData (name/defaultValue) forms without browser time-picker popups.
 */
export const ManualTimeInput: React.FC<ManualTimeInputProps> = ({
  value,
  defaultValue,
  onChange,
  name,
  required,
  disabled,
  placeholder = 'HH:MM',
  className,
  title = 'Enter time in 24-hour HH:MM format (00:00–23:59)',
  'aria-label': ariaLabel,
}) => {
  const isControlled = value !== undefined;
  const externalVal = normalizeInitial(isControlled ? value : defaultValue);

  const [localVal, setLocalVal] = useState<string>(externalVal);
  const [isFocused, setIsFocused] = useState(false);

  // Sync when not focused
  useEffect(() => {
    if (!isFocused) {
      setLocalVal(externalVal);
    }
  }, [externalVal, isFocused]);

  // Also sync if controlled value was cleared or set externally while focused (e.g. "Now" button tap)
  useEffect(() => {
    if (!isControlled) return;
    if (
      externalVal !== localVal &&
      (externalVal === '' || (externalVal.length === 5 && localVal.replace(/\D/g, '').length !== 4))
    ) {
      setLocalVal(externalVal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalVal, isControlled]);

  const commit = (next: string) => {
    setLocalVal(next);
    onChange?.(next);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;

    // Support explicit single-digit hour with colon (e.g. "9:30")
    const explicitSingleHour = raw.match(/^(\d):(\d{0,2})$/);
    if (explicitSingleHour) {
      const h = explicitSingleHour[1];
      const m = explicitSingleHour[2];
      if (m.length === 2) {
        const mm = Math.min(59, parseInt(m, 10));
        commit(`0${h}:${String(mm).padStart(2, '0')}`);
        return;
      }
      setLocalVal(`${h}:${m}`);
      return;
    }

    const digits = raw.replace(/\D/g, '').slice(0, 4);
    if (digits.length === 0) {
      setLocalVal('');
      if (!isControlled || externalVal) onChange?.('');
      return;
    }

    if (digits.length === 4) {
      const hh = Math.min(23, parseInt(digits.slice(0, 2), 10));
      const mm = Math.min(59, parseInt(digits.slice(2, 4), 10));
      const validTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      commit(validTime);
      return;
    }

    const formatted = digits.length >= 3 ? `${digits.slice(0, 2)}:${digits.slice(2, 4)}` : digits;
    setLocalVal(formatted);
  };

  const handleBlur = () => {
    setIsFocused(false);
    const trimmed = localVal.trim();
    if (!trimmed) {
      if (!isControlled || externalVal) onChange?.('');
      setLocalVal('');
      return;
    }

    const singleHourMatch = trimmed.match(/^(\d):(\d{2})$/);
    if (singleHourMatch) {
      const hh = Math.min(23, parseInt(singleHourMatch[1], 10));
      const mm = Math.min(59, parseInt(singleHourMatch[2], 10));
      commit(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
      return;
    }

    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 0) {
      if (!isControlled || externalVal) onChange?.('');
      setLocalVal('');
      return;
    }
    if (digits.length === 3) {
      const hh = Math.min(23, parseInt(`0${digits[0]}`, 10));
      const mm = Math.min(59, parseInt(digits.slice(1, 3), 10));
      commit(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
      return;
    }
    if (digits.length === 4) {
      const hh = Math.min(23, parseInt(digits.slice(0, 2), 10));
      const mm = Math.min(59, parseInt(digits.slice(2, 4), 10));
      commit(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
      return;
    }

    // Incomplete 1–2 digits on blur: revert to last valid value
    setLocalVal(isControlled ? externalVal : '');
  };

  return (
    <input
      type="text"
      name={name}
      inputMode="numeric"
      pattern="^([01][0-9]|2[0-3]):[0-5][0-9]$"
      maxLength={5}
      placeholder={placeholder}
      required={required}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      autoComplete="off"
      value={localVal}
      onFocus={(e) => {
        setIsFocused(true);
        e.target.select();
      }}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
};
