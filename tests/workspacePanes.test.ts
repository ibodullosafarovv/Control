import { describe, expect, it } from 'vitest';
import { initialWorkspacePanes, workspacePanesReducer as reduce } from '../src/desktop/services/workspacePanes';

describe('workspace panes', () => {
  it('opens adjacent panes, focuses existing destinations and enforces the limit', () => {
    let state = initialWorkspacePanes('timer');
    state = reduce(state, { type: 'open', tab: 'tasks' });
    state = reduce(state, { type: 'open', tab: 'notes' });
    expect(state.panes.map((pane) => pane.tab)).toEqual(['timer', 'tasks', 'notes']);
    const full = state;
    expect(reduce(state, { type: 'open', tab: 'planner' })).toBe(full);
    state = reduce(state, { type: 'open', tab: 'launcher' });
    expect(state.focusedPaneId).toBe(1);
    expect(state.panes).toHaveLength(3);
  });

  it('navigates the focused pane without duplicating an existing destination', () => {
    let state = initialWorkspacePanes('timer');
    state = reduce(state, { type: 'open', tab: 'tasks' });
    state = reduce(state, { type: 'navigate', tab: 'notes' });
    expect(state.panes.map((pane) => pane.tab)).toEqual(['timer', 'notes']);
    state = reduce(state, { type: 'navigate', tab: 'timer' });
    expect(state.focusedPaneId).toBe(0);
    expect(state.panes.map((pane) => pane.tab)).toEqual(['timer', 'notes']);
  });

  it('reorders panes and chooses a neighbor when closing the focused pane', () => {
    let state = initialWorkspacePanes('timer');
    state = reduce(state, { type: 'open', tab: 'tasks' });
    state = reduce(state, { type: 'open', tab: 'notes' });
    state = reduce(state, { type: 'move', paneId: 2, toIndex: 0 });
    expect(state.panes.map((pane) => pane.id)).toEqual([2, 0, 1]);
    state = reduce(state, { type: 'close', paneId: 2 });
    expect(state.focusedPaneId).toBe(0);
    state = reduce(state, { type: 'close', paneId: 1 });
    expect(reduce(state, { type: 'close', paneId: 0 })).toBe(state);
    state = reduce(state, { type: 'open', tab: 'planner' });
    expect(state.panes[1].id).toBe(3);
  });

  it('ignores stale pane ids and invalid moves', () => {
    const state = initialWorkspacePanes('timer');
    expect(reduce(state, { type: 'focus', paneId: 99 })).toBe(state);
    expect(reduce(state, { type: 'close', paneId: 99 })).toBe(state);
    expect(reduce(state, { type: 'move', paneId: 0, toIndex: NaN })).toBe(state);
  });

  it('places new or existing destinations at either edge without exceeding three panes', () => {
    let state = initialWorkspacePanes('timer');
    state = reduce(state, { type: 'place', tab: 'tasks', side: 'left' });
    state = reduce(state, { type: 'place', tab: 'notes', side: 'right' });
    expect(state.panes.map((pane) => pane.tab)).toEqual(['tasks', 'timer', 'notes']);
    expect(reduce(state, { type: 'place', tab: 'planner', side: 'left' })).toBe(state);
    state = reduce(state, { type: 'place', tab: 'notes', side: 'left' });
    expect(state.panes.map((pane) => pane.tab)).toEqual(['notes', 'tasks', 'timer']);
    expect(state.focusedPaneId).toBe(2);
  });
});
