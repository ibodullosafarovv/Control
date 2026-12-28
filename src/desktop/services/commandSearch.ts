export interface SearchCommand {
  title: string;
  category: string;
  subtitle?: string;
  /** Starts a timer and blocking, so it is never the automatic choice. */
  startsSession?: boolean;
}

/**
 * Matches in the order shown, and which one Enter runs. `selected` is -1 when
 * the only matches would start a session: that needs a deliberate choice.
 */
export function searchCommands<T extends SearchCommand>(items: T[], query: string): { results: T[]; selected: number } {
  const wanted = query.trim().toLowerCase();
  const matches = items.filter(item => !wanted ||
    [item.title, item.category, item.subtitle ?? ''].some(text => text.toLowerCase().includes(wanted)));
  const results = [...matches.filter(item => !item.startsSession), ...matches.filter(item => item.startsSession)];
  const exact = wanted ? results.findIndex(item => item.title.toLowerCase() === wanted) : -1;
  return { results, selected: exact >= 0 ? exact : results.length && !results[0].startsSession ? 0 : -1 };
}
