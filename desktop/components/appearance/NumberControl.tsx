import React, { useEffect, useRef, useState } from "react";
export default function NumberControl({
  name,
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  name: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  min: number;
  max: number;
  step?: number;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const focused = useRef(false);
  const published = useRef(value);
  useEffect(() => {
    if (!focused.current || value !== published.current)
      setText(value === undefined ? "" : String(value));
    published.current = value;
  }, [value]);
  return (
    <label className="ve-field">
      <span>{name}</span>
      <input
        aria-label={name}
        type="number"
        min={min}
        max={max}
        step={step}
        value={text}
        placeholder="原样"
        onFocus={() => {
          focused.current = true;
        }}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (next === "") {
            published.current = undefined;
            onChange(undefined);
            return;
          }
          const n = Number(next);
          if (Number.isFinite(n) && n >= min && n <= max) {
            published.current = n;
            onChange(n);
          }
        }}
        onBlur={() => {
          focused.current = false;
          if (text === "") {
            onChange(undefined);
            return;
          }
          const n = Number(text);
          if (!Number.isFinite(n)) {
            setText(value === undefined ? "" : String(value));
            return;
          }
          const valid = Math.max(min, Math.min(max, n));
          setText(String(valid));
          onChange(valid);
        }}
      />
    </label>
  );
}
