/* Adapted from ui-layouts (https://ui-layouts.com), MIT, Copyright (c) 2024 UI LAYOUT. See ui/LICENSE. */
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
export function Accordion({ items, start }) {
  const [open, setOpen] = useState(start), spring = { type: 'spring', duration: .4, bounce: 0 };
  return items.map(([q, a], i) => (
    <div className="qa" key={q}>
      <h3><button type="button" id={`q${i}`} aria-expanded={open === i} aria-controls={`a${i}`} onClick={() => setOpen(open === i ? null : i)}>{q}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></button></h3>
      <AnimatePresence initial={false}>{open === i && (
        <motion.div id={`a${i}`} role="region" aria-labelledby={`q${i}`} style={{ overflow: 'hidden' }} initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={spring}>
          <motion.p initial={{ clipPath: 'inset(0 0 100% 0)' }} animate={{ clipPath: 'inset(0 0 0% 0)' }} exit={{ clipPath: 'inset(0 0 100% 0)' }} transition={spring}>{a}</motion.p>
        </motion.div>)}</AnimatePresence>
    </div>
  ));
}
