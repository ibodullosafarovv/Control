import { language, tr } from '../language';
import { useEffect, useEffectEvent, useState } from 'react';
import type { ScheduleBlock, StudyMode, ModeFolder, TaskItem } from '../types';
import { cycleTaskBlock, freeTaskBlock, type cyclePlanFor } from '../features/planner/placeTask';
import { hhmmToMinutes, minutesToHHMM } from '../services/calendarGrid';
import { taskTiming } from '../services/taskTiming';
import { stripDateSuffix } from '../services/taskTitles';
import { Card, CardRow } from './Card';
import { ModeSelect } from './ModeSelect';
import { TimePicker } from './TimePicker';

interface CycleCardProps {
  task: TaskItem;
  date: string;
  start: number;
  plan: ReturnType<typeof cyclePlanFor>;
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  onAdd: (blocks: ScheduleBlock[]) => void;
  /** The blocks as they would land, drawn in the calendar while choosing. */
  onPreview: (blocks: ScheduleBlock[]) => void;
  onClose: () => void;
}

/** Choose when a task's blocks happen. One movable block per cycle; without a mode, one plain block. */
export function CycleCard({ task, date, start, plan, modes, modeFolders, onAdd, onPreview, onClose }: CycleCardProps) {
  const timing = taskTiming(task, modes);
  const [modeId, setModeId] = useState(modes.some(mode => mode.id === task.modeId) ? task.modeId! : '');
  const [time, setTime] = useState(minutesToHHMM(start));
  const [count, setCount] = useState(Math.max(1, Math.min(12, plan.remaining)));
  const [gap, setGap] = useState(timing.rest);
  const mode = modes.find(item => item.id === modeId);
  const unavailable = !plan.remaining || (!mode && plan.hasFreeBlock);

  const build = (): ScheduleBlock[] | null => {
    if (unavailable) return null;
    if (!mode) {
      const block = freeTaskBlock(task, modes, date, time);
      return block ? [block] : null;
    }
    const blocks: ScheduleBlock[] = [];
    let cursor = hhmmToMinutes(time);
    for (const index of plan.missingIndices.slice(0, count)) {
      const block = cycleTaskBlock(task, mode, { index, total: plan.total }, timing.work, date, cursor);
      if (!block) return null;
      blocks.push(block);
      cursor += timing.work + gap;
    }
    return blocks;
  };
  const fits = !!build();
  const preview = useEffectEvent(() => onPreview(build() ?? []));
  useEffect(() => preview(), [modeId, time, count, gap, date]);
  const clear = useEffectEvent(() => onPreview([]));
  useEffect(() => () => clear(), []);

  const add = () => {
    const blocks = build();
    if (!blocks) return;
    onAdd(blocks);
    onClose();
  };
  const close = () => { onClose(); return true; };

  return (
    <Card label={mode ? tr("Arrange cycles in the day") : tr("Schedule time in the day")} anchor={{ selector: '[data-calendar-ghost]' }} onCancel={onClose} onLeave={close} onSubmit={add}>
      <h2 className="control-card-title wrap-anywhere">{stripDateSuffix(task.title)}</h2>
      <CardRow label={tr("Mode")}><ModeSelect modes={modes} folders={modeFolders} value={modeId} onChange={setModeId} /></CardRow>
      <div className="control-card-row">
        <span>{tr("Start")}</span>
        <TimePicker label={tr("Start")} value={time} onChange={event => setTime(event.target.value)} />
      </div>
      {mode && plan.remaining > 1 && <>
        <CardRow label={tr("Cycles to place")}>
          <select value={count} onChange={event => setCount(Number(event.target.value))}>
            {Array.from({ length: Math.min(12, plan.remaining) }, (_, index) => <option key={index}>{index + 1}</option>)}
          </select>
        </CardRow>
        <CardRow label={tr("Gap between (min)")}>
          <input type="number" min={0} max={120} value={gap} onChange={event => setGap(Math.max(0, Math.min(120, parseInt(event.target.value, 10) || 0)))} />
        </CardRow>
      </>}
      {!fits && !unavailable && <p role="alert" className="control-card-note">{tr("Doesn't fit before midnight — start earlier or place fewer cycles.")}</p>}
      <div className="control-card-actions">
        <button type="submit" className="is-done" disabled={!fits} data-dialog-initial-focus>
          {!mode || count === 1 ? tr("Add Block") : language === 'ru' ? `Добавить циклы (${count})` : `Add ${count} Cycles`}
        </button>
      </div>
    </Card>
  );
}
