/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Live numbers for the admin «الحالة» charts. Every 5 s this process records
// one sample: site requests, MySQL queries / latency / errors, connection
// pool, memory and event-loop delay. The last 10 minutes stay in memory only
// (nothing is written to the database). Each app copy on the host keeps its
// own samples, so the charts show the copy that answered the request.

import { monitorEventLoopDelay } from 'node:perf_hooks';
import { getMysqlLiveCounters, pingMysqlMs } from './db/mysql.ts';

const SAMPLE_MS = 5000;
const MAX_SAMPLES = 120; // 10 minutes
const PING_EVERY = 3; // one SELECT 1 every 15 s

export interface LiveSample {
  t: number;
  /** Site HTTP requests per minute in this window. */
  reqPerMin: number;
  errors5xx: number;
  /** MySQL queries per minute (our own ping queries excluded). */
  qPerMin: number;
  avgQueryMs: number;
  failed: number;
  slow: number;
  pingMs: number | null;
  poolActive: number;
  poolFree: number;
  poolQueued: number;
  poolLimit: number;
  heapMb: number;
  rssMb: number;
  loopLagMs: number;
}

let httpRequests = 0;
let http5xx = 0;
const samples: LiveSample[] = [];
let started = false;
let lastPing: number | null = null;

export function noteHttpRequest(statusCode: number): void {
  httpRequests += 1;
  if (statusCode >= 500) http5xx += 1;
}

export function startLiveMetrics(): void {
  if (started) return;
  started = true;
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  let prev = getMysqlLiveCounters();
  let prevReq = 0;
  let prev5xx = 0;
  let tick = 0;
  let pingsInWindow = 0;

  const take = async () => {
    tick += 1;
    if (tick % PING_EVERY === 1) {
      lastPing = await pingMysqlMs();
      pingsInWindow += 1;
    }
    const cur = getMysqlLiveCounters();
    const dq = Math.max(0, cur.totalQueries - prev.totalQueries - pingsInWindow);
    const dMs = Math.max(0, cur.totalQueryMs - prev.totalQueryMs);
    const dAll = Math.max(1, cur.totalQueries - prev.totalQueries);
    const mem = process.memoryUsage();
    const perMin = 60_000 / SAMPLE_MS;
    samples.push({
      t: Date.now(),
      reqPerMin: (httpRequests - prevReq) * perMin,
      errors5xx: http5xx - prev5xx,
      qPerMin: dq * perMin,
      avgQueryMs: cur.totalQueries > prev.totalQueries ? Math.round((dMs / dAll) * 10) / 10 : 0,
      failed: Math.max(0, cur.failedQueries - prev.failedQueries),
      slow: Math.max(0, cur.slowQueries - prev.slowQueries),
      pingMs: cur.connected ? lastPing : null,
      poolActive: cur.pool.activeConnections,
      poolFree: cur.pool.freeConnections,
      poolQueued: cur.pool.queuedRequests,
      poolLimit: cur.pool.connectionLimit,
      heapMb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
      rssMb: Math.round((mem.rss / 1048576) * 10) / 10,
      loopLagMs: Math.round((loop.mean / 1e6) * 10) / 10,
    });
    if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
    loop.reset();
    prev = cur;
    prevReq = httpRequests;
    prev5xx = http5xx;
    pingsInWindow = 0;
  };

  void take();
  const timer = setInterval(() => void take().catch(() => {}), SAMPLE_MS);
  timer.unref?.();
}

export function getLiveMetrics(): {
  sampleMs: number;
  uptimeSec: number;
  pid: number;
  node: string;
  samples: LiveSample[];
} {
  return {
    sampleMs: SAMPLE_MS,
    uptimeSec: Math.round(process.uptime()),
    pid: process.pid,
    node: process.version,
    samples: samples.slice(),
  };
}
