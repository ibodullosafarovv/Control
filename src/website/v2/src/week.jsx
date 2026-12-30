/* the week, as a panel: one big C for the day you pick, seven small ones to pick from. The big C itself is drawn by dial.js on top of the pane. */
import { useEffect, useState } from 'react';
import NumberFlow from '@number-flow/react';
export const DAYS = [['Monday', 45], ['Tuesday', 25], ['Wednesday', 55], ['Thursday', 10], ['Friday', 38], ['Saturday', 0], ['Sunday', 50]];
const total = DAYS.reduce((a, d) => a + d[1], 0), ARC = 2 * Math.PI * 15 * .75;
export function Week() {
  const [seen, setSeen] = useState(false), [sel, setSel] = useState(2), min = seen ? DAYS[sel][1] : 0;
  useEffect(() => { const on = () => setSeen(true); addEventListener('weekin', on); return () => removeEventListener('weekin', on); }, []);
  useEffect(() => { dispatchEvent(new CustomEvent('day', { detail: min })); }, [min]);
  const key = e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); const n = (sel + d + 7) % 7; setSel(n); e.currentTarget.children[n].focus({ preventScroll: true }); };
  return <>
    <div className="wk-head"><b>This week</b><span>{Math.floor(total / 60)} h {total % 60} min</span></div>
    <div className="wk-now" aria-live="polite"><b><NumberFlow value={min} /></b><span>min</span><em>{DAYS[sel][0]}</em></div>
    <div className="wk-days" role="radiogroup" aria-label="Day" onKeyDown={key}>{DAYS.map(([name, m], i) => (
      <button type="button" role="radio" key={name} aria-checked={i === sel} aria-label={`${name}, ${m} minutes`} tabIndex={i === sel ? 0 : -1} onClick={() => setSel(i)}>
        <svg viewBox="0 0 40 40" aria-hidden="true"><g transform="rotate(45 20 20)" fill="none" strokeWidth="6.5" strokeLinecap="round"><circle className="tr" cx="20" cy="20" r="15" strokeDasharray={`${ARC} 200`} />{m > 0 && <circle className="fi" cx="20" cy="20" r="15" strokeDasharray={`${seen ? ARC * m / 60 : 0} 200`} style={{ transitionDelay: `${i * 60}ms`, opacity: seen ? 1 : 0 }} />}</g></svg>
        {name.slice(0, 3)}
      </button>))}</div>
  </>;
}
