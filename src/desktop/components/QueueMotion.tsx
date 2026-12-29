import React from 'react';

interface QueueMotionProps {
  /** Changes whenever the tasks or their order do. */
  order: unknown;
  dragging: boolean;
  children: React.ReactNode;
}

const measure = (section: HTMLElement) => {
  // Relative to the list, so scrolling never looks like a reorder.
  const origin = section.getBoundingClientRect().top;
  return [...section.querySelectorAll<HTMLElement>('[data-queue-task-id]')].flatMap(row => {
    const rect = row.getBoundingClientRect();
    return rect.height ? [{ row, id: row.dataset.queueTaskId!, top: rect.top - origin, rect }] : [];
  });
};

/**
 * Slides task rows to their new places. A class, because only
 * getSnapshotBeforeUpdate can measure the rows right before they change. Older
 * positions are wrong: rows off screen have an estimated height until they are
 * scrolled into view, and resizing changes every height.
 */
export class QueueMotion extends React.Component<QueueMotionProps> {
  private section = React.createRef<HTMLElement>();
  private animations: Animation[] = [];

  getSnapshotBeforeUpdate(previous: QueueMotionProps): Map<string, number> | null {
    const section = this.section.current;
    if (!section || (previous.order === this.props.order && previous.dragging === this.props.dragging)) return null;
    if (this.props.dragging || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return new Map();
    return new Map(measure(section).map(({ id, top }) => [id, top]));
  }

  componentDidUpdate(_props: QueueMotionProps, _state: unknown, before: Map<string, number> | null) {
    const section = this.section.current;
    if (!before || !section) return;
    this.animations.forEach(animation => animation.cancel());
    // Finish all geometry reads before starting any animations.
    const moves = before.size ? measure(section).flatMap(({ row, id, top, rect }) => {
      const old = before.get(id);
      return old !== undefined && Math.abs(old - top) > 0.5 && rect.bottom > 0 && rect.top < window.innerHeight
        ? [{ row, delta: old - top }] : [];
    }) : [];
    this.animations = moves.map(({ row, delta }) => row.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }],
      { duration: 180, easing: 'ease-out' },
    ));
  }

  componentWillUnmount() { this.animations.forEach(animation => animation.cancel()); }

  render() {
    return <section ref={this.section} aria-labelledby="task-queue-heading" className="task-queue-section">{this.props.children}</section>;
  }
}
