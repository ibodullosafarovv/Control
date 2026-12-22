import type { ReactElement } from 'react';
import type { FocusStrictness } from '../types';

export function FocusTunnel(props: {
  strictness: FocusStrictness;
  color: string;
  apps: string[];
}): ReactElement;
