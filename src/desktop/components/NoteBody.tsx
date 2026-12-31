import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import { deleteCharBackward, deleteCharForward, history, historyKeymap, redo, standardKeymap, undo } from '@codemirror/commands';
import { defineLanguageFacet, Language, syntaxTree } from '@codemirror/language';
import { EditorState, Prec, RangeSet, Transaction, type ChangeSpec, type Line, type Range } from '@codemirror/state';
import { Decoration, EditorView, keymap, placeholder, ViewPlugin, WidgetType, type Command, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { Autolink, parser, Strikethrough, Table } from '@lezer/markdown';
import type { SyntaxNodeRef } from '@lezer/common';
import { tr } from '../language';
import { isRule, lineMark, linkAddress, nextMark, type LineMark } from '../services/noteMarkdown';
import { closersAhead, closing, emptyPair, emptyStyle, typeSign } from '../services/noteTyping';

export interface NoteBodyHandle { focus: (at: number) => void }

interface NoteBodyProps {
  ref?: Ref<NoteBodyHandle>;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  /** Up from the first line. */
  onLeave: () => void;
  /** Backspace at the very start. */
  onJoin: () => void;
}

// Without these, "text" with a "-" under it would flash up as a heading, and a line set in would turn into code.
const markdown = new Language(defineLanguageFacet(), parser.configure([
  Autolink, Strikethrough, Table, { remove: ['SetextHeading', 'IndentedCode', 'HTMLBlock'] },
]), [], 'markdown');

function inCode(state: EditorState, line: Line): boolean {
  for (let node: ReturnType<typeof nodeAt> | null = nodeAt(state, line); node; node = node.parent) if (node.name === 'FencedCode') return true;
  return false;
}
const nodeAt = (state: EditorState, line: Line) => syntaxTree(state).resolveInner(line.from + /^\s*/.exec(line.text)![0].length, 1);

const markOf = (state: EditorState, line: Line): LineMark | null => {
  const mark = lineMark(line.text);
  return mark && !inCode(state, line) ? mark : null;
};

class Marker extends WidgetType {
  constructor(readonly text: string, readonly done?: boolean) { super(); }
  eq(other: Marker) { return other.text === this.text && other.done === this.done; }
  ignoreEvent() { return this.done !== undefined; }
  toDOM(view: EditorView) {
    const marker = document.createElement('span');
    marker.className = this.text === '•' && this.done === undefined ? 'md-marker md-bullet' : 'md-marker';
    if (this.done === undefined) {
      marker.textContent = this.text;
      return marker;
    }
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.tabIndex = -1;
    box.checked = this.done;
    box.setAttribute('aria-label', tr("Done"));
    // The caret stays where it was.
    box.onmousedown = event => event.preventDefault();
    box.onclick = event => {
      event.preventDefault();
      toggleTask(view, view.state.doc.lineAt(view.posAtDOM(marker)));
    };
    marker.append(box);
    return marker;
  }
}

class Rule extends WidgetType {
  eq() { return true; }
  toDOM() {
    const rule = document.createElement('span');
    rule.className = 'md-rule';
    return rule;
  }
}

const hidden = Decoration.replace({});
const rule = Decoration.replace({ widget: new Rule() });
const sign = Decoration.mark({ class: 'md-sign' });
const style = (name: string) => Decoration.mark({ class: name });
const INLINE: Record<string, Decoration> = {
  StrongEmphasis: style('md-strong'), Emphasis: style('md-em'), Strikethrough: style('md-strike'), InlineCode: style('md-code'),
};

function dress(view: EditorView, held: boolean, before: string): { all: DecorationSet; marks: DecorationSet; shown: string } {
  const { state } = view;
  const { doc } = state;
  const all: Range<Decoration>[] = [];
  const marks: Range<Decoration>[] = [];
  const shown: string[] = [];
  /** The signs of what the caret is in can be seen, so they can be changed. Nothing moves while the mouse is down. */
  const touched = (from: number, to: number) => {
    const key = `${from}`;
    const yes = held ? before.split(' ').includes(key) : view.hasFocus && state.selection.ranges.some(range => range.from <= to && range.to >= from);
    if (yes) shown.push(key);
    return yes;
  };
  const hide = (from: number, to: number) => { if (to > from && doc.lineAt(from).to >= to) all.push(hidden.range(from, to)); };
  const link = (from: number, to: number, address: string | null) => {
    if (to > from) all.push(Decoration.mark({ class: 'md-link', attributes: address ? { 'data-url': address, title: address } : {} }).range(from, to));
  };

  const inline = (node: SyntaxNodeRef) => {
    const { name, from, to } = node;
    if (name === 'FencedCode' || name === 'Table') {
      const [first, last] = [doc.lineAt(from).number, doc.lineAt(to).number];
      const [top, bottom] = [doc.lineAt(Math.max(from, view.viewport.from)).number, doc.lineAt(Math.min(to, view.viewport.to)).number];
      for (let number = top; number <= bottom; number++) {
        const edges = `${number === first ? ' md-pre-first' : ''}${number === last ? ' md-pre-last' : ''}`;
        all.push(Decoration.line({ class: name === 'Table' ? 'md-table' : `md-pre${edges}` }).range(doc.line(number).from));
      }
      return;
    }
    if (name === 'CodeMark' && node.node.parent?.name === 'FencedCode') all.push(sign.range(from, to));
    if (INLINE[name]) {
      all.push(INLINE[name].range(from, to));
      if (touched(from, to)) return;
      for (let child = node.node.firstChild; child; child = child.nextSibling) if (/Mark$/.test(child.name)) hide(child.from, child.to);
    } else if (name === 'Escape' && !touched(from, to)) hide(from, from + 1);
    else if (name === 'Link' || name === 'Autolink') {
      const url = node.node.getChild('URL');
      const ends = node.node.getChildren('LinkMark');
      if (!url || ends.length < 2) return;
      const seen = touched(from, to);
      const address = seen ? null : linkAddress(doc.sliceString(url.from, url.to));
      link(ends[0].to, ends[1].from, address);
      if (seen || ends[1].from === ends[0].to) return;
      hide(ends[0].from, ends[0].to);
      hide(ends[1].from, to);
    } else if (name === 'URL' && !['Link', 'Autolink', 'Image', 'LinkReference'].includes(node.node.parent?.name ?? '')) {
      link(from, to, touched(from, to) ? null : linkAddress(doc.sliceString(from, to)));
    }
  };

  const quoted = (number: number) => number > 0 && number <= doc.lines && !!markOf(state, doc.line(number))?.quote;

  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to;) {
      const line = doc.lineAt(at);
      at = line.to + 1;
      const mark = markOf(state, line);
      if (mark) {
        const { list } = mark;
        const names = [
          mark.heading && `md-h md-h${mark.heading}`, mark.quote && 'md-quote', mark.quote && !quoted(line.number - 1) && 'md-quote-first', mark.quote && !quoted(line.number + 1) && 'md-quote-last', list && 'md-list', list?.done && 'md-done',
        ].filter(Boolean).join(' ');
        all.push(Decoration.line({ attributes: { class: names, ...(list ? { style: `--depth:${mark.depth}` } : {}) } }).range(line.from));
        const text = list && (/\d/.test(list.marker) ? list.marker : '•');
        const cover = (text ? Decoration.replace({ widget: new Marker(text, list?.done) }) : hidden).range(line.from, line.from + mark.end);
        all.push(cover);
        marks.push(cover);
      } else if (isRule(line.text) && !inCode(state, line) && !touched(line.from, line.to)) all.push(rule.range(line.from, line.to));
    }
    syntaxTree(state).iterate({ from, to, enter: inline });
  }
  return { all: Decoration.set(all, true), marks: RangeSet.of(marks, true), shown: shown.join(' ') };
}

