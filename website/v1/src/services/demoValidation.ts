import type { DayPlan, ScheduleBlock } from '../types';
export function boundedInteger(value: unknown, min: number, max: number, fallback = min): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? Math.round(n) : fallback));
}
export function minuteOfDay(value: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(value)) return null;
  const [h,m] = value.split(':').map(Number);
  return h < 24 && m < 60 ? h*60+m : h===24 && m===0 ? 1440 : null;
}
const clock = (n: number) => `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
export function normalizeBlock(block: ScheduleBlock): ScheduleBlock | null {
  if (block.allDay) return null; // unsupported in the public demo
  const rawStart=minuteOfDay(block.startTime), rawEnd=minuteOfDay(block.endTime);
  if(rawStart===null || rawEnd===null || rawEnd<=rawStart) return null;
  const start=boundedInteger(rawStart,0,1435), end=boundedInteger(rawEnd,start+5,1440);
  const span=end-start, work=boundedInteger(block.workDuration,0,span), rest=boundedInteger(block.breakDuration,0,Math.max(0,span-work));
  return {...block,startTime:clock(start),endTime:clock(end),workDuration:work,breakDuration:rest,cycles:boundedInteger(block.cycles,1,Math.max(1,Math.floor((span+rest)/Math.max(1,work+rest))))};
}
export function normalizePlan(plan: DayPlan): DayPlan {
  return {...plan,blocks:plan.blocks.map(normalizeBlock).filter((b): b is ScheduleBlock=>b!==null)};
}
