interface SpringState {
  position: number;
  velocity: number;
}

function clampPosition(position: number, count: number) {
  return Math.max(0, Math.min(count - 1, position));
}

type SegmentBounds = Pick<DOMRect, 'left' | 'width'>;

/** Keep fractional edges in track coordinates, even during a dialog's scale-in. */
export function measureSegments(track: SegmentBounds, width: number, tabs: readonly SegmentBounds[]) {
  const scale = track.width ? width / track.width : 0;
  return {
    width,
    centers: tabs.map(tab => (tab.left - track.left + tab.width / 2) * scale),
    widths: tabs.map(tab => tab.width * scale),
  };
}

/** Map the pointer to an interpolated index using the rendered tab centers. */
export function positionAtTabCenters(x: number, centers: readonly number[]) {
  if (centers.length === 0) return null;
  const direction = centers[0] > centers[centers.length - 1] ? -1 : 1;
  const pointer = x * direction;
  if (pointer <= centers[0] * direction) return 0;

  for (let index = 1; index < centers.length; index++) {
    const end = centers[index] * direction;
    if (pointer <= end) {
      const start = centers[index - 1] * direction;
      return index - 1 + (pointer - start) / (end - start);
    }
  }

  return centers.length - 1;
}

/** Resolve a drop by tab bounds. Gaps belong to the closest edge. */
export function tabIndexAtX(x: number, centers: readonly number[], widths: readonly number[]) {
  if (centers.length === 0) return null;
  const last = centers.length - 1;
  const start = Math.min(centers[0] - widths[0] / 2, centers[last] - widths[last] / 2);
  const end = Math.max(centers[0] + widths[0] / 2, centers[last] + widths[last] / 2);
  if (x < start || x > end) return null;

  let closest = 0;
  let distance = Infinity;
  for (let index = 0; index < centers.length; index++) {
    const edgeDistance = Math.abs(x - centers[index]) - widths[index] / 2;
    if (edgeDistance <= 0) return index;
    if (edgeDistance < distance) {
      closest = index;
      distance = edgeDistance;
    }
  }
  return closest;
}

export function segmentBlend(position: number, count: number) {
  const clamped = clampPosition(position, count);
  const left = Math.floor(clamped);
  return { left, right: Math.min(left + 1, count - 1), mix: clamped - left };
}

export function stepSegmentSpring({ position, velocity }: SpringState, target: number, seconds: number): SpringState {
  // An underdamped spring evaluated over the actual frame time.
  const damping = 17;
  const frequency = 12;
  const offset = position - target;
  const sine = Math.sin(frequency * seconds);
  const cosine = Math.cos(frequency * seconds);
  const decay = Math.exp(-damping * seconds);
  const amplitude = (velocity + damping * offset) / frequency;
  const displacement = offset * cosine + amplitude * sine;

  return {
    position: target + decay * displacement,
    velocity: decay * (frequency * (amplitude * cosine - offset * sine) - damping * displacement),
  };
}