const dressed = ViewPlugin.fromClass(class {
  all: DecorationSet;
  marks: DecorationSet;
  shown: string;
  held = false;
  release: () => void;
  constructor(readonly view: EditorView) {
    ({ all: this.all, marks: this.marks, shown: this.shown } = dress(view, false, ''));
    this.release = () => {
      if (!this.held) return;
      this.held = false;
      view.dispatch({});
    };
    window.addEventListener('mouseup', this.release);
    window.addEventListener('blur', this.release);
  }
  update(update: ViewUpdate) {
    if (update.docChanged) this.held = false;
    ({ all: this.all, marks: this.marks, shown: this.shown } = dress(update.view, this.held, this.shown));
  }
  destroy() {
    window.removeEventListener('mouseup', this.release);
    window.removeEventListener('blur', this.release);
  }
}, {
  decorations: plugin => plugin.all,
  provide: plugin => EditorView.atomicRanges.of(view => view.plugin(plugin)?.marks ?? Decoration.none),
  eventHandlers: {
    mousedown(event) {
      const link = (event.target as HTMLElement).closest?.('[data-url]');
      if (link && event.button === 0) {
        event.preventDefault();
        return true;
      }
      this.held = event.button === 0;
      return false;
    },
    click(event) {
      const url = (event.target as HTMLElement).closest?.<HTMLElement>('[data-url]')?.dataset.url;
      if (url) void window.controlAPI?.openLink?.(url).catch(() => undefined);
      return !!url;
    },
  },
});

