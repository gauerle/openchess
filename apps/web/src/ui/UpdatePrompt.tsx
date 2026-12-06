import { useRegisterSW } from 'virtual:pwa-register/react';
import { checkForUpdates } from '../update';

interface UpdateBarProps {
  needRefresh: boolean;
  onReload: () => void;
}

/** "New version — Reload", shown while a new version waits (DIRECTIVES.md 1.15 §10). */
export function UpdateBar({ needRefresh, onReload }: UpdateBarProps) {
  if (!needRefresh) return null;
  return (
    <div
      role="status"
      data-testid="update-bar"
      className="mb-4 flex items-center gap-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm"
    >
      <span>New version</span>
      <span aria-hidden="true">—</span>
      <button type="button" onClick={onReload} className="rounded bg-amber-700 px-3 py-1 text-white hover:bg-amber-800">
        Reload
      </button>
    </div>
  );
}

/**
 * Registers the service worker and shows the update bar when a new version is waiting: on the load
 * that finds it, on every load after while it waits, and after the hourly check. Nothing switches
 * until you choose Reload, which activates the new version and reloads the page.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) checkForUpdates(registration);
    },
  });
  return <UpdateBar needRefresh={needRefresh} onReload={() => void updateServiceWorker(true)} />;
}
