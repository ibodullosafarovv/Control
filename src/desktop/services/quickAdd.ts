import type { StudyMode, TaskPriority } from '../types';
import { modeLabel } from '../language';
import { hhmmToMinutes, minutesToHHMM, toLocalDateStr } from './calendarGrid';
import { clampCycles } from './sessionFlow';

export type QuickPart = 'length' | 'date' | 'time' | 'priority' | 'mode';

export interface QuickTask {
  title: string;
  minutes?: number;
  cycles?: number;
  date?: string;
  time?: string;
  priority?: TaskPriority;
  modeId?: string;
}

const HOURS = '(?:h|hr|hrs|hours?|ч|час|часа|часов)';
const MINUTES = '(?:m|min|mins|minutes?|м|мин|минут|минуты|минута)';
const DAYS: Record<string, number> = {
  today: 0, tonight: 0, tomorrow: 1, сегодня: 0, завтра: 1, послезавтра: 2,
};
/** Full names here: "sat" and "sun" are words too. Russian days come in the forms that follow "on", "by" and "until". */
const WEEKDAYS = [
  ['sunday', 'воскресенье', 'воскресенью', 'воскресенья'], ['monday', 'понедельник', 'понедельнику', 'понедельника'],
  ['tuesday', 'вторник', 'вторнику', 'вторника'], ['wednesday', 'среда', 'среду', 'среде', 'среды'], ['thursday', 'четверг', 'четвергу', 'четверга'],
  ['friday', 'пятница', 'пятницу', 'пятнице', 'пятницы'], ['saturday', 'суббота', 'субботу', 'субботе', 'субботы'],
];
/** After "due", "by" or "next" the short ones can only be days. */
const SHORT_DAYS = [['sun'], ['mon'], ['tue', 'tues'], ['wed'], ['thu', 'thur', 'thurs'], ['fri'], ['sat']];
const MONTHS = [
  ['january', 'jan', 'января'], ['february', 'feb', 'февраля'], ['march', 'mar', 'марта'], ['april', 'apr', 'апреля'], ['may', 'мая'], ['june', 'jun', 'июня'],
  ['july', 'jul', 'июля'], ['august', 'aug', 'августа'], ['september', 'sept', 'sep', 'сентября'], ['october', 'oct', 'октября'], ['november', 'nov', 'ноября'], ['december', 'dec', 'декабря'],
];
/** "History essay due by Friday": the words in front belong to the day, not to the title. */
const DUE = '(?:(?:due|by|on|for|next|this|сдать|во?|на|к|до) )*';
const PRIORITIES: Record<string, TaskPriority> = {
  '': 'high', high: 'high', medium: 'medium', low: 'low', высокий: 'high', средний: 'medium', низкий: 'low',
};

const clampMinutes = (minutes: number) => Math.max(1, Math.min(1440, Math.round(minutes)));

