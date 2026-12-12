"""
Generates golden reference fixtures for the ClassAct analysis engine from the
Python libraries the specification names (SciPy, scikit-learn, mlxtend,
pysubgroup, kmodes). The JavaScript tests compare their results with these
files, so the browser implementations are validated against the reference
implementations a native engine would use.

Usage (from the repository root):
    python3 -m venv .venv-analysis
    .venv-analysis/bin/pip install numpy scipy scikit-learn mlxtend pysubgroup kmodes pandas ruptures pymannkendall statsmodels
    .venv-analysis/bin/python scripts/analysis/reference/make_fixtures.py

Writes scripts/analysis/fixtures/reference-*.json. Inputs are generated from
fixed seeds and stored alongside the expected outputs.
"""
import json
import os
import sys
import warnings

import numpy as np

warnings.filterwarnings("ignore")
OUT = os.path.join(os.path.dirname(__file__), "..", "fixtures")


def dump(name, payload):
    import mlxtend, scipy, sklearn
    payload["_generated_with"] = {
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "sklearn": sklearn.__version__,
        "mlxtend": mlxtend.__version__,
        "python": sys.version.split()[0],
    }
    path = os.path.join(OUT, f"reference-{name}.json")
    with open(path, "w") as fh:
        json.dump(payload, fh, indent=1, default=float)
        fh.write("\n")
    print("wrote", path)


def clean(x):
    if isinstance(x, (np.floating,)):
        return None if not np.isfinite(x) else float(x)
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, float) and not np.isfinite(x):
        return None
    return x


def stats_fixtures():
    from scipy import stats
    from statsmodels_free_bh import bh

    rng = np.random.default_rng(7)
    x = np.round(rng.normal(10, 3, 40), 3)
    y = np.round(0.6 * x + rng.normal(0, 2, 40), 3)
    ties = np.array([1, 2, 2, 3, 3, 3, 4, 5, 5, 6, 7, 7, 8, 9, 9, 9], dtype=float)
    ties2 = np.array([2, 2, 3, 4, 4, 6, 6, 6, 7, 8, 10, 10, 11, 12, 12, 13], dtype=float)
    g1 = np.round(rng.normal(5, 1, 18), 2)
    g2 = np.round(rng.normal(5.8, 1.3, 23), 2)
    g3 = np.round(rng.normal(4.6, 0.9, 15), 2)
    table = [[12, 5, 9], [7, 15, 4], [3, 6, 14]]
    fisher_tables = [[3, 1, 1, 3], [10, 2, 3, 15], [0, 5, 6, 1], [8, 2, 1, 5]]
    pvals = [0.01, 0.04, 0.03, 0.2, 0.001, 0.5, 0.049, 0.8]

    pr = stats.pearsonr(x, y)
    sr = stats.spearmanr(ties, ties2)
    mw = stats.mannwhitneyu(g1, g2, alternative="two-sided", method="asymptotic", use_continuity=True)
    mw_ties = stats.mannwhitneyu(ties, ties2, alternative="two-sided", method="asymptotic", use_continuity=True)
    kw = stats.kruskal(g1, g2, g3)
    welch = stats.ttest_ind(g1, g2, equal_var=False)
    anova = stats.f_oneway(g1, g2, g3)
    chi = stats.chi2_contingency(table, correction=False)
    fishers = [stats.fisher_exact([[t[0], t[1]], [t[2], t[3]]]) for t in fisher_tables]
    ci_low, ci_high = pr.confidence_interval(0.95)

    dump("stats", {
        "inputs": {
            "x": x.tolist(), "y": y.tolist(), "ties": ties.tolist(), "ties2": ties2.tolist(),
            "g1": g1.tolist(), "g2": g2.tolist(), "g3": g3.tolist(), "table": table,
            "fisher_tables": fisher_tables, "pvals": pvals,
        },
        "pearson": {"r": float(pr.statistic), "p": float(pr.pvalue), "ci": [float(ci_low), float(ci_high)]},
        "spearman": {"r": float(sr.statistic), "p": float(sr.pvalue)},
        "mannwhitney": {"u": float(mw.statistic), "p": float(mw.pvalue)},
        "mannwhitney_ties": {"u": float(mw_ties.statistic), "p": float(mw_ties.pvalue)},
        "kruskal": {"h": float(kw.statistic), "p": float(kw.pvalue)},
        "welch": {"t": float(welch.statistic), "p": float(welch.pvalue), "df": float(welch.df)},
        "anova": {"f": float(anova.statistic), "p": float(anova.pvalue)},
        "chi2": {"chi2": float(chi[0]), "p": float(chi[1]), "df": int(chi[2])},
        "fisher": [{"oddsRatio": clean(float(f[0])), "p": float(f[1])} for f in fishers],
        "bh": bh(pvals),
        "chi2_sf": [[x_, df, float(stats.chi2.sf(x_, df))] for x_, df in [(3.84, 1), (10.5, 4), (0.5, 2), (25, 9)]],
        "t_two_sided": [[t_, df, float(2 * stats.t.sf(abs(t_), df))] for t_, df in [(2.1, 10), (-3.5, 25.4), (0.3, 3)]],
    })


