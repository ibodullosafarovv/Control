import type { NavTab } from '../components/navigation';

export const MAX_WORKSPACE_PANES = 3;

export interface WorkspacePane {
  id: number;
  tab: NavTab;
}

export interface WorkspacePanesState {
  panes: WorkspacePane[];
  focusedPaneId: number;
  nextPaneId: number;
}

export type WorkspacePanesAction =
  | { type: 'navigate'; tab: NavTab }
  | { type: 'open'; tab: NavTab }
  | { type: 'place'; tab: NavTab; side: 'left' | 'right' }
  | { type: 'focus'; paneId: number }
  | { type: 'close'; paneId: number }
  | { type: 'move'; paneId: number; toIndex: number };

// Launcher and Tasks render the same destination and cannot occupy two panes.
function canonicalTab(tab: NavTab): NavTab {
  return tab === 'launcher' ? 'tasks' : tab;
}

export function initialWorkspacePanes(tab: NavTab): WorkspacePanesState {
  return { panes: [{ id: 0, tab: canonicalTab(tab) }], focusedPaneId: 0, nextPaneId: 1 };
}

export function workspacePanesReducer(state: WorkspacePanesState, action: WorkspacePanesAction): WorkspacePanesState {
  switch (action.type) {
    case 'place': {
      const tab = canonicalTab(action.tab);
      const existing = state.panes.find((pane) => pane.tab === tab);
      if (!existing && state.panes.length >= MAX_WORKSPACE_PANES) return state;
      const pane = existing ?? { id: state.nextPaneId, tab };
      const panes = state.panes.filter((item) => item.id !== pane.id);
      if (action.side === 'left') panes.unshift(pane); else panes.push(pane);
      return { panes, focusedPaneId: pane.id, nextPaneId: state.nextPaneId + (existing ? 0 : 1) };
    }
    case 'navigate':
    case 'open': {
      const tab = canonicalTab(action.tab);
      const existing = state.panes.find((pane) => pane.tab === tab);
      if (existing) return existing.id === state.focusedPaneId ? state : { ...state, focusedPaneId: existing.id };
      if (action.type === 'navigate') {
        return { ...state, panes: state.panes.map((pane) => pane.id === state.focusedPaneId ? { ...pane, tab } : pane) };
      }
      if (state.panes.length >= MAX_WORKSPACE_PANES) return state;
      const pane = { id: state.nextPaneId, tab };
      const index = state.panes.findIndex((item) => item.id === state.focusedPaneId);
      const panes = [...state.panes];
      panes.splice(index + 1, 0, pane);
      return { panes, focusedPaneId: pane.id, nextPaneId: state.nextPaneId + 1 };
    }
    case 'focus':
      return state.focusedPaneId === action.paneId || !state.panes.some((pane) => pane.id === action.paneId)
        ? state : { ...state, focusedPaneId: action.paneId };
    case 'close': {
      const index = state.panes.findIndex((pane) => pane.id === action.paneId);
      if (index < 0 || state.panes.length === 1) return state;
      const panes = state.panes.filter((pane) => pane.id !== action.paneId);
      const focusedPaneId = state.focusedPaneId === action.paneId
        ? panes[Math.min(index, panes.length - 1)].id : state.focusedPaneId;
      return { ...state, panes, focusedPaneId };
    }
    case 'move': {
      const from = state.panes.findIndex((pane) => pane.id === action.paneId);
      if (from < 0 || !Number.isInteger(action.toIndex)) return state;
      const to = Math.max(0, Math.min(action.toIndex, state.panes.length - 1));
      if (from === to) return state;
      const panes = [...state.panes];
      const [pane] = panes.splice(from, 1);
      panes.splice(to, 0, pane);
      return { ...state, panes };
    }
  }
}
