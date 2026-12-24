// Gallery wiring.

import {
  DEFAULT_STYLES,
  TimelineViewElement,
  formatDuration,
  toMs,
  type StyleMap,
  type TimelineHit,
} from '../src/ui/timeline-view.ts';
import { LANES, batchForRange, type RunPlan } from './fake-data.ts';
import { mountDataTableDemo } from './data-table-demo.ts';
import { mountDataTableFeedDemo } from './data-table-feed-demo.ts';
import { mountDagViewDemo } from './dag-view-demo.ts';
import { mountPerfGraphDemo } from './perf-graph-demo.ts';
import { mountBarChartDemo } from './bar-chart-demo.ts';
import { mountFitLabelDemo } from './fit-label-demo.ts';
import { mountSwipeKeyboardDemo } from './swipe-keyboard-demo.ts';
import PAGE_CSS from './page.css';
import { installTabs } from './tabs.ts';

// Adopt the page stylesheet (imported as text — see the note in index.html).
document.head.append(Object.assign(document.createElement('style'), { textContent: PAGE_CSS }));
installTabs();

// The static sections.
{
  const now = Date.now();
  mountDataTableDemo(now);
  mountDataTableFeedDemo(now);
  mountDagViewDemo();
  mountPerfGraphDemo();
  mountBarChartDemo();
  mountFitLabelDemo();
  mountSwipeKeyboardDemo();
}

const SEC = 1_000;
const MIN = 60_000;

/** Live merge window: pruned/reset span kept in memory while following. */
const KEEP_MS = 30 * MIN;
/** History pre-rolled at boot (older loads lazily via loadRange). */
const PREROLL_MS = 20 * MIN;
/** Lazy history exists this far back, then the end-of-history boundary shows. */
const FLOOR_MS = 3 * 60 * MIN;
const TICK_MS = 1 * SEC;
const PRUNE_EVERY_MS = 5 * MIN;

const main = document.getElementById('main') as TimelineViewElement;
const mini = document.getElementById('mini') as TimelineViewElement;
// Back-limited but LIVE: minTime alone.
const floorEl = document.getElementById('floor') as TimelineViewElement;
// Frozen: both bounds, its own one-shot window, no live feed at all.
const staticEl = document.getElementById('static') as TimelineViewElement;
// Frozen too, fit to ONE release run so every nested stage keeps its label.
const subEl = document.getElementById('subspans') as TimelineViewElement;
const els: TimelineViewElement[] = [main, mini, floorEl];

// -- Styles: consumer style-map keys on top of the built-ins ---------------------

const styles: StyleMap = {
  // A consumer-defined terminal treatment: like 'failed' but with a dashed emphasis border, used by the fan-out.
  timeout: { pattern: 'stipple', border: { width: 2, emphasis: true, dash: [5, 3] }, glyph: 'bang' },
};
if (!('cancelled' in DEFAULT_STYLES)) {
  // Pre-#components have no built-in 'cancelled' treatment — register a matching consumer style.
  styles['cancelled'] = { pattern: 'outline', border: { width: 1.5, dash: [4, 3] } };
}
for (const el of els) el.styles = styles;

// -- Legend: consumer rows for the glyphs the FEED composes into labels ----------

const LEGEND = [
  { glyph: '⧗', text: 'queued in a concurrency group — "⧗ model-gateway · 3rd" = third in line' },
  { glyph: '⏳2', text: 'this run holds the slot/lock that 2 queued runs are waiting on' },
];
for (const el of els) {
  if ('legendEntries' in el) {
    (el as unknown as { legendEntries: typeof LEGEND }).legendEntries = LEGEND;
  }
}

// -- Tooltip: multi-line detail, incl. long wrapped error lines ------------------

function tooltipFor(hit: TimelineHit): string | Node | null {
  if (hit.type === 'interval') {
    const iv = hit.interval;
    const run = iv.data as RunPlan | undefined;
    const box = document.createElement('div');
    const add = (text: string): void => {
      const d = document.createElement('div');
      d.textContent = text;
      box.append(d);
    };
    const start = toMs(iv.start);
    const end = iv.end == null ? null : toMs(iv.end);
    add(iv.label || iv.id);
    add(`lane: ${hit.lane.label}`);
    // A sub-span names the run it belongs to (the hit's `parent`).
    if (hit.parent) add(`part of ${hit.parent.label ?? hit.parent.id}`);
    if (end === start) {
      add(`instant · ${new Date(start).toLocaleTimeString()}`);
    } else {
      const status = end == null ? 'running' : run?.finalState ? run.finalState : 'success';
      add(`${status} · started ${new Date(start).toLocaleTimeString()} · ${formatDuration((end ?? Date.now()) - start)}`);
    }
    if (run?.tooltipError && (end != null || run.finalState === 'cancelled')) add(run.tooltipError);
    return box;
  }
  if (hit.type === 'connector') return hit.connector.label ?? hit.connector.kind ?? 'connector';
  if (hit.type === 'marker') return hit.marker.label ?? null;
  return `${hit.lane.label} — synthetic demo feed`;
}
for (const el of els) el.tooltipFor = tooltipFor;

