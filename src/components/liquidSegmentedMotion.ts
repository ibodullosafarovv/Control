interface SpringState {
  position: number;
  velocity: number;
}

function clampPosition(position: number, count: number) {
  return Math.max(0, Math.min(count - 1, position));
}

export function segmentPosition(fraction: number, count: number) {
  return clampPosition(fraction * count - 0.5, count);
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
