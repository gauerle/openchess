/** How often Home recomputes its counts while the page is visible. */
export const REFRESH_MS = 60_000;

/**
 * Events this close together refresh once: returning to the tab fires both `visibilitychange` and
 * `focus` (DIRECTIVES.md 1.17).
 */
export const SETTLE_MS = 250;

/** The document (its visibility) and the window, as event targets. */
export interface RefreshTargets {
  doc: EventTarget & { visibilityState: DocumentVisibilityState };
  win: EventTarget;
}

/**
 * Calls `refresh` when the page becomes visible, when the window gets focus, and every
 * `REFRESH_MS` while the page is visible, so Home's counts follow the clock (DIRECTIVES.md 1.16).
 * Visibility and focus events within `SETTLE_MS` of the first one make a single refresh, `SETTLE_MS`
 * after it. Returns a function that stops watching, a refresh still waiting included.
 */
export function watchRefresh(refresh: () => void, targets: RefreshTargets = { doc: document, win: window }): () => void {
  const { doc, win } = targets;
  let timer: ReturnType<typeof setInterval> | undefined;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    if (timer === undefined) timer = setInterval(refresh, REFRESH_MS);
  };
  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const soon = () => {
    if (pending !== undefined) return;
    pending = setTimeout(() => {
      pending = undefined;
      refresh();
    }, SETTLE_MS);
  };
  const onVisibility = () => {
    if (doc.visibilityState === 'visible') {
      soon();
      start();
    } else {
      stop();
    }
  };
  if (doc.visibilityState === 'visible') start();
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('focus', soon);
  return () => {
    stop();
    if (pending !== undefined) clearTimeout(pending);
    pending = undefined;
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('focus', soon);
  };
}
