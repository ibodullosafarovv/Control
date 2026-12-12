export type UpdatePhase =
  | { phase: 'unavailable' | 'idle' | 'checking' | 'current' }
  | { phase: 'downloading'; target: string; percent: number }
  | { phase: 'ready' | 'installing'; target: string }
  | { phase: 'error'; message: string };

export type SoftwareUpdateStatus = UpdatePhase & {
  version: string;
  lastCheck: number | null;
};
