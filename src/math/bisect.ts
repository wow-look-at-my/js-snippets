// Root finding by bisection. Pure, dependency-free.

// A point in [lo, hi] where f changes sign. f(lo) and f(hi) must have opposite
// signs, or one of them must be zero. The interval is halved until it holds no
// further floating-point number.
export function bisect(f: (x: number) => number, lo: number, hi: number): number {
  const atLo = f(lo);
  const atHi = f(hi);
  if (atLo === 0) return lo;
  if (atHi === 0) return hi;
  if (!(atLo * atHi < 0)) {
    throw new RangeError(`bisect: no sign change between ${lo} (${atLo}) and ${hi} (${atHi})`);
  }
  let a = lo;
  let b = hi;
  for (;;) {
    const mid = a + (b - a) / 2;
    if (mid === a || mid === b) return mid;
    const value = f(mid);
    if (value === 0) return mid;
    if (value > 0 === atLo > 0) a = mid;
    else b = mid;
  }
}
