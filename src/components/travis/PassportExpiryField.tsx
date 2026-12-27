import * as React from 'react';
import { MONTHS } from '@/lib/passportExpiry';

/**
 * Month + year picker for the passport expiry (stored as YYYY-MM). Two native
 * selects: the platform pickers are the most reliable on iOS.
 */
export function PassportExpiryField({
  value,
  onChange,
  id = 'passport-expiry',
  onlyComplete = false,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  id?: string;
  /** Autosave callers: emit only a full month + year, or null when both are cleared (never a half-picked date). */
  onlyComplete?: boolean;
}) {
  const [month, setMonth] = React.useState(value ? value.slice(5, 7) : '');
  const [year, setYear] = React.useState(value ? value.slice(0, 4) : '');
  React.useEffect(() => {
    setMonth(value ? value.slice(5, 7) : '');
    setYear(value ? value.slice(0, 4) : '');
  }, [value]);

  const now = new Date().getFullYear();
  // Passports last up to 10 years: this year onward. A saved past year stays
  // listed so the field still shows it.
  const years = Array.from({ length: 11 }, (_, i) => String(now + i));
  if (year && Number(year) < now) years.unshift(year);

  const emit = (m: string, y: string) => {
    if (onlyComplete && !!m !== !!y) return;
    onChange(m && y ? `${y}-${m}` : null);
  };
  const style: React.CSSProperties = {
    flex: 1,
    background: 'var(--bg-inset)',
    color: 'var(--ink)',
    border: '1px solid var(--hair)',
    borderRadius: 6,
    padding: '10px 12px',
    fontSize: 15,
    appearance: 'auto',
  };

  return (
    <div className="flex font-travis" style={{ gap: 8 }}>
      <select
        id={id}
        aria-label="Expiry month"
        value={month}
        onChange={(e) => {
          setMonth(e.target.value);
          emit(e.target.value, year);
        }}
        style={style}
      >
        <option value="">Month</option>
        {MONTHS.map((m, i) => (
          <option key={m} value={String(i + 1).padStart(2, '0')}>
            {m}
          </option>
        ))}
      </select>
      <select
        aria-label="Expiry year"
        value={year}
        onChange={(e) => {
          setYear(e.target.value);
          emit(month, e.target.value);
        }}
        style={style}
      >
        <option value="">Year</option>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Field + Save button that writes straight to the profile. */
export function PassportExpiryEditor({
  initial,
  onSave,
  saveLabel = 'Save',
}: {
  initial: string | null;
  onSave: (v: string | null) => Promise<void>;
  saveLabel?: string;
}) {
  const [v, setV] = React.useState<string | null>(initial);
  const [state, setState] = React.useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  React.useEffect(() => setV(initial), [initial]);
  const dirty = v !== initial;

  return (
    <div className="flex flex-col" style={{ gap: 8 }}>
      <PassportExpiryField value={v} onChange={(x) => { setV(x); setState('idle'); }} />
      <div className="flex items-center" style={{ gap: 10 }}>
        <button
          type="button"
          disabled={!dirty || !v || state === 'saving'}
          onClick={async () => {
            setState('saving');
            try {
              await onSave(v);
              setState('saved');
            } catch {
              setState('error');
            }
          }}
          className="font-travis-mono uppercase"
          style={{
            padding: '8px 14px',
            fontSize: 11,
            letterSpacing: '0.12em',
            borderRadius: 4,
            border: '1px solid var(--hair-strong)',
            background: dirty && v ? 'var(--ink)' : 'transparent',
            color: dirty && v ? 'var(--bg)' : 'var(--ink-4)',
            cursor: dirty && v ? 'pointer' : 'default',
          }}
        >
          {state === 'saving' ? 'Saving…' : saveLabel}
        </button>
        {state === 'saved' && !dirty && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Saved</span>}
        {state === 'error' && <span style={{ fontSize: 12, color: 'var(--signal-warn, #f59e0b)' }}>Couldn't save. Try again.</span>}
      </div>
    </div>
  );
}
