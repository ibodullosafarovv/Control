import { modeLabel, tr } from '../language';
import type { StudyMode } from '../types';
import { MiniC } from './ModeRing';
import './ModeShelf.css';

/** More than this would be a list, and there is a page for that. */
const MOST = 6;

interface ModeShelfProps {
  modes: StudyMode[];
  /** The mode Focus would start with now. */
  value: string;
  /** A task brings its own mode, so there is nothing to choose. */
  fixed?: boolean;
  onChoose: (modeId: string) => void;
  /** Open the page of this mode, or the list of all of them. */
  onOpen: (modeId?: string) => void;
}

/** Every mode as a small C in its own colour. One click chooses it, another opens it. */
export function ModeShelf({ modes, value, fixed, onChoose, onOpen }: ModeShelfProps) {
  const chosen = modes.find(mode => mode.id === value);
  const first = modes.slice(0, MOST);
  const shown = fixed ? modes.filter(mode => mode === chosen) : chosen && !first.includes(chosen) ? [...first.slice(0, -1), chosen] : first;
  return (
    <div className="mode-shelf" role="group" aria-label={tr("Modes")}>
      {shown.map(mode => {
        const on = mode === chosen;
        const name = modeLabel(mode);
        return (
          <button key={mode.id} type="button" aria-pressed={on} aria-label={name} title={on ? tr("Edit this mode") : name}
            onClick={() => on ? onOpen(mode.id) : onChoose(mode.id)}
            onContextMenu={event => { event.preventDefault(); onOpen(mode.id); }}>
            <MiniC color={mode.color || '#38bdf8'} size={20} />
            <span><span>{name}</span></span>
          </button>
        );
      })}
      <button type="button" className="mode-shelf-all" onClick={() => onOpen()}>{tr("All modes")}</button>
    </div>
  );
}
