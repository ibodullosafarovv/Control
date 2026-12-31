import { modeLabel, tr } from '../language';
import { Fragment, type Ref } from 'react';
import { Check } from 'lucide-react';
import type { ModeGroup } from '../services/modeFolders';
import type { StudyMode } from '../types';
import { DynamicIcon } from './DynamicIcon';

interface ModeListProps {
  groups: ModeGroup[];
  selectedId?: string;
  selectedRef?: Ref<HTMLButtonElement>;
  onSelect: (mode?: StudyMode) => void;
  /** Number keys follow the original mode order, even when folders reorder the rows. */
  shortcutOrder?: StudyMode[];
  showTimeOnlyHint?: boolean;
}

export function ModeList({ groups, selectedId, selectedRef, onSelect, shortcutOrder, showTimeOnlyHint }: ModeListProps) {
  const showFolders = groups.some(group => group.folder);
  const shortcuts = shortcutOrder?.slice(0, 9);

  return (
    <div role="group" aria-label={tr("Control modes")} className="space-y-1.5 max-h-[clamp(9rem,30vh,18rem)] overflow-y-auto pr-1">
      <button
        type="button"
        ref={!selectedId ? selectedRef : null}
        aria-pressed={!selectedId}
        className="task-mode-option"
        onClick={() => onSelect()}
      >
        <span className="flex-1">{showTimeOnlyHint ? tr("No mode — just block the time") : tr("No mode")}</span>
        {showTimeOnlyHint && <span className="text-(--control-secondary) font-normal">{tr("No timer · no blocking")}</span>}
        {!selectedId && <Check size={14} aria-hidden="true" />}
      </button>
      {groups.map(({ folder, modes }) => modes.length > 0 && (
        <Fragment key={folder?.id ?? '__ungrouped__'}>
          {showFolders && (
            <div className="truncate px-2 pt-1.5 text-[11px] font-semibold text-(--control-secondary)">
              {folder?.name ?? tr("Ungrouped")}
            </div>
          )}
          {modes.map(mode => {
            const selected = mode.id === selectedId;
            const index = shortcuts?.indexOf(mode) ?? -1;
            return (
              <button
                type="button"
                key={mode.id}
                ref={selected ? selectedRef : null}
                className="task-mode-option"
                aria-pressed={selected}
                onClick={() => onSelect(mode)}
              >
                <DynamicIcon name={mode.icon || 'Shield'} size={16} className="shrink-0" style={{ color: mode.color || 'var(--control-accent)' }} />
                <span className="flex-1 truncate" title={modeLabel(mode)}>{modeLabel(mode)}</span>
                <span className="font-normal text-(--control-secondary)">
                  {mode.blocklist.length + (mode.blockedApps?.length ?? 0)} blocked
                </span>
                {index >= 0 && <kbd className="text-(--control-secondary)">{index + 1}</kbd>}
                <span className="size-3.5 shrink-0" aria-hidden="true">{selected && <Check size={14} />}</span>
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
