// When an original event happens: the pack's `when` as story time, and as text.
import { type StoryTime, formatTick, toTick } from '../kernel';
import type { PackWhen } from './types';

export function whenToStoryTime(w: PackWhen): StoryTime | null {
  if (!w.earliest || !w.latest) return null;
  const lo = toTick(w.earliest);
  const hi = toTick(w.latest);
  return { lo, hi, precision: w.precision === 'minute' ? 'minute' : w.precision === 'day' ? 'day' : 'range' };
}

/** When an event happens, for a model or a reader: the time the pack gives, or — when it gives only when the event
 *  falls (a day, a part of it) — that span, never its start as if that were the time. */
export function eventTimeText(t: { lo: number; hi: number; exact: boolean }, origin?: { y: number; m: number; d: number } | null): string {
  if (!t.exact) return `some time between ${formatTick(t.lo, origin)} and ${formatTick(t.hi, origin)} (its exact time is not known)`;
  return t.lo === t.hi ? formatTick(t.lo, origin) : `${formatTick(t.lo, origin)} – ${formatTick(t.hi, origin)}`;
}

/** "starts <time>" for an event with a known time, else when it falls. */
export function startsText(t: { lo: number; hi: number; exact: boolean }, origin?: { y: number; m: number; d: number } | null): string {
  return t.exact ? `starts ${formatTick(t.lo, origin)}` : eventTimeText(t, origin);
}
