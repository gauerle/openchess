import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hook = vi.hoisted(() => ({
  needRefresh: false,
  updateServiceWorker: vi.fn(async () => undefined),
  options: undefined as unknown,
}));

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: (options: unknown) => {
    hook.options = options;
    return {
      needRefresh: [hook.needRefresh, () => undefined],
      offlineReady: [false, () => undefined],
      updateServiceWorker: hook.updateServiceWorker,
    };
  },
}));

const { UpdateBar, UpdatePrompt } = await import('./UpdatePrompt');

/** The first element in `node` (depth first) whose type is `type`. */
function find(node: ReactNode, type: string): ReactElement<{ onClick?: () => void; children?: ReactNode }> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, type);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  if (node.type === type) return node as ReactElement<{ onClick?: () => void; children?: ReactNode }>;
  return find(node.props.children, type);
}

describe('UpdateBar', () => {
  it('shows nothing while no new version waits', () => {
    expect(renderToStaticMarkup(<UpdateBar needRefresh={false} onReload={() => undefined} />)).toBe('');
  });

  it('shows "New version — Reload" while one waits; Reload calls back', () => {
    const onReload = vi.fn();
    const html = renderToStaticMarkup(<UpdateBar needRefresh onReload={onReload} />);
    expect(html.replace(/<[^>]+>/g, '')).toBe('New version—Reload');
    const button = find(UpdateBar({ needRefresh: true, onReload }), 'button');
    button?.props.onClick?.();
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});

describe('UpdatePrompt', () => {
  beforeEach(() => {
    hook.needRefresh = false;
    hook.updateServiceWorker.mockClear();
  });

  it('shows the bar when the hook says a new version waits', () => {
    expect(renderToStaticMarkup(<UpdatePrompt />)).toBe('');
    hook.needRefresh = true;
    expect(renderToStaticMarkup(<UpdatePrompt />)).toContain('New version');
  });

  it('activates the waiting version and reloads on Reload', () => {
    hook.needRefresh = true;
    const bar = UpdatePrompt();
    if (!isValidElement<{ onReload: () => void }>(bar)) throw new Error('no bar');
    bar.props.onReload();
    expect(hook.updateServiceWorker).toHaveBeenCalledWith(true);
  });

  it('checks for updates every hour once the worker is registered', () => {
    vi.useFakeTimers();
    try {
      renderToStaticMarkup(<UpdatePrompt />);
      const update = vi.fn(async () => undefined);
      (hook.options as { onRegisteredSW: (url: string, r: { update: () => Promise<void> }) => void }).onRegisteredSW(
        'sw.js',
        { update },
      );
      vi.advanceTimersByTime(3_600_000);
      expect(update).toHaveBeenCalledTimes(1);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
