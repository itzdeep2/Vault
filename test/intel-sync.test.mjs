import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIstDateRange, parseSlackScanReply, buildFilterQuery } from '../lib/sync-engine.mjs';

test('IST date range includes both selected dates', () => {
  const { oldest, latest } = parseIstDateRange('26/12/26', '27/12/26');
  assert.ok(latest > oldest);
  assert.equal(latest - oldest, 172799);
});

test('SlackScan parser strips emoji slugs and reads textual status', () => {
  const sample = `
    User found!
    Slack ID: \`U0A2SSMH456\`
    Display Name: itzdeep2
    Real Name: Dhritideep Pathak
    Username: madhupathak316
    Email: <mailto:madhupathak316@gmail.com|madhupathak316@gmail.com>
    HCA Status: verified_eligible
    Hackatime Trust: :green: Banned
    NDA Status: Signed
    Seen in (2): <#C083S537USC|blueprint>, <#C0C78SG9L|hq>
  `;
  const parsed = parseSlackScanReply(sample, '1766754420.000100');
  assert.equal(parsed.slack_id, 'U0A2SSMH456');
  assert.equal(parsed.hackatime_trust, 'Banned');
  assert.equal(parsed.channels_seen.length, 2);
});

test('AND/OR filter builder generates safe parameterized SQL', () => {
  const res = buildFilterQuery({ hca_status: ['verified_eligible'], hackatime_trust: ['Banned'] }, 'OR');
  assert.match(res.sql, /hca_status IN \(\?\) OR hackatime_trust IN \(\?\)/);
  assert.deepEqual(res.params, ['verified_eligible', 'Banned']);
});
