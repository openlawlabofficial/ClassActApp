/**
 * HDBSCAN (Campello, Moulavi & Sander 2013) on a precomputed distance
 * matrix, following scikit-learn's implementation step for step so labels
 * and membership probabilities match sklearn.cluster.HDBSCAN(metric=
 * 'precomputed') (validated in scripts/analysis/clustering.test.mjs):
 *
 *   1. core distance = distance to the min_samples-th nearest point (self included)
 *   2. mutual reachability = max(core_a, core_b, d(a, b))
 *   3. minimum spanning tree (Prim) → single-linkage hierarchy
 *   4. condensed tree with min_cluster_size
 *   5. cluster selection by excess of mass ('eom') or leaves ('leaf')
 *
 * Also returns GLOSH outlier scores (Campello et al. 2015): how far a point
 * falls out of its cluster relative to the cluster's densest member.
 */

function coreDistances(matrix, minSamples) {
  const { n } = matrix;
  const k = Math.min(n - 1, minSamples - 1);
  const out = new Float64Array(n);
  const row = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) row[j] = matrix.get(i, j);
    // k-th smallest including self (distance 0 at position 0).
    out[i] = quickselect(row, k);
  }
  return out;
}

function quickselect(arr, k) {
  const a = Float64Array.from(arr);
  let lo = 0;
  let hi = a.length - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i] < pivot) i += 1;
      while (a[j] > pivot) j -= 1;
      if (i <= j) {
        const t = a[i];
        a[i] = a[j];
        a[j] = t;
        i += 1;
        j -= 1;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return a[k];
}

/** Prim's MST on mutual reachability, as sklearn mst_from_mutual_reachability. */
function primMst(matrix, core) {
  const { n } = matrix;
  const edges = [];
  let labels = Array.from({ length: n }, (_, i) => i);
  let minReach = new Float64Array(n).fill(Infinity);
  let current = 0;
  for (let e = 0; e < n - 1; e += 1) {
    const keepLabels = [];
    const keepReach = [];
    for (let k = 0; k < labels.length; k += 1) {
      if (labels[k] !== current) {
        keepLabels.push(labels[k]);
        keepReach.push(minReach[k]);
      }
    }
    labels = keepLabels;
    minReach = Float64Array.from(keepReach);
    let best = Infinity;
    let bestIdx = 0;
    for (let k = 0; k < labels.length; k += 1) {
      const j = labels[k];
      const mr = Math.max(core[current], core[j], matrix.get(current, j));
      if (mr < minReach[k]) minReach[k] = mr;
      if (minReach[k] < best) {
        best = minReach[k];
        bestIdx = k;
      }
    }
    const next = labels[bestIdx];
    edges.push({ a: current, b: next, distance: minReach[bestIdx], order: e });
    current = next;
  }
  // Stable sort by distance (numpy mergesort).
  edges.sort((x, y) => x.distance - y.distance || x.order - y.order);
  return edges;
}

/** Single-linkage hierarchy from sorted MST edges (sklearn make_single_linkage). */
function singleLinkage(edges, n) {
  const parent = new Int32Array(2 * n - 1).fill(-1);
  const size = new Int32Array(2 * n - 1);
  for (let i = 0; i < n; i += 1) size[i] = 1;
  let nextLabel = n;
  const find = (x) => {
    let root = x;
    while (parent[root] !== -1) root = parent[root];
    while (parent[x] !== -1 && parent[x] !== root) {
      const up = parent[x];
      parent[x] = root;
      x = up;
    }
    return root;
  };
  const hierarchy = [];
  for (const edge of edges) {
    const left = find(edge.a);
    const right = find(edge.b);
    hierarchy.push({ left, right, value: edge.distance, size: size[left] + size[right] });
    parent[left] = nextLabel;
    parent[right] = nextLabel;
    size[nextLabel] = size[left] + size[right];
    nextLabel += 1;
  }
  return hierarchy;
}

function bfsFromHierarchy(hierarchy, root, n) {
  const result = [];
  let toProcess = [root];
  while (toProcess.length) {
    result.push(...toProcess);
    const next = [];
    for (const x of toProcess) {
      if (x >= n) {
        const node = hierarchy[x - n];
        next.push(node.left, node.right);
      }
    }
    toProcess = next;
  }
  return result;
}

