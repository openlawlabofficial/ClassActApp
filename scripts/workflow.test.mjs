import assert from 'node:assert/strict';
import { filterByCampaign, findDuplicateIds } from '../lib/workflow.js';

assert.deepEqual(findDuplicateIds([{ id: 'a' }, { id: 'b' }, { id: 'a' }, { id: 'a' }]), ['a']);
assert.deepEqual(findDuplicateIds([{ id: 'a' }, { id: 'b' }]), []);
assert.deepEqual(findDuplicateIds(null), []);

const records = [
  { id: 'a-1', campaign_id: 'a' },
  { id: 'b-1', campaign_id: 'b' },
  { id: 'legacy' },
];
assert.deepEqual(filterByCampaign(records, 'a'), [records[0]]);
assert.deepEqual(filterByCampaign(records, 'b'), [records[1]]);
assert.deepEqual(filterByCampaign(records, 'a', { includeUnscoped: true }), [records[0], records[2]]);
assert.deepEqual(filterByCampaign(records, null), []);

console.log('Workflow regression tests passed.');
