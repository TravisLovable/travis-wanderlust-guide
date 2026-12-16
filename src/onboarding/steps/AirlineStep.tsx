// Step 7 — Step 05 Airline (Checkpoint C).
//
// Up to 3 preferred carriers (search-to-add multi-select). The search input
// and its dropdown results are the MultiSelectField's own — unchanged, that's
// a genuinely different moment (browsing/picking a candidate). The instant an
// airline is picked, though, it leaves the compact-chip system entirely and
// becomes a full-width AirlineCard in the list below (hideSelectedChips on
// MultiSelectField suppresses its own built-in "selected as chips" block,
// since these cards replace that). One card per selected airline, in
// selection order — not two disconnected pieces (a small chip + a separately-
// labeled section) like the previous iteration had. PRIMARY goes to
// whichever card is in position 0; dragging a card to the top by its handle
// is a deliberate choice. Reordering (Framer Motion's Reorder.Group/Item,
// as="div" since this file has no ul/li elsewhere) drags the underlying
// selected-airlines array itself, so position 0 is the single source of
// truth for both what's saved and what's PRIMARY. The drag handle uses
// dragListener={false} + useDragControls(), started only from the handle's
// onPointerDown, so dragging never conflicts with the remove button.
//
// No loyalty-status picker: nothing in Travis uses status today, so
// onboarding doesn't ask for it (copy only describes what's built).
//
// Optional — Continue stays enabled with nothing selected,
// unlike Identity.

import { AnimatePresence, Reorder, useDragControls, type DragControls } from 'framer-motion';
import { useOnboarding } from '@/onboarding/OnboardingProvider';
import { Field, MultiSelectField, type SelectOption } from './fields';
import { AIRLINES } from '@/onboarding/airlines';

const MAX = 3;

// Matches Home.tsx's `reveal` (duration 0.28, ease [0.22,1,0.36,1]).
const reveal = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: 'auto' as const },
  exit: { opacity: 0, height: 0 },
  transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const },
};

const AIRLINE_OPTIONS: SelectOption[] = AIRLINES.map((a) => ({
  value: a.code,
  label: a.name,
  hint: a.code,
}));

/** Grip glyph; drag only starts from here, via the passed-in DragControls. */
function DragHandle({ controls }: { controls: DragControls }) {
  return (
    <span
      onPointerDown={(e) => controls.start(e)}
      aria-hidden="true"
      className="font-travis-mono"
      style={{
        color: 'var(--ink-4)',
        fontSize: 15,
        lineHeight: 1,
        cursor: 'grab',
        touchAction: 'none',
        padding: 4,
      }}
    >
      ⠿
    </span>
  );
}

function PrimaryTag() {
  return (
    <span
      className="font-travis-mono"
      style={{
        fontSize: 9,
        letterSpacing: '0.1em',
        color: 'var(--ink-4)',
        border: '1px solid var(--hair-strong)',
        borderRadius: 2,
        padding: '2px 6px',
        textTransform: 'uppercase',
      }}
    >
      Primary
    </span>
  );
}

/** One selected airline, full-width: name, PRIMARY (position 0), remove. */
function AirlineCard({
  name,
  isPrimary,
  dragControls,
  onRemove,
}: {
  name: string;
  isPrimary: boolean;
  dragControls: DragControls;
  onRemove: () => void;
}) {
  return (
    <div
      style={{
        background: 'var(--bg-raised)',
        // Matches Chip's own selected-state convention (border: var(--ink)
        // vs var(--hair-strong)) rather than inventing a new emphasis color.
        border: `1px solid ${isPrimary ? 'var(--ink)' : 'var(--hair-strong)'}`,
        borderRadius: 2,
        padding: '14px 16px',
      }}
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center" style={{ gap: 6 }}>
          <DragHandle controls={dragControls} />
          <span className="font-travis" style={{ fontSize: 16, color: 'var(--ink)' }}>
            {name}
          </span>
          {isPrimary && <PrimaryTag />}
        </span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="font-travis-mono"
          style={{
            background: 'transparent',
            border: 0,
            color: 'var(--ink-4)',
            fontSize: 13,
            cursor: 'pointer',
            padding: 4,
          }}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

/**
 * useDragControls() must be called once per draggable item, which a .map()
 * callback in the parent can't do (rules of hooks) — hence this thin wrapper:
 * owns the controls instance and the Reorder.Item, delegates everything else
 * to AirlineCard.
 */
function SortableAirlineCard({
  code,
  name,
  isPrimary,
  onRemove,
}: {
  code: string;
  name: string;
  isPrimary: boolean;
  onRemove: () => void;
}) {
  const dragControls = useDragControls();
  return (
    <Reorder.Item
      value={code}
      as="div"
      dragListener={false}
      dragControls={dragControls}
      {...reveal}
      style={{ overflow: 'hidden' }}
    >
      <AirlineCard name={name} isPrimary={isPrimary} dragControls={dragControls} onRemove={onRemove} />
    </Reorder.Item>
  );
}

export default function AirlineStep() {
  const { data, patch } = useOnboarding();
  const selected = data.airlines ?? [];
  const setAirlines = (next: string[]) => patch({ airlines: next });
  const removeAirline = (code: string) => setAirlines(selected.filter((c) => c !== code));

  return (
    <div className="flex flex-col" style={{ gap: 20, maxWidth: 640 }}>
      {selected.length < MAX && (
        <Field label={`Airlines — pick up to ${MAX}`}>
          <MultiSelectField
            values={selected}
            options={AIRLINE_OPTIONS}
            max={MAX}
            placeholder="Search airlines…"
            onChange={setAirlines}
            hideSelectedChips
          />
        </Field>
      )}

      <div className="flex items-center justify-between" style={{ maxWidth: 640 }}>
        <span
          className="font-travis-mono"
          style={{ fontSize: 10.5, letterSpacing: '0.1em', color: 'var(--ink-4)', textTransform: 'uppercase' }}
        >
          {selected.length} / {MAX} selected
        </span>
        {selected.length === 0 && (
          <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
            Optional — skip if you're not loyal to a carrier.
          </span>
        )}
      </div>

      <Reorder.Group
        as="div"
        axis="y"
        values={selected}
        onReorder={setAirlines}
        className="flex flex-col"
        style={{ gap: 20 }}
      >
        <AnimatePresence initial={false}>
          {selected.map((code, i) => (
            <SortableAirlineCard
              key={code}
              code={code}
              name={AIRLINES.find((a) => a.code === code)?.name ?? code}
              isPrimary={i === 0}
              onRemove={() => removeAirline(code)}
            />
          ))}
        </AnimatePresence>
      </Reorder.Group>
    </div>
  );
}
