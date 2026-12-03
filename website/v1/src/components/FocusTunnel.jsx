import { useEffect, useRef } from 'react';
import { PerspectiveCamera, Vector3 } from 'three';
import { BrandIcon } from './BrandIcon';

const levels = ['open', 'guarded', 'strict', 'locked'];
const tau = Math.PI * 2;

export function FocusTunnel({ strictness, color, apps }) {
  const mount = useRef(null);
  const selection = useRef(levels.indexOf(strictness));
  const invalidate = useRef(null);

  useEffect(() => {
    selection.current = levels.indexOf(strictness);
    invalidate.current?.();
  }, [strictness, apps]);

  useEffect(() => {
    const host = mount.current;
    const canvas = host.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const camera = new PerspectiveCamera(48, 1, 0.1, 100);
    const point = new Vector3();
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let width, height, frame, previous = 0, phase = 0, level = selection.current;
    let visible = false;

    // The far end bends below the horizon. Project the tiles through the same lens as the grid.
    function project(depth, angle, radius) {
      const z = 2.5 + depth * 24;
      const bend = -depth * depth * 6;
      point.set(Math.cos(angle) * radius, Math.sin(angle) * radius + bend, -z).project(camera);
      return [(1 + point.x) * width / 2, (1 - point.y) * height / 2];
    }

    function wall(depth) {
      return (4.8 - level * 0.53) * (1 - 0.65 * depth);
    }

    function draw(now) {
      frame = 0;
      if (!visible || document.hidden || !width || !height) return;
      const dt = Math.min((now - previous) / 1000, 0.08);
      previous = now;
      level = motion.matches ? selection.current : level + (selection.current - level) * (1 - Math.exp(-7 * dt));
      if (!motion.matches) phase += dt * (0.055 - level * 0.016);
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = getComputedStyle(host).getPropertyValue('--tunnel-accent');
      function line(samples, coordinates) {
        ctx.beginPath();
        for (let i = 0; i <= samples; i++) {
          const [x, y] = coordinates(i / samples);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 0.48;
      for (let i = 0; i < 22; i++) {
        line(20, d => project(d, i * tau / 22 + d * (0.68 - level * 0.2), wall(d)));
      }
      for (let i = 0; i < 22; i++) {
        const t = ((i + phase) % 22) / 22;
        const d = t ** 1.65;
        ctx.globalAlpha = Math.min(t * 7, 1, (1 - t) * 10) * 0.67;
        line(80, a => project(d, a * tau, wall(d)));
      }
      host.querySelectorAll('.focus-tunnel-tile').forEach((tile, i) => {
        const d = 0.12 + i * 0.17 + level * 0.035;
        const a = 2.9 + i * 2.55 + Math.sin(phase * 3 + i) * 0.23;
        const [x, y] = project(d, a, wall(d) * 0.47);
        const size = Math.min(width / 420, 1) * 1.45 / (1 + d * 4.8);
        tile.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%) scale(' + size + ') rotate(' + Math.sin(a) * 12 + 'deg)';
      });
      if (!motion.matches) wake();
    }
    function wake() {
      if (visible && !frame && !document.hidden) frame = requestAnimationFrame(draw);
    }
    const resize = new ResizeObserver(() => {
      width = host.clientWidth;
      height = host.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(devicePixelRatio, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      wake();
    });
    const viewport = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      wake();
    });
    viewport.observe(host);
    resize.observe(host);
    invalidate.current = wake;
    motion.addEventListener('change', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      invalidate.current = null;
      cancelAnimationFrame(frame);
      resize.disconnect();
      viewport.disconnect();
      motion.removeEventListener('change', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, []);

  return <div ref={mount} className="focus-tunnel" aria-hidden="true" style={{'--tunnel-accent': color}}>
    <canvas />
    {apps.map((name, i) => <span className="focus-tunnel-tile" key={name + i} style={{zIndex: apps.length - i}}>
      <BrandIcon name={name} size={29} />
    </span>)}
  </div>;
}