/** Condensed tree (sklearn _condense_tree). Rows: {parent, child, lambda, size}. */
function condenseTree(hierarchy, n, minClusterSize) {
  const root = 2 * hierarchy.length;
  let nextLabel = n + 1;
  const nodeList = bfsFromHierarchy(hierarchy, root, n);
  const relabel = new Int32Array(root + 1);
  relabel[root] = n;
  const ignore = new Uint8Array(root + 1);
  const rows = [];
  const countOf = (node) => (node >= n ? hierarchy[node - n].size : 1);
  const dropAll = (node, parentLabel, lambda) => {
    for (const sub of bfsFromHierarchy(hierarchy, node, n)) {
      if (sub < n) rows.push({ parent: parentLabel, child: sub, lambda, size: 1 });
      ignore[sub] = 1;
    }
  };
  for (const node of nodeList) {
    if (ignore[node] || node < n) continue;
    const { left, right, value } = hierarchy[node - n];
    const lambda = value > 0 ? 1 / value : Infinity;
    const leftCount = countOf(left);
    const rightCount = countOf(right);
    if (leftCount >= minClusterSize && rightCount >= minClusterSize) {
      relabel[left] = nextLabel++;
      rows.push({ parent: relabel[node], child: relabel[left], lambda, size: leftCount });
      relabel[right] = nextLabel++;
      rows.push({ parent: relabel[node], child: relabel[right], lambda, size: rightCount });
    } else if (leftCount < minClusterSize && rightCount < minClusterSize) {
      dropAll(left, relabel[node], lambda);
      dropAll(right, relabel[node], lambda);
    } else if (leftCount < minClusterSize) {
      relabel[right] = relabel[node];
      dropAll(left, relabel[node], lambda);
    } else {
      relabel[left] = relabel[node];
      dropAll(right, relabel[node], lambda);
    }
  }
  return rows;
}

function computeStability(rows) {
  let smallest = Infinity;
  let largestParent = -Infinity;
  for (const row of rows) {
    smallest = Math.min(smallest, row.parent);
    largestParent = Math.max(largestParent, row.parent);
  }
  const births = new Map();
  for (const row of rows) births.set(row.child, row.lambda);
  births.set(smallest, 0);
  const stability = new Map();
  for (let c = smallest; c <= largestParent; c += 1) stability.set(c, 0);
  for (const row of rows) {
    const birth = births.get(row.parent) ?? 0;
    stability.set(row.parent, stability.get(row.parent) + (row.lambda - birth) * row.size);
  }
  return stability;
}

/**
 * @param {import('../distance/matrix.js').DistanceMatrix} matrix
 * @param {object} [options]
 * @param {number} [options.minClusterSize=5]
 * @param {number} [options.minSamples] - defaults to minClusterSize
 * @param {'eom'|'leaf'} [options.clusterSelectionMethod='eom']
 * @param {boolean} [options.allowSingleCluster=false]
 */
