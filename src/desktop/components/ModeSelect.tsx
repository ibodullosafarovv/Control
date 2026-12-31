import { modeLabel, tr } from '../language';
import { groupModesByFolder } from '../services/modeFolders';
import type { ModeFolder, StudyMode } from '../types';

export function ModeSelect({ modes, folders = [], value, onChange }: {
  modes: StudyMode[]; folders?: ModeFolder[]; value: string; onChange: (id: string) => void;
}) {
  const groups = groupModesByFolder(modes, folders).filter(group => group.modes.length > 0);
  const options = (items: StudyMode[]) => items.map(mode => <option key={mode.id} value={mode.id}>{modeLabel(mode)}</option>);
  return (
    <select value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{tr("No mode")}</option>
      {value && !modes.some(mode => mode.id === value) && <option value={value}>{tr("Unavailable mode")}</option>}
      {groups.some(group => group.folder)
        ? groups.map(({ folder, modes: items }) => <optgroup key={folder?.id ?? ''} label={folder?.name ?? tr("Ungrouped")}>{options(items)}</optgroup>)
        : options(modes)}
    </select>
  );
}
