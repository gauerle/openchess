/** How often an open app asks for a new version: it stays open all day (DIRECTIVES.md 1.15 §10). */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Asks the service worker registration for a new version every `UPDATE_CHECK_MS`. A new version
 * found this way waits, and the update bar offers it. Returns a function that stops the checks.
 */
export function checkForUpdates(
  registration: Pick<ServiceWorkerRegistration, 'update'>,
  every: (run: () => void, ms: number) => unknown = setInterval,
  stop: (handle: unknown) => void = (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
): () => void {
  const handle = every(() => {
    // Offline, or the server is down: the next check tries again.
    registration.update().catch(() => undefined);
  }, UPDATE_CHECK_MS);
  return () => stop(handle);
}
