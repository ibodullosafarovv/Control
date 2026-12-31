import React from 'react';
import { motionOff } from '../hooks/motionOff';

/** How a page arrives: over the old one, or by hand, when the swipe moves it. */
export type Enter = { kind: 'fade' } | { kind: 'swipe' };

interface PageStageProps {
  page: string;
  enter?: Enter;
  /** Pages next to this one while a swipe moves them. */
  beside: string[];
  children: (page: string) => React.ReactNode;
}
interface PageStageState { page: string; leaving: string[] }
interface Place { x: number; opacity: number }

const FADE_MS = 160;

/**
 * Shows one page, and the one before it until the change has finished, so
 * nothing goes blank. A class, because only getSnapshotBeforeUpdate can read
 * where the pages are right before they change. That is also what lets a second
 * change continue from wherever the first one got.
 */
export class PageStage extends React.Component<PageStageProps, PageStageState> {
  state: PageStageState = { page: this.props.page, leaving: [] };
  private root = React.createRef<HTMLDivElement>();
  private animations: Animation[] = [];

  static getDerivedStateFromProps({ page, enter }: PageStageProps, state: PageStageState): PageStageState | null {
    if (page === state.page) return null;
    return { page, leaving: motionOff() || enter?.kind === 'swipe' ? [] : [...state.leaving.filter(item => item !== page), state.page] };
  }

  private pages() {
    return [...this.root.current!.querySelectorAll<HTMLElement>(':scope > [data-page]')];
  }

  getSnapshotBeforeUpdate(_props: PageStageProps, previous: PageStageState): Map<string, Place> | null {
    if (previous.page === this.state.page || motionOff() || this.props.enter?.kind === 'swipe') return null;
    return new Map(this.pages().map(element => {
      const style = getComputedStyle(element);
      return [element.dataset.page!, { x: parseFloat(style.translate) || 0, opacity: Number(style.opacity) }];
    }));
  }

  componentDidUpdate(_props: PageStageProps, previous: PageStageState, before: Map<string, Place> | null) {
    if (previous.page === this.state.page) return;
    const { page } = this.state;
    this.animations.forEach(animation => animation.cancel());
    this.animations = [];
    if (this.props.enter?.kind === 'swipe') return;
    const pages = this.pages();
    pages.forEach(element => { element.style.translate = ''; });
    if (!before) return;

    const old = before.get(previous.page) ?? { x: 0, opacity: 1 };
    const known = before.has(page) && previous.leaving.includes(page);
    const play = (element: HTMLElement, frames: Keyframe[], duration: number, easing: string) =>
      this.animations.push(element.animate(frames, { duration, easing, fill: 'both' }));

    // Every page has its own background, so the old one stays whole underneath.
    for (const element of pages) {
      const id = element.dataset.page!;
      if (id !== page) {
        const x = before.get(id)?.x;
        if (x) play(element, [{ translate: `${x}px` }, { translate: `${x}px` }], FADE_MS, 'linear');
      } else {
        play(element, [{ opacity: known ? 1 - old.opacity : 0 }, { opacity: 1 }], FADE_MS, 'ease-out');
      }
    }

    const running = this.animations;
    void Promise.all(running.map(animation => animation.finished)).then(() => {
      if (this.animations !== running || !this.root.current) return;
      running.forEach(animation => animation.cancel());
      this.animations = [];
      this.setState({ leaving: [] });
    }, () => undefined);
  }

  componentWillUnmount() { this.animations.forEach(animation => animation.cancel()); }

  render() {
    const { beside, children } = this.props;
    const { page, leaving } = this.state;
    // A steady order, because moving a page in the document would reset its scrolling.
    const shown = [...new Set([page, ...leaving, ...beside])].sort();
    return (
      <div ref={this.root} className="control-pages">
        {shown.map(id => {
          const active = id === page;
          return (
            <div key={id} data-page={id} data-page-active={active || undefined} data-section={id}
              className="control-page" inert={!active} aria-hidden={!active || undefined}>
              {children(id)}
            </div>
          );
        })}
      </div>
    );
  }
}
