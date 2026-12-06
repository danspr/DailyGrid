import React, { useEffect, useState } from 'react';

interface FormattedNumberInputProps {
  value: string;
  onChange: (rawNumericString: string) => void;
  placeholder?: string;
  required?: boolean;
  min?: number;
  className?: string;
  id?: string;
  ariaLabel?: string;
}

function formatWithCommas(raw: string): string {
  if (!raw) return '';
  const [intPart, decPart] = raw.split('.');
  const cleanInt = intPart.replace(/[^\d]/g, '');
  if (!cleanInt && decPart === undefined) return '';
  const formattedInt = cleanInt ? Number(cleanInt).toLocaleString('en-US') : '0';
  if (decPart !== undefined) {
    return `${formattedInt}.${decPart}`;
  }
  return formattedInt;
}

function sanitizeRawNumeric(input: string): string {
  // Strip commas and invalid characters, keep at most one decimal point and 2 decimal digits
  const stripped = input.replace(/,/g, '').replace(/[^\d.]/g, '');
  const firstDot = stripped.indexOf('.');
  if (firstDot === -1) return stripped;
  const intPart = stripped.slice(0, firstDot);
  const decPart = stripped.slice(firstDot + 1).replace(/\./g, '').slice(0, 2);
  return `${intPart}.${decPart}`;
}

export const FormattedNumberInput: React.FC<FormattedNumberInputProps> = ({
  value,
  onChange,
  placeholder,
  required,
  className = '',
  id,
  ariaLabel,
}) => {
  const [display, setDisplay] = useState(() => formatWithCommas(value));

  useEffect(() => {
    const currentRaw = sanitizeRawNumeric(display);
    if (currentRaw !== value) {
      setDisplay(formatWithCommas(value));
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = sanitizeRawNumeric(e.target.value);
    setDisplay(formatWithCommas(raw));
    onChange(raw);
  };

  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      required={required}
      aria-label={ariaLabel}
      value={display}
      onChange={handleChange}
      placeholder={placeholder}
      className={className}
    />
  );
};