def make_transactions(seed=11, n=220, n_items=14):
    """Binary item matrix with planted co-occurring blocks."""
    rng = np.random.default_rng(seed)
    m = rng.random((n, n_items)) < 0.18
    block = rng.random(n) < 0.35
    m[block, 0] = True
    m[block, 1] = rng.random(block.sum()) < 0.9
    m[block, 2] = rng.random(block.sum()) < 0.8
    block2 = rng.random(n) < 0.25
    m[block2, 5] = True
    m[block2, 6] = rng.random(block2.sum()) < 0.85
    m[block2 & block, 9] = True
    return m


def patterns_fixtures():
    import pandas as pd
    from mlxtend.frequent_patterns import apriori, association_rules, fpgrowth, fpmax

    m = make_transactions()
    df = pd.DataFrame(m, columns=[str(i) for i in range(m.shape[1])])
    min_support = 0.12

    def sets(frame):
        out = []
        for _, row in frame.iterrows():
            out.append({"items": sorted(int(i) for i in row["itemsets"]), "support": float(row["support"])})
        return sorted(out, key=lambda s: (len(s["items"]), s["items"]))

    fp = fpgrowth(df, min_support=min_support, use_colnames=True)
    mx = fpmax(df, min_support=min_support, use_colnames=True)
    ap = apriori(df, min_support=min_support, use_colnames=True)
    fp3 = fpgrowth(df, min_support=min_support, use_colnames=True, max_len=2)
    rules = association_rules(fp, metric="confidence", min_threshold=0.6)
    rule_rows = []
    for _, r in rules.iterrows():
        if len(r["consequents"]) != 1:
            continue
        rule_rows.append({
            "antecedent": sorted(int(i) for i in r["antecedents"]),
            "consequent": sorted(int(i) for i in r["consequents"]),
            "support": float(r["support"]),
            "confidence": float(r["confidence"]),
            "lift": float(r["lift"]),
            "leverage": float(r["leverage"]),
            "conviction": clean(float(r["conviction"])),
            "zhang": float(r["zhangs_metric"]),
            "jaccard": float(r["jaccard"]),
            "certainty": float(r["certainty"]),
            "kulczynski": float(r["kulczynski"]),
        })
    rule_rows.sort(key=lambda r: (r["antecedent"], r["consequent"]))
    dump("patterns", {
        "transactions": [[int(j) for j in np.flatnonzero(row)] for row in m],
        "n": int(m.shape[0]),
        "min_support": min_support,
        "fpgrowth": sets(fp),
        "fpgrowth_maxlen2": sets(fp3),
        "fpmax": sets(mx),
        "apriori": sets(ap),
        "rules_min_confidence": 0.6,
        "rules": rule_rows,
    })


