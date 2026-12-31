import React from 'react';
import { motionOff } from '../hooks/motionOff';

/** How a page arrives: over the old one, pushed in from a side, or out of something on screen. */
export type Enter = { kind: 'fade' } | { kind: 'slide'; direction: 1 | -1 } | { kind: 'grow'; from: DOMRect };

interface PageStageProps {
  page: string;
  enter?: Enter;
  /** A page that keeps running while another one shows. */
  alive?: string;
  sectionOf: (page: string) => string;
  children: (page: string, active: boolean) => React.ReactNode;
}
interface PageStageState { page: string; leaving: string[] }
interface Place { x: number; opacity: number }
interface Before { places: Map<string, Place>; ghost?: HTMLElement }

const EASE = 'cubic-bezier(.16, 1, .3, 1)';
const FADE_MS = 140;
const SLIDE_MS = 420;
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
  /** Where each page lies on the strip, in page widths. */
  private spots = new Map<string, number>();
  private ghost?: HTMLElement;

  static getDerivedStateFromProps({ page }: PageStageProps, state: PageStageState): PageStageState | null {
    if (page === state.page) return null;
    return { page, leaving: motionOff() ? [] : [...state.leaving.filter(item => item !== page), state.page] };
  }

  private pages() {
    return [...this.root.current!.querySelectorAll<HTMLElement>(':scope > [data-page]')];
  }

  getSnapshotBeforeUpdate(_props: PageStageProps, previous: PageStageState): Before | null {
    if (previous.page === this.state.page || motionOff()) return null;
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
    const pages = this.pages();
    pages.forEach(element => { element.style.translate = ''; delete element.dataset.cover; });
    if (!before) { this.spots.clear(); return; }

    const enter = this.props.enter ?? { kind: 'fade' };
    const old = before.places.get(previous.page) ?? { x: 0, opacity: 1 };
    const oldSpot = this.spots.get(previous.page) ?? 0;
    this.spots.set(previous.page, oldSpot);
    const spot = enter.kind === 'slide' ? this.spots.get(page) ?? oldSpot + enter.direction : oldSpot;
    const known = this.spots.has(page) && before.places.has(page) && previous.leaving.includes(page);
    this.spots.set(page, spot);
    const width = this.root.current!.clientWidth;
    const play = (element: HTMLElement, frames: Keyframe[], duration: number, easing = EASE) =>
      this.animations.push(element.animate(frames, { duration, easing, fill: 'both' }));

    for (const element of pages) {
      const id = element.dataset.page!;
      if (id !== page && !this.state.leaving.includes(id)) continue;
      if (enter.kind === 'slide') {
        const from = id !== page || known ? before.places.get(id)!.x : old.x + (spot - oldSpot) * width;
        play(element, [{ translate: `${from}px` }, { translate: `${((this.spots.get(id) ?? oldSpot) - spot) * width}px` }], SLIDE_MS);
      } else if (id === page) {
        if (enter.kind === 'fade') {
          play(element, [{ opacity: known ? 1 - old.opacity : 0 }, { opacity: 1 }], FADE_MS, 'ease-out');
        } else {
          const box = element.getBoundingClientRect();
          const { top, right, bottom, left } = enter.from;
          element.dataset.cover = '';
          play(element, [
            { clipPath: `inset(${Math.max(0, top - box.top)}px ${Math.max(0, box.right - right)}px ${Math.max(0, box.bottom - bottom)}px ${Math.max(0, left - box.left)}px round 20px)` },
            { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
          ], GROW_MS, 'cubic-bezier(.32, .72, 0, 1)');
        }
      } else {
        const place = before.places.get(id) ?? old;
        const hold = { translate: `${place.x}px` };
        play(element, [{ ...hold, opacity: place.opacity }, { ...hold, opacity: enter.kind === 'fade' ? 0 : place.opacity }],
          enter.kind === 'fade' ? FADE_MS : GROW_MS, 'ease-out');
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
      this.spots.clear();
      this.pages().forEach(element => { delete element.dataset.cover; });
      this.setState({ leaving: [] });
    }, () => undefined);
  }

  componentWillUnmount() { this.animations.forEach(animation => animation.cancel()); }

  render() {
    const { alive, sectionOf, children } = this.props;
    const { page, leaving } = this.state;
    // A steady order, because moving a page in the document would reset its scrolling.
    const shown = [...new Set([page, ...leaving, ...(alive ? [alive] : [])])].sort();
    return (
      <div ref={this.root} className="control-pages">
        {shown.map(id => {
          const active = id === page;
          return (
            <div key={id} data-page={id} data-page-active={active || undefined} data-section={sectionOf(id)}
              className="control-page" inert={!active} aria-hidden={!active || undefined}
              hidden={!active && !leaving.includes(id)}>
              {children(id, active)}
            </div>
          );
        })}
      </div>
    );
  }
}
