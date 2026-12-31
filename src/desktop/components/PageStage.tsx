import React from 'react';
import { motionOff } from '../hooks/motionOff';

/** How a page arrives: over the old one, out of something on screen, or by hand, when the swipe moves it. */
export type Enter = { kind: 'fade' } | { kind: 'grow'; from: DOMRect } | { kind: 'swipe' };

interface PageStageProps {
  page: string;
  enter?: Enter;
  /** A page that keeps running while another one shows. */
  alive?: string;
  /** Pages next to this one while a swipe moves them. */
  beside: string[];
  sectionOf: (page: string) => string;
  children: (page: string, active: boolean) => React.ReactNode;
}
interface PageStageState { page: string; leaving: string[] }
interface Place { x: number; opacity: number }
interface Before { places: Map<string, Place>; ghost?: HTMLElement }

const FADE_MS = 160;
const GROW_MS = 480;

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
  private ghost?: HTMLElement;

  static getDerivedStateFromProps({ page, enter }: PageStageProps, state: PageStageState): PageStageState | null {
    if (page === state.page) return null;
    return { page, leaving: motionOff() || enter?.kind === 'swipe' ? [] : [...state.leaving.filter(item => item !== page), state.page] };
  }

  private pages() {
    return [...this.root.current!.querySelectorAll<HTMLElement>(':scope > [data-page]')];
  }

  getSnapshotBeforeUpdate(_props: PageStageProps, previous: PageStageState): Before | null {
    if (previous.page === this.state.page || motionOff() || this.props.enter?.kind === 'swipe') return null;
    const pages = this.pages();
    const places = new Map(pages.map(element => {
      const style = getComputedStyle(element);
      return [element.dataset.page!, { x: parseFloat(style.translate) || 0, opacity: Number(style.opacity) }];
    }));
    // A finished session is gone with the change, so a picture of it fades instead.
    const old = pages.find(element => element.dataset.page === previous.page);
    const ends = _props.alive === previous.page && this.props.alive !== previous.page;
    return { places, ghost: ends ? old?.cloneNode(true) as HTMLElement : undefined };
  }

  componentDidUpdate(_props: PageStageProps, previous: PageStageState, before: Before | null) {
    if (previous.page === this.state.page) return;
    const { page } = this.state;
    this.animations.forEach(animation => animation.cancel());
    this.animations = [];
    this.ghost?.remove();
    if (this.props.enter?.kind === 'swipe') return;
    const pages = this.pages();
    pages.forEach(element => { element.style.translate = ''; });
    if (!before) return;

    const enter = this.props.enter ?? { kind: 'fade' };
    const old = before.places.get(previous.page) ?? { x: 0, opacity: 1 };
    const known = before.places.has(page) && previous.leaving.includes(page);
    const play = (element: HTMLElement, frames: Keyframe[], duration: number, easing: string) =>
      this.animations.push(element.animate(frames, { duration, easing, fill: 'both' }));

    // Every page has its own background, so the old one stays whole underneath.
    for (const element of pages) {
      const id = element.dataset.page!;
      if (id !== page) {
        const x = before.places.get(id)?.x;
        if (x) play(element, [{ translate: `${x}px` }, { translate: `${x}px` }], FADE_MS, 'linear');
      } else if (enter.kind === 'grow') {
        const box = element.getBoundingClientRect();
        const { top, right, bottom, left } = enter.from;
        play(element, [
          { clipPath: `inset(${Math.max(0, top - box.top)}px ${Math.max(0, box.right - right)}px ${Math.max(0, box.bottom - bottom)}px ${Math.max(0, left - box.left)}px round 20px)` },
          { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
        ], GROW_MS, 'cubic-bezier(.32, .72, 0, 1)');
      } else {
        play(element, [{ opacity: known ? 1 - old.opacity : 0 }, { opacity: 1 }], FADE_MS, 'ease-out');
      }
    }
    if (before.ghost) {
      const ghost = before.ghost;
      delete ghost.dataset.page;
      delete ghost.dataset.pageActive;
      ghost.inert = true;
      ghost.setAttribute('aria-hidden', 'true');
      ghost.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
      this.root.current!.append(ghost);
      this.ghost = ghost;
      play(ghost, [{ opacity: old.opacity }, { opacity: 0 }], FADE_MS, 'ease-out');
    }

    const running = this.animations;
    void Promise.all(running.map(animation => animation.finished)).then(() => {
      if (this.animations !== running || !this.root.current) return;
      running.forEach(animation => animation.cancel());
      this.animations = [];
      this.ghost?.remove();
      this.ghost = undefined;
      this.setState({ leaving: [] });
    }, () => undefined);
  }

  componentWillUnmount() { this.animations.forEach(animation => animation.cancel()); }

  render() {
    const { alive, beside, sectionOf, children } = this.props;
    const { page, leaving } = this.state;
    // A steady order, because moving a page in the document would reset its scrolling.
    const shown = [...new Set([page, ...leaving, ...beside, ...(alive ? [alive] : [])])].sort();
    return (
      <div ref={this.root} className="control-pages">
        {shown.map(id => {
          const active = id === page;
          return (
            <div key={id} data-page={id} data-page-active={active || undefined} data-section={sectionOf(id)}
              className="control-page" inert={!active} aria-hidden={!active || undefined}
              hidden={!active && !leaving.includes(id) && !beside.includes(id)}>
              {children(id, active)}
            </div>
          );
        })}
      </div>
    );
  }
}