/** The caret never rests in front of a sign that cannot be seen. */
const keepOut = EditorState.transactionFilter.of(transaction => {
  const caret = transaction.selection?.main;
  if (!caret?.empty || transaction.docChanged) return transaction;
  const line = transaction.startState.doc.lineAt(caret.head);
  const mark = markOf(transaction.startState, line);
  return mark && caret.head < line.from + mark.end ? [transaction, { selection: { anchor: line.from + mark.end } }] : transaction;
});

/** Where the caret is, when nothing is selected. */
function place(state: EditorState) {
  const { main } = state.selection;
  if (!main.empty) return null;
  const line = state.doc.lineAt(main.head);
  const mark = markOf(state, line);
  return { at: main.head, line, mark, start: line.from + (mark?.end ?? 0) };
}

function toggleTask(view: EditorView, line: Line): boolean {
  const mark = markOf(view.state, line);
  if (mark?.list?.done === undefined) return false;
  const box = line.from + mark.end - 3;
  view.dispatch({ changes: { from: box, to: box + 1, insert: mark.list.done ? ' ' : 'x' }, userEvent: 'input' });
  return true;
}

/** Brackets and style signs close themselves, and typing the closing one steps over it. */
const typing = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  const { main } = state.selection;
  if (text.length !== 1 || view.composing || from !== main.from || to !== main.to) return false;
  const line = state.doc.lineAt(from);
  if (!main.empty) {
    const close = closing(text);
    if (!close || to > line.to) return false;
    view.dispatch({ changes: [{ from, insert: text }, { from: to, insert: close }], selection: { anchor: from + 1, head: to + 1 }, userEvent: 'input.type' });
    return true;
  }
  const [before, after] = [state.sliceDoc(line.from, from), state.sliceDoc(from, line.to)];
  const block = inCode(state, line);
  // The end of a code block that is there already.
  if (block && text === '`' && before === '``' && !after && line.number < state.doc.lines) {
    const next = state.doc.line(line.number + 1);
    if (next.text === '```') {
      view.dispatch({ changes: { from: line.from, to: next.from }, selection: { anchor: line.from + 3 }, userEvent: 'input.type' });
      return true;
    }
  }
  const node = syntaxTree(state).resolveInner(from, -1);
  const typed = typeSign(before, after, text, block || (node.name === 'InlineCode' && node.to > from));
  if (!typed) return false;
  view.dispatch('over' in typed
    ? { selection: { anchor: from + typed.over }, userEvent: 'select' }
    : { changes: { from, to: from + (typed.drop ?? 0), insert: typed.insert }, selection: { anchor: from + typed.caret }, scrollIntoView: true, userEvent: 'input.type' });
  return true;
});

/** Leave the signs that close themselves. At the end of a line only, or from anywhere. */
const stepOut = (atEnd: boolean): Command => view => {
  const now = place(view.state);
  if (!now || inCode(view.state, now.line)) return false;
  const [before, after] = [view.state.sliceDoc(now.line.from, now.at), view.state.sliceDoc(now.at, now.line.to)];
  const empty = emptyStyle(before, after);
  if (atEnd && empty && empty === after.length) {
    // Three on their own are a line across the page; fewer were never used.
    const from = empty > 2 && before.trim().length === empty ? now.at : now.at - empty;
    view.dispatch({ changes: { from, to: now.at + empty }, userEvent: 'delete' });
    return false;
  }
  const ahead = empty ? 0 : closersAhead(before, after);
  if (!ahead || (atEnd && ahead < after.length)) return false;
  view.dispatch({ selection: { anchor: now.at + ahead }, userEvent: 'select' });
  return !atEnd;
};

