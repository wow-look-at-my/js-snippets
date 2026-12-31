// Cubic Bezier curves in the plane. All functions return new values, no mutation.

import { add, scale, type Vec2 } from './vec2.ts';

// Start point, control points, end point.
export type CubicBezier = readonly [Vec2, Vec2, Vec2, Vec2];

function combine(points: CubicBezier, weights: readonly number[]): Vec2 {
  return points.reduce<Vec2>((sum, p, i) => add(sum, scale(p, weights[i])), [0, 0]);
}

export function evalCubic(curve: CubicBezier, t: number): Vec2 {
  const s = 1 - t;
  return combine(curve, [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]);
}

export function cubicThrough(points: CubicBezier): CubicBezier {
  return [
    [...points[0]],
    combine(points, [-5 / 6, 3, -3 / 2, 1 / 3]),
    combine(points, [1 / 3, -3 / 2, 3, -5 / 6]),
    [...points[3]],
  ];
}

// Points at equal steps of t, both ends included.
export function sampleCubic(curve: CubicBezier, count: number): Vec2[] {
  if (!Number.isInteger(count) || count < 2) {
    throw new RangeError(`sampleCubic: count must be an integer of at least 2, got ${count}`);
  }
  return Array.from({ length: count }, (_, i) => evalCubic(curve, i / (count - 1)));
}
