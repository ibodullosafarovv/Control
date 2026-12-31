import { tr } from '../language';
import { useState } from 'react';
import type { TaskTiming } from '../services/taskTiming';

const fields = () => [
  { key: 'work', label: tr("Focus"), unit: tr(" (min)"), hint: tr("Minutes per focus block."), min: 1, max: 1440 },
  { key: 'rest', label: tr("Break"), unit: tr(" (min)"), hint: tr("Minutes between blocks."), min: 0, max: 60 },
  { key: 'cycles', label: tr("Cycles"), unit: '', hint: tr("How many blocks run."), min: 1, max: 12 },
] as const;

/** The only place a task's length is typed. */
export function TaskTimeFields({ value, onChange, compact }: { value: TaskTiming; onChange: (value: TaskTiming) => void; compact?: boolean }) {
  // Keep partial typing local: an empty field must not jump to another number.
  const [draft, setDraft] = useState<{ key: keyof TaskTiming; text: string } | null>(null);
  return (
    <div className={`grid grid-cols-3 ${compact ? 'gap-2' : 'gap-2.5'}`}>
      {fields().map(({ key, label, unit, hint, min, max }) => {
        const step = (delta: number) => {
          setDraft(null);
          onChange({ ...value, [key]: Math.max(min, Math.min(max, value[key] + delta)) });
        };
        return (
          <div key={key} title={compact ? hint : undefined} className={compact ? 'min-w-0' : 'px-2.5 py-2 ui-radius-control liquid-glass border min-w-0'}>
            <span className={compact ? 'block text-center text-xs text-(--control-secondary)' : 'text-xs font-bold block'}>{label}{unit}</span>
            {!compact && <span className="text-[11px] block mb-1.5">{hint}</span>}
            <div className="flex items-center justify-between">
              <button type="button" onClick={() => step(-1)} disabled={value[key] <= min}
                className="w-7 h-7 shrink-0 ui-radius-control liquid-glass border text-sm font-bold cursor-pointer disabled:opacity-30"
                aria-label={`Less ${label.toLowerCase()}`}>−</button>
              <input type="text" inputMode="numeric" aria-label={`${label}${unit}`}
                value={draft?.key === key ? draft.text : value[key]}
                onFocus={event => event.currentTarget.select()}
                onChange={event => {
                  const text = event.target.value;
                  if (!/^\d{0,4}$/.test(text)) return;
                  setDraft({ key, text });
                  if (text && Number(text) >= min && Number(text) <= max) onChange({ ...value, [key]: Number(text) });
                }}
                onBlur={() => setDraft(null)}
                className="w-full min-w-0 bg-transparent text-sm font-mono font-bold text-center outline-none" />
              <button type="button" onClick={() => step(1)} disabled={value[key] >= max}
                className="w-7 h-7 shrink-0 ui-radius-control liquid-glass border text-sm font-bold cursor-pointer disabled:opacity-30"
                aria-label={`More ${label.toLowerCase()}`}>+</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