const enter: Command = view => {
  const now = place(view.state);
  if (!now?.mark || now.at < now.start) return false;
  const { at, line, mark, start } = now;
  const change = (changes: ChangeSpec, anchor: number) => {
    view.dispatch({ changes, selection: { anchor }, scrollIntoView: true, userEvent: 'input' });
    return true;
  };
  // Enter on an empty line of a list ends the list.
  if (!mark.heading && line.to === start) return change({ from: line.from, to: line.to }, line.from);
  if (mark.heading) return at === start && line.to > start ? change({ from: line.from, insert: '\n' }, start + 1) : false;
  const next = nextMark(line.text, mark);
  const changes: ChangeSpec[] = [{ from: at, insert: `\n${next}` }];
  // The numbers after a new one move up.
  if (mark.list && /\d/.test(mark.list.marker)) {
    let number = parseInt(mark.list.marker, 10) + 1;
    for (let index = line.number + 1; index <= view.state.doc.lines; index++) {
      const later = view.state.doc.line(index);
      const other = lineMark(later.text);
      if (!other?.list || other.depth < mark.depth) break;
      if (other.depth > mark.depth) continue;
      if (parseInt(other.list.marker, 10) !== number) break;
      const from = later.from + other.list.start;
      changes.push({ from, to: from + String(number).length, insert: String(++number) });
    }
  }
  return change(changes, at + 1 + next.length);
};

const backspace: Command = view => {
  const now = place(view.state);
  if (now && emptyPair(view.state.sliceDoc(now.line.from, now.at), view.state.sliceDoc(now.at, now.line.to))) {
    view.dispatch({ changes: { from: now.at - 1, to: now.at + 1 }, userEvent: 'delete.backward' });
    return true;
  }
  if (!now?.mark || now.at !== now.start) return deleteCharBackward(view);
  view.dispatch({ changes: { from: now.line.from, to: now.start }, userEvent: 'delete.backward' });
  return true;
};

/** Joining the next line leaves its sign behind. */
const forward: Command = view => {
  const now = place(view.state);
  if (now && now.at === now.line.to && now.line.number < view.state.doc.lines) {
    const next = view.state.doc.line(now.line.number + 1);
    const mark = markOf(view.state, next);
    if (mark) {
      view.dispatch({ changes: { from: now.at, to: next.from + mark.end }, userEvent: 'delete.forward' });
      return true;
    }
  }
  return deleteCharForward(view);
};

const left: Command = view => {
  const now = place(view.state);
  if (!now?.mark || now.at !== now.start) return false;
  if (now.line.from) view.dispatch({ selection: { anchor: now.line.from - 1 }, scrollIntoView: true, userEvent: 'select' });
  return true;
};

const shift = (out: boolean): Command => view => {
  const { state } = view;
  const { from, to } = state.selection.main;
  const [first, last] = [state.doc.lineAt(from), state.doc.lineAt(to)];
  const mark = markOf(state, first);
  if (!mark?.list || (out && !mark.depth)) return false;
  const above = first.number > 1 ? markOf(state, state.doc.line(first.number - 1)) : null;
  // One step in is as far as a line can go below the one above it.
  if (!out && (!above?.list || above.depth < mark.depth)) return true;
  const changes: ChangeSpec[] = [];
  for (let number = first.number; number <= last.number; number++) {
    const line = state.doc.line(number);
    const list = markOf(state, line)?.list;
    if (!list) continue;
    const start = line.from + list.start;
    const step = /(?:\t| {1,2})$/.exec(line.text.slice(0, list.start))?.[0].length ?? 0;
    if (!out) changes.push({ from: start, insert: '\t' });
    else if (step) changes.push({ from: start - step, to: start });
  }
  view.dispatch({ changes, userEvent: out ? 'delete.dedent' : 'input.indent' });
  return true;
};

