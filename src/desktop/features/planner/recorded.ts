import { language, modeLabel } from '../../language';
import { toLocalDateStr } from '../../services/calendarGrid';
import type { ControlSession, StudyMode } from '../../types';

export interface Recorded { start: number; minutes: number; title: string; color: string }

/** Finished sessions on these days, drawn as thin marks beside the plan. */
export function recordedSessions(sessions: readonly ControlSession[], days: readonly string[], modes: readonly StudyMode[]): Map<string, Recorded[]> {
  const map = new Map<string, Recorded[]>(days.map(day => [day, []]));
  const from = new Date(`${days[0]}T00:00:00`).getTime();
  const until = new Date(`${days[days.length - 1]}T23:59:59.999`).getTime();
  for (const session of sessions) {
    if (session.status !== 'completed' || !session.startTime || !session.endTime) continue;
    const start = new Date(session.startTime);
    const end = Date.parse(session.endTime);
    if (!(start.getTime() >= from && start.getTime() <= until) || !(end > start.getTime())) continue;
    const mode = modes.find(item => item.id === session.modeId);
    const name = mode ? modeLabel(mode) : session.modeName;
    map.get(toLocalDateStr(start))?.push({
      start: start.getHours() * 60 + start.getMinutes(), minutes: Math.max(10, Math.round((end - start.getTime()) / 60000)),
      title: language === 'ru' ? `${name} · ${session.actualWorkMinutes} мин в фокусе` : `${name} · ${session.actualWorkMinutes} min focused`,
      color: mode?.color || 'var(--control-accent)',
    });
  }
  return map;
}
