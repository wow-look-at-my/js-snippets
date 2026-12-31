// Nonlinear least squares (Levenberg-Marquardt). Pure, no DOM/GPU.

import { rms, solveLinear } from './least-squares.ts';
import { add, dot, lengthSq, scale, subtract, type VecN } from './vecn.ts';

export type NonlinearFitOptions = {
  // The forward-difference step for the slopes, in the units of the parameters.
  step?: number;
  maxSteps?: number;
  // Stop when a step lowers the sum of squares by less than this fraction.
  tolerance?: number;
};

export type NonlinearFit = { x: VecN; residuals: VecN; rms: number; steps: number };

const MAX_DAMPING = 1e8;

// The damped normal equations (J^T J with its diagonal grown by the damping).
// slopes[j] is how every residual changes with parameter j.
function dampedStep(slopes: readonly VecN[], residuals: VecN, damping: number): VecN | null {
  const normal = slopes.map((p, i) =>
    slopes.map((q, j) => dot(p, q) * (i === j ? 1 + damping : 1)),
  );
  return solveLinear(normal, slopes.map((p) => -dot(p, residuals)));
}

// Finds the parameters, near start, that minimise the sum of the squared
// residuals. The slopes come from forward differences, so scale the parameters
// to a similar size. The result is never worse than the start.
export function fitNonlinear(
  residualsAt: (x: VecN) => VecN,
  start: readonly number[],
  options: NonlinearFitOptions = {},
): NonlinearFit {
  const { step = 1e-5, maxSteps = 60, tolerance = 1e-8 } = options;
  let x = start.slice();
  let residuals = residualsAt(x);
  let cost = lengthSq(residuals);
  if (!Number.isFinite(cost)) throw new RangeError('fitNonlinear: the residuals at the start are not finite');

  const slopesAt = () =>
    x.map((_, j) => {
      const moved = x.map((v, i) => (i === j ? v + step : v));
      return scale(subtract(residualsAt(moved), residuals), 1 / step);
    });

  let damping = 1e-3;
  let slopes = slopesAt();
  let steps = 0;
  while (steps < maxSteps && cost > 0 && damping < MAX_DAMPING) {
    steps++;
    const move = dampedStep(slopes, residuals, damping);
    const next = move ? add(x, move) : x;
    const nextResiduals = move ? residualsAt(next) : residuals;
    const nextCost = lengthSq(nextResiduals);
    if (!(nextCost < cost)) {
      damping *= 8;
      continue;
    }
    const gain = (cost - nextCost) / cost;
    x = next;
    residuals = nextResiduals;
    cost = nextCost;
    if (gain < tolerance) break;
    damping /= 5;
    slopes = slopesAt();
  }
  return { x, residuals, rms: rms(residuals), steps };
}
