'use strict';

// The post-deploy caller pins sit-pos-16.yml at e611490. Its legacy
// BASE_URL is an input alias only. Never send a login to the HTTP origin.
const STAGING = 'https://staging.novapos.io.vn';
const LEGACY_INPUT = 'http://160.191.47.17';
const QA3 = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

function stagingOrigin(input) {
  const value = typeof input === 'string' ? input.replace(/\/+$/, '') : '';
  if (value !== STAGING && value !== LEGACY_INPUT) {
    throw new Error('SIT requires an approved staging origin');
  }
  return STAGING;
}

function verifyStagingBuild(build, expected) {
  if (!/^[0-9a-f]{40}$/.test(expected || '') ||
      build?.environment !== 'staging' || build.commit !== expected) {
    throw new Error('SIT staging environment or revision mismatch');
  }
  return build.commit;
}

function verifyOutlet(staff) {
  if (staff?.outlet_id !== QA3) throw new Error('SIT requires the QA3 outlet');
}

module.exports = { stagingOrigin, verifyStagingBuild, verifyOutlet };