def subgroups_fixtures():
    import pandas as pd
    import pysubgroup as ps

    rng = np.random.default_rng(5)
    n = 300
    a = rng.choice(["a1", "a2", "a3"], n, p=[0.5, 0.3, 0.2])
    b = rng.choice(["b1", "b2"], n, p=[0.6, 0.4])
    c = rng.choice(["c1", "c2", "c3", "c4"], n)
    d = rng.choice(["d1", "d2"], n, p=[0.7, 0.3])
    p_target = 0.15 + 0.5 * ((a == "a2") & (b == "b2")) + 0.2 * (c == "c3")
    target = rng.random(n) < p_target
    damages = np.round(1000 + 2500 * ((a == "a3") & (d == "d2")) + 600 * (b == "b1") + rng.normal(0, 400, n), 1)
    df = pd.DataFrame({"a": a, "b": b, "c": c, "d": d, "target": target, "damages": damages})
    searchspace = ps.create_selectors(df, ignore=["target", "damages"])

    def run(target_obj, qf):
        task = ps.SubgroupDiscoveryTask(df, target_obj, searchspace, result_set_size=10, depth=2, qf=qf)
        res = ps.SimpleDFS().execute(task)
        out = []
        for q, sg, _ in res.results:
            sels = []
            for sel in sg.selectors:
                sels.append([sel.attribute_name, str(sel.attribute_value)])
            out.append({"quality": float(q), "selectors": sorted(sels)})
        return out

    binary = run(ps.BinaryTarget("target", True), ps.WRAccQF())
    numeric = run(ps.NumericTarget("damages"), ps.StandardQFNumeric(1.0))
    dump("subgroups", {
        "columns": {k: df[k].tolist() for k in ["a", "b", "c", "d"]},
        "target": [bool(t) for t in target],
        "damages": damages.tolist(),
        "binary_wracc_top10": binary,
        "numeric_mean_top10": numeric,
    })


def temporal_fixtures():
    import pymannkendall as mk
    import ruptures as rpt

    rng = np.random.default_rng(3)
    signals = []
    s1 = np.concatenate([rng.normal(5, 1, 30), rng.normal(12, 1, 25), rng.normal(7, 1, 20)])
    s2 = np.concatenate([rng.normal(0, 0.5, 40), rng.normal(3, 0.5, 40)])
    s3 = np.concatenate([rng.normal(10, 2, 15), rng.normal(20, 2, 15), rng.normal(10, 2, 15), rng.normal(25, 2, 15)])
    for sig, pen, min_size in [(s1, 20.0, 2), (s2, 5.0, 3), (s3, 60.0, 2)]:
        sig = np.round(sig, 4)
        bkps = rpt.Pelt(model="l2", min_size=min_size, jump=1).fit(sig).predict(pen=pen)
        signals.append({"signal": sig.tolist(), "penalty": pen, "min_size": min_size, "breakpoints": [int(b) for b in bkps]})
    trends = []
    for series in [np.round(np.arange(20) * 0.5 + rng.normal(0, 1, 20), 3), np.round(rng.normal(0, 1, 25), 3), [3, 3, 4, 4, 4, 5, 2, 6, 6, 7, 7, 7, 8]]:
        r = mk.original_test(np.asarray(series, dtype=float))
        trends.append({"x": [float(v) for v in series], "s": float(r.s), "var_s": float(r.var_s), "z": float(r.z), "p": float(r.p), "slope": float(r.slope), "tau": float(r.Tau)})
    dump("temporal", {"pelt": signals, "mann_kendall": trends})


