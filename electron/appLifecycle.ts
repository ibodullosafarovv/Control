/**
 * Tiny hand-off queue shared by the fast bootstrap (`main.ts`) and the full
 * app (`appMain.ts`).
 *
 * The bootstrap must call `requestSingleInstanceLock()` before importing any
 * heavy module. Events that arrive during that short import window (a second
 * launch or a macOS `open-url`) are queued here instead of being lost.
 */

type OpenUrlHandler = (url: string) => void;
type SecondInstanceHandler = (argv: string[]) => void;

let openUrlHandler: OpenUrlHandler | null = null;
let secondInstanceHandler: SecondInstanceHandler | null = null;
const pendingUrls: string[] = [];
const pendingArgv: string[][] = [];

export function dispatchOpenUrl(url: string): void {
  if (typeof url !== 'string' || url.length > 250_000) return;
  if (openUrlHandler) openUrlHandler(url);
  else if (pendingUrls.length < 16) pendingUrls.push(url);
}

export function dispatchSecondInstance(argv: string[]): void {
  argv = argv.slice(0, 128).filter(arg => typeof arg === 'string' && arg.length <= 250_000 && /^control:\/\//i.test(arg)).slice(0, 1);
  if (secondInstanceHandler) secondInstanceHandler(argv);
  else if (pendingArgv.length < 16) pendingArgv.push(argv);
}

export function onOpenUrl(handler: OpenUrlHandler): void {
  openUrlHandler = handler;
  while (pendingUrls.length > 0) handler(pendingUrls.shift() as string);
}

export function onSecondInstance(handler: SecondInstanceHandler): void {
  secondInstanceHandler = handler;
  while (pendingArgv.length > 0) handler(pendingArgv.shift() as string[]);
}
