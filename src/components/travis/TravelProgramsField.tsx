import * as React from 'react';
import { PROGRAMS, type TravelPrograms } from '@/lib/travelPrograms';
import { PassportExpiryField } from './PassportExpiryField';

/** Checkbox per program; when checked, an optional expiry month/year. */
export function TravelProgramsField({ value, onChange }: { value: TravelPrograms; onChange: (v: TravelPrograms) => void }) {
  return (
    <div className="flex flex-col" style={{ gap: 10 }}>
      {PROGRAMS.map((p) => {
        const on = !!value[p.key];
        return (
          <div
            key={p.key}
            style={{ border: '1px solid var(--hair-strong)', borderRadius: 6, padding: '10px 12px', background: on ? 'var(--bg-inset)' : 'transparent' }}
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => {
                const next = { ...value };
                if (on) delete next[p.key];
                else next[p.key] = { expires: null };
                onChange(next);
              }}
              className="w-full flex items-center bg-transparent cursor-pointer text-left"
              style={{ gap: 10, color: 'var(--ink)', padding: 0, border: 0 }}
            >
              <span
                aria-hidden
                style={{
                  width: 16, height: 16, borderRadius: 3, flexShrink: 0,
                  border: `1px solid ${on ? 'var(--ink)' : 'var(--hair-strong)'}`,
                  background: on ? 'var(--ink)' : 'transparent',
                  color: 'var(--bg)', fontSize: 12, lineHeight: '14px', textAlign: 'center',
                }}
              >
                {on ? '✓' : ''}
              </span>
              <span style={{ fontSize: 15 }}>{p.label}</span>
              {p.note && <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{p.note}</span>}
            </button>
            {on && !p.noExpiry && (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 6 }}>Expires (optional)</div>
                <PassportExpiryField
                  id={`program-${p.key}-expiry`}
                  value={value[p.key]?.expires ?? null}
                  onChange={(v) => onChange({ ...value, [p.key]: { expires: v } })}
                />
              </div>
            )}
          </div>
        );
      })}
      <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: 0 }}>
        No member numbers. Travis uses these for customs and security tips, and reminds you before they expire.
      </p>
    </div>
  );
}