def clustering_fixtures():
    from kmodes.kmodes import KModes
    from kmodes.kprototypes import KPrototypes
    from scipy.cluster.hierarchy import fcluster, linkage
    from scipy.spatial.distance import pdist, squareform
    from sklearn.cluster import DBSCAN, HDBSCAN, KMeans
    from sklearn.decomposition import PCA
    from sklearn.ensemble import IsolationForest
    from sklearn.metrics import adjusted_rand_score, silhouette_samples, silhouette_score
    from sklearn.neighbors import LocalOutlierFactor

    rng = np.random.default_rng(42)
    a = rng.normal([0, 0], 0.5, (40, 2))
    b = rng.normal([4, 4], 0.7, (35, 2))
    c = rng.normal([0, 5], 0.4, (25, 2))
    noise = rng.uniform(-3, 8, (8, 2))
    X = np.round(np.vstack([a, b, c, noise]), 5)
    D = squareform(pdist(X))
    condensed = pdist(X)

    hd = HDBSCAN(min_cluster_size=8, min_samples=5, metric="precomputed").fit(D.copy())
    # sklearn's own pipeline with a stable sort of MST edges, so tie order is
    # defined (the public estimator uses NumPy's unstable quicksort).
    from sklearn.cluster._hdbscan._linkage import make_single_linkage, mst_from_mutual_reachability
    from sklearn.cluster._hdbscan._reachability import mutual_reachability_graph
    from sklearn.cluster._hdbscan._tree import tree_to_labels

    def stable_hdbscan(min_cluster_size, min_samples, method):
        mr = mutual_reachability_graph(D.copy(), min_samples=min_samples)
        mst = mst_from_mutual_reachability(mr)
        mst = mst[np.argsort(mst["distance"], kind="mergesort")]
        slt = make_single_linkage(mst)
        labels, probs = tree_to_labels(slt, min_cluster_size, method, False, 0.0, None)
        return labels.tolist(), probs.tolist()

    st_labels, st_probs = stable_hdbscan(8, 5, "eom")
    st_leaf_labels, _ = stable_hdbscan(6, 3, "leaf")
    hd_leaf = HDBSCAN(min_cluster_size=6, min_samples=3, metric="precomputed", cluster_selection_method="leaf").fit(D.copy())
    db = DBSCAN(eps=0.6, min_samples=5, metric="precomputed").fit(D.copy())
    lof = LocalOutlierFactor(n_neighbors=10, metric="precomputed").fit(D.copy())
    init = X[[0, 40, 75]]
    km = KMeans(n_clusters=3, init=init, n_init=1, max_iter=300, tol=1e-4, algorithm="lloyd").fit(X)
    km_best = KMeans(n_clusters=3, n_init=10, random_state=0).fit(X)
    links = {}
    for method in ["single", "complete", "average", "weighted", "ward"]:
        Z = linkage(condensed, method=method)
        links[method] = {"Z": Z.tolist(), "maxclust3": (fcluster(Z, 3, criterion="maxclust") - 1).tolist()}
    mask = hd.labels_ >= 0
    sil_no_noise = float(silhouette_score(D[np.ix_(mask, mask)], hd.labels_[mask], metric="precomputed"))
    pca_X = np.round(np.hstack([X, X[:, :1] * 0.5 + rng.normal(0, 0.3, (X.shape[0], 1))]), 5)
    pca = PCA(n_components=2).fit((pca_X - pca_X.mean(0)) / pca_X.std(0, ddof=1))
    iso = IsolationForest(n_estimators=300, random_state=0).fit(X)

    # Categorical data with three clear modes for K-Modes / K-Prototypes.
    modes = [["a", "x", "p", "u"], ["b", "y", "q", "v"], ["c", "z", "r", "w"]]
    cat_rows, cat_truth, num_col = [], [], []
    for k, mode in enumerate(modes):
        for _ in range(30):
            row = [m if rng.random() > 0.15 else rng.choice(["a", "b", "c", "x", "y", "z"]) for m in mode]
            cat_rows.append(row)
            cat_truth.append(k)
            num_col.append(float(np.round(rng.normal(10 * k, 1.5), 4)))
    cat = np.array(cat_rows)
    kmo = KModes(n_clusters=3, init="Huang", n_init=5, random_state=0).fit(cat)
    mixed = np.column_stack([np.array(num_col, dtype=object), cat])
    kpr = KPrototypes(n_clusters=3, init="Huang", n_init=5, random_state=0).fit(mixed, categorical=[1, 2, 3, 4])

    dump("clustering", {
        "X": X.tolist(),
        "hdbscan": {"min_cluster_size": 8, "min_samples": 5, "labels": hd.labels_.tolist(), "probabilities": hd.probabilities_.tolist()},
        "hdbscan_stable": {"labels": st_labels, "probabilities": st_probs, "leaf_labels": st_leaf_labels},
        "hdbscan_leaf": {"min_cluster_size": 6, "min_samples": 3, "labels": hd_leaf.labels_.tolist()},
        "dbscan": {"eps": 0.6, "min_samples": 5, "labels": db.labels_.tolist()},
        "lof": {"k": 10, "scores": (-lof.negative_outlier_factor_).tolist()},
        "kmeans_init": {"init": init.tolist(), "labels": km.labels_.tolist(), "inertia": float(km.inertia_), "centres": km.cluster_centers_.tolist()},
        "kmeans_best_inertia": float(km_best.inertia_),
        "linkage": links,
        "silhouette_hdbscan_no_noise": sil_no_noise,
        "ari": {"a": [0, 0, 1, 1, 2, 2, 2, 0], "b": [1, 1, 0, 0, 2, 2, 0, 1], "value": float(adjusted_rand_score([0, 0, 1, 1, 2, 2, 2, 0], [1, 1, 0, 0, 2, 2, 0, 1]))},
        "pca": {"X": pca_X.tolist(), "explained_variance_ratio": pca.explained_variance_ratio_.tolist(), "components": pca.components_.tolist()},
        "isolation_forest_scores": (-iso.score_samples(X)).tolist(),
        "categorical": {"rows": cat.tolist(), "truth": cat_truth, "numeric": num_col, "kmodes_labels": kmo.labels_.tolist(), "kprototypes_labels": kpr.labels_.tolist()},
    })


