'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stagingOrigin, verifyStagingBuild, verifyOutlet } = require('./cd-sit-target.cjs');
const staging = 'https://staging.novapos.io.vn';
const sha = 'a'.repeat(40);

test('both the pinned workflow input and the HTTPS input select the same HTTPS target', () => {
  for (const input of [staging, staging + '/', 'http://160.191.47.17', 'http://160.191.47.17/']) {
    assert.equal(stagingOrigin(input), staging);
  }
});

test('reject empty, non-staging and ambiguous origins before running any request', () => {
  for (const input of [undefined, '', 'http://staging.novapos.io.vn', staging + '.example.org',
    staging + '/another-path', staging + '?query', staging + '#fragment', staging + ':444',
    'https://someone@staging.novapos.io.vn', 'http://160.191.47.17.example.org']) {
    assert.throws(() => stagingOrigin(input), /approved staging/);
  }
});

test('verify the staging environment and full commit, including the final read', () => {
  const build = { environment: 'staging', commit: sha };
  assert.equal(verifyStagingBuild(build, sha), sha);
  for (const invalid of [null, { commit: sha }, { ...build, environment: 'production' },
    { ...build, commit: 'b'.repeat(40) }]) {
    assert.throws(() => verifyStagingBuild(invalid, sha), /mismatch/);
  }
  assert.throws(() => verifyStagingBuild({ ...build, commit: '123abcd' }, '123abcd'), /mismatch/);
});

test('same outlet across all logins is insufficient without an exact QA3 match', () => {
  assert.doesNotThrow(() => verifyOutlet({ outlet_id: 'bf3373d1-afba-406a-8b5c-edbe5b076a67' }));
  for (const staff of [null, {}, { outlet_id: 'another-outlet' }]) {
    assert.throws(() => verifyOutlet(staff), /QA3/);
  }
});
