import React from 'react';
import { floatingCopy } from '../features/planner/carry';
import { motionOff } from '../hooks/motionOff';

/** Where a dropped item was let go, by id. It travels from there instead of its old place. */
export type Landing = Map<string, DOMRect>;

interface GlideProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div';
  /** Anything that can move the items. They glide when one of these changes. */
  order: readonly unknown[];
  /** Another day or zoom level shows other things, so nothing glides between them. */
  scene?: string;
  landing?: React.RefObject<Landing>;
  /** Items that disappear fade out where they were. */
  fadeOut?: boolean;
  rootRef?: React.RefObject<HTMLDivElement | null>;
}

interface Place { element: HTMLElement; box: DOMRect; left: number; top: number }

const EASE = 'cubic-bezier(.16, 1, .3, 1)';
const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((item, index) => Object.is(item, b[index]));

/**
 * Items marked data-glide slide to their new places. A class, because only
 * getSnapshotBeforeUpdate can measure them right before they change. Older
 * positions are wrong: rows off screen have an estimated height until they are
 * scrolled into view, and resizing changes every height. Measuring what is on
 * screen also means a second change continues from wherever the first one got.
 */
export class Glide extends React.Component<GlideProps> {
  private root = React.createRef<HTMLElement>();
  private animations: Animation[] = [];

  private measure(): Map<string, Place> {
    const root = this.root.current!;
    // Relative to the container, so scrolling never looks like a move.
    const origin = root.getBoundingClientRect();
    return new Map([...root.querySelectorAll<HTMLElement>('[data-glide]')].map(element => {
      const box = element.getBoundingClientRect();
      return [element.dataset.glide!, { element, box, left: box.left - origin.left, top: box.top - origin.top }];
    }));
  }

  getSnapshotBeforeUpdate(previous: GlideProps): Map<string, Place> | null {
    if (previous.scene !== this.props.scene || same(previous.order, this.props.order) || motionOff()) return null;
    return this.measure();
  }

  componentDidUpdate(_props: GlideProps, _state: unknown, before: Map<string, Place> | null) {
    const landing = this.props.landing?.current;
    if (!before) { landing?.clear(); return; }
    this.animations.forEach(animation => animation.cancel());
    // Finish all geometry reads before starting any animations.
    const after = this.measure();
    const origin = this.root.current!.getBoundingClientRect();
    const start: (() => Animation)[] = [];
    for (const [id, { element, box, left, top }] of after) {
      if (!box.height || box.bottom < 0 || box.top > window.innerHeight) continue;
      const dropped = landing?.get(id);
      const old = dropped ? { box: dropped, left: dropped.left - origin.left, top: dropped.top - origin.top } : before.get(id);
      if (!old?.box.height) {
        if (!old) start.push(() => element.animate([{ opacity: 0, scale: .97 }, {}], { duration: 220, easing: EASE }));
        continue;
      }
      const [x, y] = [old.left - left, old.top - top];
      const resized = Math.abs(old.box.width - box.width) > 1 && element.hasAttribute('data-glide-width');
      if (Math.abs(x) + Math.abs(y) < .5 && !resized) continue;
      const width = resized ? [{ width: `${old.box.width}px` }, { width: `${box.width}px` }] : [{}, {}];
      const above = dropped ? { zIndex: 5 } : {};
      start.push(() => element.animate(
        [{ translate: `${x}px ${y}px`, ...width[0], ...above }, { translate: '0 0', ...width[1], ...above }],
        { duration: 320, easing: EASE },
      ));
    }
    if (this.props.fadeOut) {
      for (const [id, { element, box }] of before) {
        if (after.has(id) || !box.height || element.isConnected || !element.hasAttribute('data-glide-out')) continue;
        const copy = floatingCopy(element, box, 'is-leaving');
        const leaving = copy.animate([{ opacity: 1 }, { opacity: 1, offset: .35 }, { opacity: 0 }], { duration: 300, easing: 'ease-out' });
        leaving.onfinish = leaving.oncancel = () => copy.remove();
      }
    }
    landing?.clear();
    this.animations = start.map(run => run());
  }

  componentWillUnmount() { this.animations.forEach(animation => animation.cancel()); }

  render() {
    const { as: Tag = 'div', order: _order, scene: _scene, landing: _landing, fadeOut: _fadeOut, rootRef, children, ...rest } = this.props;
    const ref = (element: HTMLDivElement | null) => {
      this.root.current = element;
      if (rootRef) rootRef.current = element;
    };
    return <Tag ref={ref} {...rest}>{children}</Tag>;
  }
}