// -- The feed ---------------------------------------------------------------------

const boot = Date.now();
const floor = boot - FLOOR_MS;
let lastTick = boot;

// -- Static bounds: both stops, one each and then both together ---------------

/** How far back #floor may scroll — well inside the lazy-history floor. */
const FLOOR_DEMO_MS = 10 * MIN;
/** The frozen window #static shows, as an offset back from boot. */
const STATIC_FROM_MS = 45 * MIN;
const STATIC_TO_MS = 15 * MIN;

floorEl.minTime = boot - FLOOR_DEMO_MS;

function feed(el: TimelineViewElement, t0: number, now: number, reset: boolean): void {
  const b = batchForRange(t0, now, now);
  const payload = {
    lanes: LANES,
    intervals: b.intervals,
    connectors: b.connectors,
    markers: b.markers,
    coverage: { start: t0, end: now },
  };
  if (reset) el.setData(payload);
  else el.mergeData(payload);
}

// Boot: pre-roll recent history so the default view is already populated.
for (const el of els) feed(el, boot - PREROLL_MS, boot, true);

// The frozen instance: ONE batch over a closed window, then both stops. Its
// "now" is the window's end, so the runs that were still going then stay
// ongoing. Their bars must terminate at maxTime instead of growing, which is
// the treatment this instance exists to keep on screen.
{
  const from = boot - STATIC_FROM_MS;
  const to = boot - STATIC_TO_MS;
  staticEl.styles = styles;
  staticEl.tooltipFor = tooltipFor;
  const b = batchForRange(from, to, to);
  staticEl.setData({ lanes: LANES, intervals: b.intervals, connectors: b.connectors, markers: b.markers, coverage: { start: from, end: to } });
  staticEl.minTime = from;
  staticEl.maxTime = to;
  staticEl.setViewport(from, to);

  // The sub-span instance: the same frozen batch, fit to the latest SUCCESSFUL release run, so the plain shades show.
  subEl.styles = styles;
  subEl.tooltipFor = tooltipFor;
  const release = b.intervals.filter((iv) => iv.laneId === 'release');
  subEl.setData({ lanes: LANES.filter((l) => l.id === 'release'), intervals: release, coverage: { start: from, end: to } });
  subEl.minTime = from;
  subEl.maxTime = to;
  let latest: string | null = null;
  let latestEnd = -Infinity;
  for (const iv of release) {
    if (iv.parentId || iv.end == null || iv.state) continue;
    const end = toMs(iv.end);
    if (end > latestEnd) {
      latestEnd = end;
      latest = iv.id;
    }
  }
  if (latest === null || !subEl.fitToInterval(latest, { pad: 0.08 })) subEl.setViewport(from, to);
}

// Live tick: re-snapshot every run overlapping the recent window.
setInterval(() => {
  const now = Date.now();
  const t0 = Math.max(lastTick - 5 * SEC, now - KEEP_MS);
  for (const el of els) feed(el, t0, now, false);
  lastTick = now;
}, TICK_MS);

// Lazy backward history: generated on demand, deterministic, with a hard
// floor so the component's end-of-history boundary has something to show.
for (const el of els) {
  el.loadRange = async (start, end) => {
    if (end <= floor) return { exhausted: true };
    // A believable fetch delay so the uncovered-region treatment is visible.
    await new Promise((r) => setTimeout(r, 120));
    const s = Math.max(start, floor);
    const now = Date.now();
    const b = batchForRange(s, end, now);
    el.mergeData({
      intervals: b.intervals,
      connectors: b.connectors,
      markers: b.markers,
      coverage: { start: s, end },
    });
    return start <= floor ? { exhausted: true } : undefined;
  };
}

// Prune: while following, periodically reset to the recent window so the
// merged set can't grow without bound in a long-lived tab.
setInterval(() => {
  const now = Date.now();
  for (const el of els) {
    if (el.followNow) feed(el, now - KEEP_MS, now, true);
  }
}, PRUNE_EVERY_MS);

// Hidden-tab recovery: timers throttle while hidden, so on return do one
// full resync (the documented stale-recovery path) when following, else a
// plain catch-up merge.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const now = Date.now();
  for (const el of els) {
    if (el.followNow) feed(el, now - KEEP_MS, now, true);
    else feed(el, Math.max(lastTick - 5 * SEC, now - KEEP_MS), now, false);
  }
  lastTick = now;
});
