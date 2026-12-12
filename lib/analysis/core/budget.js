/**
 * Computational budgets. A budget bounds the depth and cost of a search; it
 * never restricts which kinds of characteristics may take part. Anything a
 * budget cuts short is recorded in the result's `completeness` block.
 */

export const BUDGET_PRESETS = {
  quick: {
    mode: 'quick',
    timeLimitMs: 8000,
    /** Rows above which O(n²) methods (distances, clustering, LOF) work on a sample. */
    maxPairwiseRows: 1500,
    /** Rows used for preliminary discovery before full-data validation. */
    explorationSampleRows: 4000,
    minSupport: 0.1,
    maxPatternLength: 4,
    maxItemsets: 20000,
    maxItemsPerField: 12,
    beamWidth: 12,
    subgroupDepth: 3,
    stabilityRuns: 6,
    bootstrapRuns: 200,
    permutationRuns: 200,
    maxFindings: 24,
    maxPairTests: 400,
    // Class Cohesion higher-order relationships (Explore does not use these).
    higherOrderMaxOrder: 3,
    higherOrderTargetOrder: 4,
    higherOrderMaxTests: 15000,
    higherOrderMaxLevels: 4,
    higherOrderRows: 4000,
  },
  deep: {
    mode: 'deep',
    timeLimitMs: 60000,
    maxPairwiseRows: 4000,
    explorationSampleRows: 20000,
    minSupport: 0.05,
    maxPatternLength: 6,
    maxItemsets: 200000,
    maxItemsPerField: 24,
    beamWidth: 30,
    subgroupDepth: 4,
    stabilityRuns: 20,
    bootstrapRuns: 1000,
    permutationRuns: 1000,
    maxFindings: 60,
    maxPairTests: 3000,
    higherOrderMaxOrder: 4,
    higherOrderTargetOrder: 4,
    higherOrderMaxTests: 80000,
    higherOrderMaxLevels: 5,
    higherOrderRows: 20000,
  },
};

/**
 * Resolves a budget: a preset name, or a preset plus overrides.
 * @param {string|object} [budget]
 */
export function resolveBudget(budget) {
  if (!budget) return { ...BUDGET_PRESETS.quick };
  if (typeof budget === 'string') return { ...(BUDGET_PRESETS[budget] || BUDGET_PRESETS.quick) };
  const base = BUDGET_PRESETS[budget.mode] || BUDGET_PRESETS.quick;
  return { ...base, ...budget, mode: budget.mode || base.mode };
}
