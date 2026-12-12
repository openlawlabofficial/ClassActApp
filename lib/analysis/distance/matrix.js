/**
 * Dense symmetric distance matrices in condensed (upper-triangle) form, as
 * scipy.spatial.distance.squareform, plus neighbour queries.
 */
import { gowerDistance } from './gower.js';

export class DistanceMatrix {
  /**
   * @param {number} n
   * @param {Float64Array} [data] - condensed, length n(n-1)/2
   */
  constructor(n, data) {
    this.n = n;
    this.data = data || new Float64Array((n * (n - 1)) / 2);
  }

  index(i, j) {
    if (i > j) [i, j] = [j, i];
    return this.n * i - (i * (i + 1)) / 2 + (j - i - 1);
  }

  get(i, j) {
    if (i === j) return 0;
    return this.data[this.index(i, j)];
  }

  set(i, j, value) {
    if (i !== j) this.data[this.index(i, j)] = value;
  }

  /** Full row of distances from i. */
  row(i) {
    const out = new Float64Array(this.n);
    for (let j = 0; j < this.n; j += 1) out[j] = this.get(i, j);
    return out;
  }

  /** k nearest neighbours of i (excluding i), ties broken by index. */
  neighbours(i, k) {
    const order = [];
    for (let j = 0; j < this.n; j += 1) if (j !== i) order.push(j);
    order.sort((a, b) => this.get(i, a) - this.get(i, b) || a - b);
    return order.slice(0, k).map((j) => ({ index: j, distance: this.get(i, j) }));
  }

  static fromSquare(square) {
    const n = square.length;
    const m = new DistanceMatrix(n);
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) m.set(i, j, square[i][j]);
    return m;
  }

  static fromPoints(points, metric = euclidean) {
    const n = points.length;
    const m = new DistanceMatrix(n);
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) m.set(i, j, metric(points[i], points[j]));
    return m;
  }
}

export function euclidean(a, b) {
  let s = 0;
  for (let k = 0; k < a.length; k += 1) s += (a[k] - b[k]) ** 2;
  return Math.sqrt(s);
}

/**
 * Gower distance matrix. Pairs with nothing comparable get distance 1 and
 * are counted in `incomparablePairs`.
 * @param {ReturnType<import('./gower.js').buildGowerFeatures>} gower
 * @param {import('../core/context.js').ExecutionContext} [ctx]
 */
export function gowerMatrix(gower, ctx) {
  const { n } = gower;
  const matrix = new DistanceMatrix(n);
  let incomparable = 0;
  let k = 0;
  for (let i = 0; i < n; i += 1) {
    if (ctx && (i & 15) === 0) {
      ctx.check();
      ctx.progress(i / n, 'Comparing participants');
    }
    for (let j = i + 1; j < n; j += 1) {
      const { distance } = gowerDistance(gower, i, j);
      if (Number.isNaN(distance)) {
        incomparable += 1;
        matrix.data[k] = 1;
      } else {
        matrix.data[k] = distance;
      }
      k += 1;
    }
  }
  matrix.incomparablePairs = incomparable;
  return matrix;
}
