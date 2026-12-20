import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSaveAccountResult, normalizeSwitchAccountResult} from '../KManager-UI/lib/bridgeResults.ts';

test('failed launch stays distinct from a completed switch', () => {
  const failure = { Success: false, RequiresManualLaunch: true, Error: 'launch_failed' };
  assert.deepEqual(normalizeSwitchAccountResult(JSON.stringify(failure)), failure);
});
test('missing session warning survives even if the client launched', () => {
  const value = { Success: true, RequiresManualLaunch: false, Error: 'missing_session_state' };
  assert.deepEqual(normalizeSwitchAccountResult(JSON.stringify(value)), value);
});
test('saved card can have an incomplete session', () => {
  const value = { Success: true, SessionStateSaved: false, Error: 'client_exit_timeout' };
  assert.deepEqual(normalizeSaveAccountResult(JSON.stringify(value)), value);
});
test('invalid bridge response never reports success', () => {
  assert.equal(normalizeSwitchAccountResult('{').Success, false);
  assert.equal(normalizeSaveAccountResult('invalid').Success, false);
});
test('string false is not a successful operation', () => {
  assert.equal(normalizeSwitchAccountResult('{"Success":"false"}').Success, false);
  assert.equal(normalizeSaveAccountResult('{"success":"false"}').Success, false);
});
test('missing session flag does not imply a confirmed snapshot', () => {
  assert.equal(normalizeSaveAccountResult('{"Success":true}').SessionStateSaved, false);
});
