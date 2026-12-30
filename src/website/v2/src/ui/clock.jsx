/* Adapted from ui-layouts (https://ui-layouts.com), MIT, Copyright (c) 2024 UI LAYOUT. See ui/LICENSE. */
import { useEffect, useState } from 'react';
import NumberFlow, { NumberFlowGroup } from '@number-flow/react';
/* the number shuffle, as a clock: every digit rolls to its new value */
const two = { minimumIntegerDigits: 2 }, spin = { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' };
export function Clock({ event }) {
  const [[m, s], set] = useState([0, 0]);
  useEffect(() => { const on = e => set(e.detail); addEventListener(event, on); return () => removeEventListener(event, on); }, [event]);
  return <NumberFlowGroup><NumberFlow value={m} format={two} spinTiming={spin} transformTiming={spin} /><i>:</i><NumberFlow value={s} format={two} digits={{ 1: { max: 5 } }} spinTiming={spin} transformTiming={spin} /></NumberFlowGroup>;
}
