/**
 * v5 sub-plan 1, Task 9 — ask for the pointer lock without noise. What the
 * pause sheet's RESUME did by itself; the resources screen's close does it too
 * (DESIGN-1 §5.9 item 3).
 *
 * Chrome refuses a re-lock for about a second after an Esc release and reports
 * it as a rejected promise; older engines throw, or return nothing. Every one
 * of those is swallowed: the hint line tells the pilot to click the canvas.
 */
export function requestPointerLockQuietly(el: { requestPointerLock?: () => unknown } | null): void {
  if (!el?.requestPointerLock) return;
  try {
    const p = el.requestPointerLock() as { catch?: (onRejected: () => undefined) => unknown } | null | undefined;
    if (p && typeof p.catch === 'function') p.catch(() => undefined);
  } catch {
    // Older engines throw instead. Same answer: click the canvas.
  }
}
