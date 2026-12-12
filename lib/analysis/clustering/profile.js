/**
 * Cluster profiling: what each discovered group shares and what
 * distinguishes it from everyone else, in plain characteristics with
 * effect sizes — so a cluster is never just a number.
 */
import { fisherExact, mannWhitney } from '../stats/tests.js';
import { benjaminiHochberg } from '../stats/multiple.js';

/**
 * @param {{items: object[], rowCount: number}} itemization - over the same rows as labels
 * @param {Int32Array} labels
 * @param {object} [options]
 * @param {{key:string,label:string,values:Float64Array}[]} [options.numeric] - numeric variables to compare
 * @param {number} [options.top=6]
 */
export function profileClusters(itemization, labels, options = {}) {
  const top = options.top ?? 6;
  const n = labels.length;
  const clusterIds = [...new Set(Array.from(labels))].sort((a, b) => a - b);
  const profiles = [];
  for (const id of clusterIds) {
    const members = [];
    for (let i = 0; i < n; i += 1) if (labels[i] === id) members.push(i);
    const size = members.length;
    const memberSet = new Uint8Array(n);
    for (const i of members) memberSet[i] = 1;
    const characteristics = [];
    for (const item of itemization.items) {
      let inside = 0;
      for (const i of members) if (item.rows.has(i)) inside += 1;
      const outside = item.count - inside;
      const rest = n - size;
      const shareIn = size ? inside / size : 0;
      const shareOut = rest ? outside / rest : 0;
      const p = fisherExact(inside, size - inside, outside, rest - outside).p;
      characteristics.push({
        item: item.id,
        field: item.field,
        label: item.label,
        shareIn,
        shareOut,
        difference: shareIn - shareOut,
        lift: item.support ? shareIn / item.support : 0,
        count: inside,
        p,
      });
    }
    const q = benjaminiHochberg(characteristics.map((c) => c.p));
    characteristics.forEach((c, k) => { c.q = q[k]; });
    const shared = characteristics.filter((c) => c.shareIn >= 0.8).sort((a, b) => b.shareIn - a.shareIn || a.label.localeCompare(b.label));
    const distinguishing = characteristics
      .filter((c) => c.q !== null && c.q < 0.05 && Math.abs(c.difference) >= 0.15)
      .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.label.localeCompare(b.label));
    const numeric = [];
    for (const variable of options.numeric || []) {
      const inside = [];
      const outside = [];
      for (let i = 0; i < n; i += 1) {
        const v = variable.values[i];
        if (Number.isNaN(v)) continue;
        (memberSet[i] ? inside : outside).push(v);
      }
      if (inside.length < 3 || outside.length < 3) continue;
      const mw = mannWhitney(inside, outside);
      const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
      numeric.push({ key: variable.key, label: variable.label, medianIn: med(inside), medianOut: med(outside), effect: mw.effect, p: mw.p });
    }
    profiles.push({
      label: id,
      size,
      share: size / n,
      shared: shared.slice(0, top),
      distinguishing: distinguishing.slice(0, top),
      numeric: numeric.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, top),
      name: id < 0 ? 'Not in any cluster' : describeCluster(distinguishing, shared),
    });
  }
  return profiles;
}

/** A short descriptive name from the most distinguishing characteristics. */
export function describeCluster(distinguishing, shared) {
  // Prefer recorded characteristics over terms derived from free text.
  const derivedLast = (list) => [...list].sort((a, b) => Number(a.field.includes('~')) - Number(b.field.includes('~')));
  const positive = distinguishing.filter((c) => c.difference > 0);
  const picks = derivedLast(positive.length ? positive : shared).slice(0, 2);
  return picks.length ? picks.map((c) => c.label).join(' · ') : 'Mixed characteristics';
}
