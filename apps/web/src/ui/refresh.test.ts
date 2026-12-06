import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_MS, watchRefresh, type RefreshTargets } from './refresh';

/** A page whose visibility the test sets, with the document and window as event targets. */
function page(visible = true): RefreshTargets & { show: (v: boolean) => void; focus: () => void } {
  const doc = Object.assign(new EventTarget(), { visibilityState: (visible ? 'visible' : 'hidden') as DocumentVisibilityState });
  const win = new EventTarget();
  return {
    doc,
    win,
    show: (v) => {
      doc.visibilityState = v ? 'visible' : 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    focus: () => win.dispatchEvent(new Event('focus')),
  };
}

describe("Home's refresh (DIRECTIVES 1.16)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('refreshes every 60 s while the page is visible', () => {
    const p = page();
    const refresh = vi.fn();
    const stop = watchRefresh(refresh, p);
    expect(REFRESH_MS).toBe(60_000);
    vi.advanceTimersByTime(59_999);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
  });

  it('stops while hidden, and refreshes at once when the page becomes visible again', () => {
    const p = page();
    const refresh = vi.fn();
    const stop = watchRefresh(refresh, p);
    p.show(false);
    vi.advanceTimersByTime(10 * 60_000);
    expect(refresh).not.toHaveBeenCalled();
    p.show(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it('starts hidden without a timer, and refreshes on window focus', () => {
    const p = page(false);
    const refresh = vi.fn();
    const stop = watchRefresh(refresh, p);
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).not.toHaveBeenCalled();
    p.focus();
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does nothing once stopped', () => {
    const p = page();
    const refresh = vi.fn();
    watchRefresh(refresh, p)();
    p.focus();
    p.show(false);
    p.show(true);
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