/** Read "Maths 30m tomorrow 16:00 #homework !high". Parts in `ignore` stay ordinary words. */
export function parseQuickTask(text: string, modes: readonly Pick<StudyMode, 'id' | 'name'>[], now = new Date(), ignore: ReadonlySet<QuickPart> = new Set()): QuickTask {
  let rest = ` ${text.replace(/\s+/g, ' ').trim()} `;
  const task: QuickTask = { title: '' };
  // Each word is followed by a space, so neighbours never share one.
  const take = (part: QuickPart, pattern: string, use: (match: RegExpExecArray) => boolean | void) => {
    if (ignore.has(part)) return;
    const match = new RegExp(` ${pattern}(?= )`, 'iu').exec(rest);
    if (match && use(match) !== false) rest = rest.slice(0, match.index) + rest.slice(match.index + match[0].length);
  };
  const day = (offset: number) => {
    const date = new Date(now);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    return toLocalDateStr(date);
  };

  take('length', `(\\d{1,2}) ?[x×х] ?(\\d{1,3})( ?${MINUTES})?`, match => {
    // "3x3" is more likely a sum than three blocks of three minutes.
    if (!Number(match[1]) || !Number(match[2]) || Number(match[1]) > 12 || (!match[3] && (Number(match[2]) < 10 || Number(match[2]) % 5))) return false;
    task.cycles = clampCycles(Number(match[1]));
    task.minutes = clampMinutes(Number(match[2]));
  });
  if (task.minutes === undefined) {
    take('length', `(\\d{1,2}(?:[.,]\\d)?) ?${HOURS}(?:(\\d{1,2})${MINUTES}?| (\\d{1,2}) ?${MINUTES})?`, match => {
      const minutes = Number(match[1].replace(',', '.')) * 60 + Number(match[2] ?? match[3] ?? 0);
      if (!minutes || minutes > 1440) return false;
      task.minutes = clampMinutes(minutes);
    });
  }
  if (task.minutes === undefined) {
    take('length', `(\\d{1,4}) ?${MINUTES}`, match => {
      if (!Number(match[1]) || Number(match[1]) > 1440) return false;
      task.minutes = Number(match[1]);
    });
  }
  take('time', '(?:due )?(?:(?:at|by|в|к|до) )?(\\d{1,2})(?::(\\d{2}))? ?(am|pm)', match => {
    const [hour, minute] = [Number(match[1]), Number(match[2] ?? 0)];
    if (hour < 1 || hour > 12 || minute > 59) return false;
    task.time = minutesToHHMM((hour % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + minute);
  });
  if (!task.time) {
    take('time', '(?:due )?(?:(?:at|by|в|к|до) )?(\\d{1,2}):(\\d{2})', match => {
      if (Number(match[1]) > 23 || Number(match[2]) > 59) return false;
      task.time = minutesToHHMM(Number(match[1]) * 60 + Number(match[2]));
    });
  }
  take('date', `${DUE}(${Object.keys(DAYS).join('|')})`, match => { task.date = day(DAYS[match[1].toLowerCase()]); });
  if (!task.date) {
    const weekday = (names: string[][]) => (match: RegExpExecArray) => {
      const index = names.findIndex(item => item.includes(match[1].toLowerCase()));
      task.date = day((index - now.getDay() + 6) % 7 + 1);
    };
    take('date', `${DUE}(${WEEKDAYS.flat().join('|')})`, weekday(WEEKDAYS));
    if (!task.date) take('date', `(?:due |by |next )+(${SHORT_DAYS.flat().join('|')})`, weekday(SHORT_DAYS));
  }
  if (!task.date) {
    const months = `(${MONTHS.flat().join('|')})`;
    const monthDay = (name: string, number: string) => {
      const month = MONTHS.findIndex(names => names.includes(name.toLowerCase()));
      const date = new Date(now.getFullYear(), month, Number(number), 12);
      // A day that has gone by means next year.
      if (toLocalDateStr(date) < day(0)) date.setFullYear(date.getFullYear() + 1);
      if (date.getMonth() !== month || date.getDate() !== Number(number)) return false;
      task.date = toLocalDateStr(date);
    };
    take('date', `${DUE}${months} (\\d{1,2})(?:st|nd|rd|th)?`, match => monthDay(match[1], match[2]));
    if (!task.date) take('date', `${DUE}(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${months}`, match => monthDay(match[2], match[1]));
  }
  take('priority', '!{1,3}([\\p{L}]*)', match => {
    const priority = PRIORITIES[match[1].toLowerCase()];
    if (!priority) return false;
    task.priority = priority;
  });
  take('mode', '#(\\S+)', match => {
    const wanted = match[1].toLowerCase();
    const mode = modes.find(item => [item.name, modeLabel(item)].some(name => name.toLowerCase().replace(/\s+/g, '').startsWith(wanted)));
    if (!mode) return false;
    task.modeId = mode.id;
  });
  // A time that has already gone by today means tomorrow.
  if (task.time && !task.date) task.date = day(hhmmToMinutes(task.time) > now.getHours() * 60 + now.getMinutes() ? 0 : 1);
  task.title = rest.trim();
  return task;
}
