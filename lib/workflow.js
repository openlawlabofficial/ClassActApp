export function findDuplicateIds(records) {
  const counts = new Map();
  (Array.isArray(records) ? records : []).forEach((record) => {
    const id = record?.id;
    if (!id) return;
    counts.set(id, (counts.get(id) || 0) + 1);
  });
  return Array.from(counts.entries())
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
}

export function filterByCampaign(records, campaignId, { includeUnscoped = false } = {}) {
  if (!campaignId) return [];
  return (Array.isArray(records) ? records : []).filter((record) =>
    record?.campaign_id === campaignId || (includeUnscoped && !record?.campaign_id));
}