/** Put the sign on both sides of what is selected, or take it off again. */
const wrap = (mark: string): Command => view => {
  const { state } = view;
  const { from, to } = state.selection.main;
  const size = mark.length;
  const text = state.sliceDoc(from, to);
  if (text.includes('\n')) return true;
  const outside = state.sliceDoc(from - size, from) === mark && state.sliceDoc(to, to + size) === mark &&
    (size > 1 || state.sliceDoc(from - 2, from) !== '**' || state.sliceDoc(from - 3, from) === '***');
  view.dispatch(outside
    ? { changes: [{ from: from - size, to: from }, { from: to, to: to + size }], userEvent: 'delete' }
    : { changes: [{ from, insert: mark }, { from: to, insert: mark }], selection: { anchor: from + size, head: to + size }, userEvent: 'input' });
  return true;
};

/** The text of a note. Markdown is styled as it is typed; what is saved stays plain Markdown. */
export function NoteBody({ ref, value, onChange, onBlur, onLeave, onJoin }: NoteBodyProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  /** The text the page and the editor last agreed on. */
  const agreed = useRef(value);
  const change = useEffectEvent((text: string) => {
    agreed.current = text;
    onChange(text);
  });
  const blur = useEffectEvent(() => onBlur());
  const leave = useEffectEvent(() => onLeave());
  const join = useEffectEvent(() => onJoin());

  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: agreed.current,
        extensions: [
          markdown, history(), dressed, keepOut, typing, EditorView.lineWrapping, placeholder(tr("Write")),
          EditorView.contentAttributes.of({ 'aria-label': tr("Note content"), spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' }),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !update.transactions.some(item => item.annotation(Transaction.remote))) change(update.state.doc.toString());
          }),
          EditorView.domEventHandlers({ blur: () => { blur(); } }),
          Prec.high(keymap.of([
            { key: 'Enter', run: stepOut(true) },
            { key: 'Enter', run: enter },
            { key: 'Mod-Enter', run: view => toggleTask(view, view.state.doc.lineAt(view.state.selection.main.head)) },
            { key: 'Backspace', run: view => {
              const now = place(view.state);
              if (!now || now.at || now.mark) return backspace(view);
              join();
              return true;
            } },
            { key: 'Delete', run: forward },
            { key: 'ArrowLeft', run: left },
            { key: 'ArrowUp', run: view => {
              const now = place(view.state);
              if (!now || now.line.number > 1) return false;
              const [here, top] = [view.coordsAtPos(now.at), view.coordsAtPos(now.start)];
              if (here && top && here.top - top.top > 4) return false;
              leave();
              return true;
            } },
            { key: 'Tab', run: stepOut(false) },
            { key: 'Tab', run: shift(false), shift: shift(true) },
            { key: 'Mod-b', run: wrap('**') },
            { key: 'Mod-i', run: wrap('*') },
          ])),
          keymap.of([{ key: 'Mod-Shift-z', run: redo }, { key: 'Mod-z', run: undo }, ...historyKeymap, ...standardKeymap]),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  // Undo, or another app, changed the note. Only the part that differs is replaced, so the caret keeps its place.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || value === agreed.current) return;
    agreed.current = value;
    const now = view.state.doc.toString();
    const next = value.replace(/\r\n?/g, '\n');
    let from = 0;
    while (from < now.length && from < next.length && now[from] === next[from]) from++;
    let end = 0;
    while (end < now.length - from && end < next.length - from && now[now.length - 1 - end] === next[next.length - 1 - end]) end++;
    view.dispatch({
      changes: { from, to: now.length - end, insert: next.slice(from, next.length - end) },
      annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
    });
  }, [value]);

  useImperativeHandle(ref, () => ({
    focus: at => {
      const view = viewRef.current;
      if (!view) return;
      view.focus();
      view.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) }, scrollIntoView: true });
    },
  }), []);

  return (
    <div ref={host} className="note-body" onMouseDown={event => {
      const view = viewRef.current;
      // The empty space below the text belongs to its end.
      if (!view || view.contentDOM.contains(event.target as Node)) return;
      event.preventDefault();
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
    }} />
  );
}
