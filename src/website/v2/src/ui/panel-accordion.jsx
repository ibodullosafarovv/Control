/* Adapted from ui-layouts (https://ui-layouts.com), MIT, Copyright (c) 2024 UI LAYOUT. See ui/LICENSE. */
import { useState } from 'react';
/* the image accordion: the one you point at opens, the others make room */
export function PanelAccordion({ items, start, render }) {
  const [index, setIndex] = useState(start);
  return <div className="panels">{items.map((it, i) => {
    const on = i === index;
    return <div key={it.name} className={'panel' + (on ? ' on' : '')} style={{ background: it.bg }} onPointerEnter={e => e.pointerType === 'mouse' && setIndex(i)}>
      <button type="button" className="opener" aria-expanded={on} aria-label={it.name} onClick={() => setIndex(i)} onFocus={() => setIndex(i)} />
      {render(it, on)}
    </div>;
  })}</div>;
}