export function hdbscan(matrix, options = {}) {
  const n = matrix.n;
  const minClusterSize = Math.max(2, options.minClusterSize ?? 5);
  const minSamples = Math.max(1, options.minSamples ?? minClusterSize);
  const method = options.clusterSelectionMethod || 'eom';
  const allowSingle = Boolean(options.allowSingleCluster);
  if (n < 2) return { labels: new Int32Array(n).fill(-1), probabilities: new Float64Array(n), outlierScores: new Float64Array(n), clusters: [], condensedTree: [] };

  const core = coreDistances(matrix, minSamples);
  const edges = primMst(matrix, core);
  const hierarchy = singleLinkage(edges, n);
  const tree = condenseTree(hierarchy, n, minClusterSize);
  const stability = computeStability(tree);

  const keys = [...stability.keys()].sort((a, b) => b - a);
  const nodeList = allowSingle ? keys : keys.slice(0, -1);
  const clusterRows = tree.filter((row) => row.size > 1);
  const childrenOf = new Map();
  for (const row of clusterRows) {
    if (!childrenOf.has(row.parent)) childrenOf.set(row.parent, []);
    childrenOf.get(row.parent).push(row.child);
  }
  const isCluster = new Map(nodeList.map((c) => [c, true]));
  const descendants = (node) => {
    const out = [];
    const stack = [...(childrenOf.get(node) || [])];
    while (stack.length) {
      const c = stack.pop();
      out.push(c);
      stack.push(...(childrenOf.get(c) || []));
    }
    return out;
  };

  if (method === 'leaf') {
    const leaves = new Set(clusterRows.map((r) => r.child).filter((c) => !childrenOf.has(c)));
    for (const c of isCluster.keys()) isCluster.set(c, leaves.has(c));
    if (!leaves.size && allowSingle) isCluster.set(n, true);
  } else {
    for (const node of nodeList) {
      const children = childrenOf.get(node) || [];
      const subtree = children.reduce((s, c) => s + stability.get(c), 0);
      if (subtree > stability.get(node)) {
        isCluster.set(node, false);
        stability.set(node, subtree);
      } else {
        for (const sub of descendants(node)) isCluster.set(sub, false);
      }
    }
  }
  const selected = [...isCluster.entries()].filter(([, v]) => v).map(([c]) => c).sort((a, b) => a - b);
  const labelOf = new Map(selected.map((c, i) => [c, i]));
  const selectedSet = new Set(selected);

  // Parent of each condensed node, for walking up to a selected cluster.
  const parentOf = new Map();
  const lambdaOfPoint = new Float64Array(n);
  const pointParent = new Int32Array(n);
  for (const row of tree) {
    if (row.child < n) {
      lambdaOfPoint[row.child] = row.lambda;
      pointParent[row.child] = row.parent;
    } else {
      parentOf.set(row.child, row.parent);
    }
  }
  const rootCluster = n;
  const labels = new Int32Array(n).fill(-1);
  for (let p = 0; p < n; p += 1) {
    let c = pointParent[p];
    while (c !== undefined && !selectedSet.has(c) && c !== rootCluster) c = parentOf.get(c);
    if (c !== undefined && selectedSet.has(c) && c !== rootCluster) {
      labels[p] = labelOf.get(c);
    } else if (selectedSet.has(rootCluster) && allowSingle) {
      const rootMax = Math.max(...tree.filter((r) => r.parent === rootCluster).map((r) => r.lambda));
      if (lambdaOfPoint[p] >= rootMax) labels[p] = labelOf.get(rootCluster);
    }
  }

  // Membership probabilities (sklearn get_probabilities): λ_p / max λ among the cluster's direct rows.
  const deaths = new Map();
  for (const row of tree) deaths.set(row.parent, Math.max(deaths.get(row.parent) ?? 0, row.lambda));
  const probabilities = new Float64Array(n);
  for (let p = 0; p < n; p += 1) {
    if (labels[p] < 0) continue;
    const cluster = selected[labels[p]];
    const maxLambda = deaths.get(cluster) ?? 0;
    const lambda = lambdaOfPoint[p];
    probabilities[p] = maxLambda === 0 || !Number.isFinite(lambda) ? 1 : Math.min(lambda, maxLambda) / maxLambda;
  }

  // GLOSH: compare each point's exit λ with the densest λ in its cluster's subtree.
  const subtreeMax = new Map(deaths);
  const clusterNodes = [...new Set(tree.filter((r) => r.child >= n).map((r) => r.child))].sort((a, b) => b - a);
  for (const c of clusterNodes) {
    const parent = parentOf.get(c);
    if ((subtreeMax.get(c) ?? 0) > (subtreeMax.get(parent) ?? 0)) subtreeMax.set(parent, subtreeMax.get(c));
  }
  const outlierScores = new Float64Array(n);
  for (let p = 0; p < n; p += 1) {
    const maxLambda = subtreeMax.get(pointParent[p]) ?? 0;
    const lambda = lambdaOfPoint[p];
    outlierScores[p] = maxLambda === 0 || !Number.isFinite(lambda) ? 0 : (maxLambda - lambda) / maxLambda;
  }

  const clusters = selected.map((c, i) => ({
    label: i,
    size: labels.reduce((s, l) => s + (l === i ? 1 : 0), 0),
    stability: computeStability(tree).get(c),
    persistence: stabilityToPersistence(tree, c),
  }));
  return { labels, probabilities, outlierScores, clusters, condensedTree: tree, coreDistances: core, minClusterSize, minSamples };
}

function stabilityToPersistence(tree, cluster) {
  const birth = tree.find((r) => r.child === cluster)?.lambda ?? 0;
  const death = Math.max(...tree.filter((r) => r.parent === cluster).map((r) => r.lambda));
  return Number.isFinite(death) ? death - birth : null;
}
