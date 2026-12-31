import React from 'react';
import { motionOff } from '../hooks/motionOff';

interface TurnProps {
  /** A number that grows with time, such as the day. The sheet slides when it changes. */
  at: number;
  className: string;
  children: React.ReactNode;
}

const DURATION = 380;
const EASE = 'cubic-bezier(.16, 1, .3, 1)';

/**
 * Slides days and weeks sideways like sheets of paper. The old sheet is a
 * picture of itself, taken right before it changes, so pressing an arrow again
 * halfway continues from there.
 */
export class Turn extends React.Component<TurnProps> {
  private root = React.createRef<HTMLDivElement>();
  private sheet = React.createRef<HTMLDivElement>();
  private leaving: HTMLElement[] = [];
  private animations: Animation[] = [];

  getSnapshotBeforeUpdate(previous: TurnProps) {
    if (previous.at === this.props.at || motionOff()) return null;
    return this.sheet.current!.cloneNode(true) as HTMLElement;
  }

  componentDidUpdate(previous: TurnProps, _state: unknown, copy: HTMLElement | null) {
    if (previous.at === this.props.at) return;
    const [root, sheet] = [this.root.current!, this.sheet.current!];
    const left = root.getBoundingClientRect().left;
    const offset = (element: HTMLElement) => element.getBoundingClientRect().left - left;
    const from = offset(sheet);
    const places = this.leaving.map(offset);
    this.animations.forEach(animation => animation.cancel());
    this.animations = [];
    if (!copy) return this.clear();
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    for (const name of ['id', 'data-glide', 'data-current-time']) {
      copy.querySelectorAll(`[${name}]`).forEach(element => element.removeAttribute(name));
    }
    root.append(copy);
    const shift = Math.sign(this.props.at - previous.at) * root.clientWidth;
    const slide = (element: HTMLElement, start: number, end: number) =>
      this.animations.push(element.animate([{ translate: `${start}px` }, { translate: `${end}px` }], { duration: DURATION, easing: EASE, fill: 'both' }));
    this.leaving.forEach((element, index) => slide(element, places[index], places[index] - from - shift));
    slide(copy, from, -shift);
    slide(sheet, from + shift, 0);
    this.leaving.push(copy);
    root.dataset.turning = '';
    const running = this.animations;
    void Promise.all(running.map(animation => animation.finished)).then(() => {
      if (this.animations !== running) return;
      running.forEach(animation => animation.cancel());
      this.clear();
    }, () => undefined);
  }

  private clear() {
    this.leaving.forEach(element => element.remove());
    this.leaving = [];
    delete this.root.current?.dataset.turning;
  }

  componentWillUnmount() { this.animations.forEach(animation => animation.cancel()); }

  render() {
    return (
      <div ref={this.root} className={`control-turn ${this.props.className}`}>
        <div ref={this.sheet} className="control-sheet">{this.props.children}</div>
      </div>
    );
  }
}
