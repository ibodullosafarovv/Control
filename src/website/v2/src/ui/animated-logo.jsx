/* Adapted from ui-layouts (https://ui-layouts.com), MIT, Copyright (c) 2024 UI LAYOUT. See ui/LICENSE. */
import { useRef } from 'react';
import { motion, useInView, useReducedMotion } from 'motion/react';
const letter = { visible: i => ({ y: '0%', transition: { type: 'spring', stiffness: 100, damping: 12, delay: i * .045 } }), hidden: { y: '135%' } };
export function AnimatedLogo({ text }) {
  const ref = useRef(null), seen = useInView(ref, { amount: .55 }), calm = useReducedMotion();
  return <motion.span ref={ref} className="letters" initial={calm ? false : 'hidden'} animate={calm || seen ? 'visible' : 'hidden'}>{[...text].map((c, i) => <motion.span key={i} custom={i} variants={letter}>{c}</motion.span>)}</motion.span>;
}
