/** How often Home recomputes its counts while the page is visible. */
export const REFRESH_MS = 60_000;

/** The document (its visibility) and the window, as event targets. */
export interface RefreshTargets {
  doc: EventTarget & { visibilityState: DocumentVisibilityState };
  win: EventTarget;
}

/**
 * Calls `refresh` when the page becomes visible, when the window gets focus, and every
 * `REFRESH_MS` while the page is visible, so Home's counts follow the clock (DIRECTIVES.md 1.16).
 * Returns a function that stops watching.
 */
export function watchRefresh(refresh: () => void, targets: RefreshTargets = { doc: document, win: window }): () => void {
  const { doc, win } = targets;
  let timer: ReturnType<typeof setInterval> | undefined;
  const start = () => {
    if (timer === undefined) timer = setInterval(refresh, REFRESH_MS);
  };
  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const onVisibility = () => {
    if (doc.visibilityState === 'visible') {
      refresh();
      start();
    } else {
      stop();
    }
  };
  if (doc.visibilityState === 'visible') start();
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('focus', refresh);
  return () => {
    stop();
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('focus', refresh);
  };
}