def loglinear_fixtures():
    import itertools

    import pandas as pd
    import statsmodels.api as sm
    import statsmodels.formula.api as smf
    from scipy import stats

    rng = np.random.default_rng(13)
    tables = []

    def add(name, dims, counts):
        counts = np.asarray(counts, dtype=float).reshape(dims)
        k = len(dims)
        names = [f"v{j}" for j in range(k)]
        rows = []
        for cell in itertools.product(*[range(d) for d in dims]):
            rows.append({**{names[j]: str(cell[j]) for j in range(k)}, "count": counts[cell]})
        frame = pd.DataFrame(rows)
        terms = " + ".join(f"C({n})" for n in names)
        formula = f"count ~ ({terms})**{k - 1}" if k > 2 else f"count ~ {terms}"
        model = smf.glm(formula, data=frame, family=sm.families.Poisson()).fit(tol=1e-12, maxiter=200)
        tables.append({
            "name": name, "dims": list(dims), "counts": counts.ravel().tolist(),
            "g2": float(model.deviance), "df": int(round(model.df_resid)),
            "p": float(stats.chi2.sf(model.deviance, model.df_resid)),
            "fitted": [float(v) for v in model.fittedvalues],
        })

    add("parity 2x2x2", (2, 2, 2), [40, 6, 5, 38, 4, 42, 39, 5])
    add("random 3x2x4", (3, 2, 4), rng.integers(3, 30, 24))
    add("parity 2x2x2x2", (2, 2, 2, 2), [30, 3, 4, 28, 2, 31, 29, 3, 3, 27, 33, 4, 26, 2, 4, 31])
    add("random 3x3x3 with a zero cell", (3, 3, 3), np.concatenate([[0], rng.integers(2, 25, 26)]))
    add("no three-way 2x3x2", (2, 3, 2), [20, 10, 30, 15, 12, 6, 10, 5, 15, 7.5, 6, 3])
    add("independence 2x3", (2, 3), [25, 14, 9, 11, 20, 18])
    dump("loglinear", {"tables": tables})


def main():
    sections = sys.argv[1:] or ["stats", "patterns", "subgroups", "temporal", "clustering", "loglinear"]
    for section in sections:
        globals()[f"{section}_fixtures"]()


if __name__ == "__main__":
    main()
