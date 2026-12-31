/* the pieces of the page built from ui-layouts components */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { motion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { Clock } from './ui/clock.jsx';
import { Accordion } from './ui/accordion.jsx';
import { PanelAccordion } from './ui/panel-accordion.jsx';
import { Week } from './week.jsx';
import { AnimatedLogo } from './ui/animated-logo.jsx';

const mount = (s, el) => flushSync(() => createRoot(document.querySelector(s)).render(el));

/* ---------- giving up: the dot is you, the C is the session, the gap is the way out ---------- */
const LEVELS = [
  { name: 'Open', bg: '#8fe3b4', gap: 100, say: 'Quit whenever you want.', out: 'You’re out. That was easy.' },
  { name: 'Guarded', bg: '#ffd84a', gap: 34, wait: 15, say: 'Quitting makes you wait 15 seconds first.', waiting: 'Still want to quit?', out: 'You’re out, but you had time to think.' },
  { name: 'Locked', bg: '#ff7a3c', gap: 0, say: 'No way out until the timer ends.', out: 'Nope. Finish first.' },
];
const R = 34, ALL = 2 * Math.PI * R;
function Level({ it, on }) {
  const [state, setState] = useState('in'), [secs, setSecs] = useState(it.wait || 0), waiting = state === 'wait', gone = state === 'done' && it.gap > 0, hit = state === 'done' && !it.gap;
  useEffect(() => { if (!on) { setState('in'); setSecs(it.wait || 0); } }, [on]);
  useEffect(() => { if (!waiting) return; const t = setTimeout(() => secs > 1 ? setSecs(secs - 1) : (setSecs(0), setState('done')), 1000); return () => clearTimeout(t); }, [waiting, secs]);
  useEffect(() => { if (!hit) return; const t = setTimeout(() => setState('in'), 1900); return () => clearTimeout(t); }, [hit]);
  const press = () => { if (state === 'in') { setSecs(it.wait || 0); setState(it.wait ? 'wait' : 'done'); } else { setState('in'); setSecs(it.wait || 0); } };
  const gap = waiting ? 0 : gone ? 100 : it.gap, g = ALL * gap / 360;
  return <>
    <motion.svg viewBox="0 0 150 100" aria-hidden="true" animate={{ x: hit ? [0, 0, 9, -6, 3, 0] : 0 }} transition={{ duration: .5, times: [0, .3, .42, .6, .8, 1] }}>
      <circle className="ring" cx="50" cy="50" r={R} fill="none" stroke="#0c0e14" strokeWidth="14" strokeLinecap={gap ? 'round' : 'butt'} style={{ strokeDasharray: `${ALL - g} ${g}`, transform: `rotate(${gap / 2}deg)` }} />
      <motion.circle cy="50" r="8" fill="#fff" initial={false} animate={{ cx: hit ? [50, 68, 50] : gone ? 134 : waiting ? 64 : 50 }} transition={hit ? { duration: .5, times: [0, .32, 1] } : { type: 'spring', stiffness: 120, damping: 15 }} />
    </motion.svg>
    <span className="name">{it.name}</span>
    <div className="act" inert={!on}>
      <p aria-live="polite">{state === 'done' ? it.out : waiting ? it.waiting : it.say}</p>
      <button type="button" onClick={press} disabled={hit}>{waiting ? 'Keep going' : gone ? 'Go back in' : 'Quit early'}</button>
      {it.wait && <span className={'wait' + (waiting ? ' on' : '')} aria-hidden="true"><NumberFlow value={secs} /></span>}
    </div>
  </>;
}

const FAQ = [
  ['Is it free?', 'Yes.'],
  ['Which computers does it work on?', 'Macs with Apple silicon (M1 or newer) and macOS 13 or newer. The Windows version isn’t out yet.'],
  ['Do I need an account or the internet?', 'No account. Your tasks, planner and timer work offline. You only need the internet for things like Google Calendar.'],
  ['Can I take notes?', 'Yes, even while the timer runs. Lists, headings and bold text take shape as you type.'],
  ['Where do my tasks and notes go?', 'They stay on your own computer.'],
  ['Does it work with what I already use?', 'You can connect Google Calendar, Google Tasks and Obsidian.'],
];

mount('.wk', <Week />);
mount('.time', <Clock event="clock" />);
mount('.levels1', <PanelAccordion items={LEVELS} start={1} render={(it, on) => <Level it={it} on={on} />} />);
mount('.faq1', <Accordion items={FAQ} start={1} />);
mount('.rise', <AnimatedLogo text="ontrol" />);
