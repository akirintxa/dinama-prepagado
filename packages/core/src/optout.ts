export interface TimeWindow {
  from: Date;
  to: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const OPTOUT_MAX_DAYS = 15;
export const OPTOUT_PAGE_SIZE = 15000;

/** Divide [from, to] en ventanas contiguas de máximo 15 días para `getOptOut` (RF-39). */
export function optOutWindows(from: Date, to: Date, maxDays = OPTOUT_MAX_DAYS): TimeWindow[] {
  const span = maxDays * DAY_MS;
  const windows: TimeWindow[] = [];
  let start = from.getTime();
  const end = to.getTime();
  while (start < end) {
    const stop = Math.min(start + span, end);
    windows.push({ from: new Date(start), to: new Date(stop) });
    start = stop;
  }
  return windows;
}

/** Si una llamada devolvió la página completa, puede haber más números. */
export const optOutHasMore = (returned: number, pageSize = OPTOUT_PAGE_SIZE): boolean =>
  returned >= pageSize;
