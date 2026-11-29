import test from 'node:test';
import assert from 'node:assert/strict';
import { createPkcePair, openState, sealState } from './state.js';
import { recordsToFeature, recordsToHeartRates } from './fit.js';
import { getGarminPrivacyAcknowledgement, saveGarminActivity } from './heartRate.js';

test('state round-trips and rejects tampering or expiry', async () => {
  const sealed = await sealState({ userId: 'u1', verifier: 'v' }, 'secret', 1000);
  assert.deepEqual(await openState(sealed, 'secret', 2000), { userId: 'u1', verifier: 'v', exp: 601000 });
  await assert.rejects(openState(sealed, 'other', 2000));
  await assert.rejects(openState(sealed, 'secret', 700000), /expired/);
});

test('PKCE challenge differs from verifier', async () => {
  const { verifier, challenge } = await createPkcePair();
  assert.notEqual(verifier, challenge);
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
});

test('recordsToFeature keeps only GPS points with times', () => {
  const feature = recordsToFeature([
    { position_lat: 40.1, position_long: -73.1, timestamp: new Date('2026-11-01T08:00:00Z') },
    { heart_rate: 120, timestamp: new Date('2026-11-01T08:00:01Z') },
    { position_lat: 40.2, position_long: -73.2, timestamp: new Date('2026-11-01T08:00:02Z') },
  ], 'Run');
  const line = feature.features[0];
  assert.deepEqual(line.geometry.coordinates, [[-73.1, 40.1], [-73.2, 40.2]]);
  assert.deepEqual(line.properties.coordinateProperties.times, ['2026-11-01T08:00:00.000Z', '2026-11-01T08:00:02.000Z']);
  assert.equal(recordsToFeature([{ position_lat: 1, position_long: 1, timestamp: new Date() }], 'x'), null);
});

test('heart-rate samples retain their own timestamps, including records without GPS', () => {
  const samples = recordsToHeartRates([
    { heart_rate: 120, timestamp: new Date('2026-11-01T08:00:01Z') },
    { heart_rate: 130, timestamp: '2026-11-01T08:00:02Z', position_lat: 40, position_long: -73 },
    { heart_rate: 110 },
    { heart_rate: '140', timestamp: '2026-11-01T08:00:04Z' },
    { position_lat: 40, position_long: -73 },
  ]);
  assert.deepEqual(samples, [
    { timestamp: '2026-11-01T08:00:01.000Z', bpm: 120 },
    { timestamp: '2026-11-01T08:00:02.000Z', bpm: 130 },
    { timestamp: null, bpm: 110 },
  ]);
});

test('Garmin heart rate is saved separately from route data in a transaction', async () => {
  const queries = [];
  let transaction;
  const sql = (strings, ...values) => {
    const query = { text: strings.join('?'), values, then: (resolve) => resolve([]) };
    queries.push(query);
    return query;
  };
  sql.transaction = async (statements) => { transaction = statements; };
  const geojson = recordsToFeature([
    { position_lat: 40, position_long: -73, timestamp: new Date('2026-11-01T08:00:00Z') },
    { position_lat: 41, position_long: -74, timestamp: new Date('2026-11-01T08:00:02Z') },
  ], 'Run');
  await saveGarminActivity(sql, {
    userId: 'user', externalId: 'activity', name: 'Run', geojson,
    recordedAt: '2026-11-01T08:00:00Z',
    records: [{ heart_rate: 120, timestamp: new Date('2026-11-01T08:00:01Z') }],
  });
  assert.equal(transaction.length, 2);
  assert.equal(transaction[0], queries[0]);
  assert.doesNotMatch(JSON.stringify(transaction[0].values), /heart_rate|"bpm"/);
  assert.match(transaction[1].text, /heart_rate_consents/);
  assert.match(JSON.stringify(transaction[1].values), /bpm/);
});

test('activities without heart-rate samples are saved without heart-rate storage', async () => {
  let transactionCalled = false;
  let saved = false;
  const sql = () => ({ then: (resolve) => { saved = true; resolve([]); } });
  sql.transaction = () => { transactionCalled = true; };
  await saveGarminActivity(sql, {
    userId: 'user', externalId: 'activity', name: 'Run', geojson: {},
    recordedAt: '2026-11-01T08:00:00Z', records: [{}],
  });
  assert.equal(saved, true);
  assert.equal(transactionCalled, false);
});

test('a missing or inactive Garmin privacy acknowledgement is not accepted', async () => {
  for (const rows of [[], [{ accepted: null }], [{ accepted: false }]]) {
    assert.equal(await getGarminPrivacyAcknowledgement(() => Promise.resolve(rows), 'user'), false);
  }
  assert.equal(await getGarminPrivacyAcknowledgement(() => Promise.resolve([{ accepted: true }]), 'user'), true);
});
