/**
 * Page code loaders by route, so code can be fetched ahead of a visit without
 * the login page paying for it: nothing is prefetched until someone signs in,
 * and then only that role's pages, one at a time while the browser is idle.
 */
const loaders = new Map<string, () => Promise<unknown>>();
const warmed = new Set<string>();

export function registerPage(path: string, load: () => Promise<unknown>): void {
  loaders.set(path, load);
}

/** Start downloading a page's code now (e.g. while the sign-in request is in flight). */
export function warmPage(path: string): void {
  const load = loaders.get(path);
  if (!load || warmed.has(path)) return;
  warmed.add(path);
  load().catch(() => warmed.delete(path));
}

const idle = (cb: () => void) => {
  const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (ric) ric(cb, { timeout: 3000 });
  else setTimeout(cb, 300);
};

/** Fetch the given pages' code one by one in idle time, so it never fights with typing or scrolling. */
export function warmPagesInIdle(paths: string[]): void {
  const queue = paths.filter((p) => loaders.has(p) && !warmed.has(p));
  const next = () => {
    const p = queue.shift();
    if (!p) return;
    warmed.add(p);
    loaders
      .get(p)!()
      .catch(() => warmed.delete(p))
      .finally(() => idle(next));
  };
  idle(next);
}
