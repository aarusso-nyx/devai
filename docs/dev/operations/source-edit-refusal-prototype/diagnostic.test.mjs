import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseSourceReplacement } from './diagnostic.mjs';

const encode = (value) => new TextEncoder().encode(value);
const query = '{"protocol":"source-replacement-capability-v1"}';

test('capability query reports unsupported without a grant', () => {
  assert.deepEqual(diagnoseSourceReplacement(encode(query)), {
    status: 'unsupported',
    host_confinement: 'unavailable',
    source_replacement: 'unavailable',
  });
});

test('rejects malformed, invalid UTF-8, oversized, and unexpected inputs', () => {
  for (const request of [
    null,
    encode('{'),
    new Uint8Array([0xff]),
    new Uint8Array(1025),
    encode('null'),
    encode('[]'),
    encode('{}'),
    encode('{"protocol":"source-replacement-capability-v1","target":"secret"}'),
    encode('{"protocol":"other"}'),
    encode('{"protocol":"other","protocol":"source-replacement-capability-v1"}'),
    encode('{"protocol":"source-replacement-capability-v1","protocol":"other"}'),
    encode('{ "protocol":"source-replacement-capability-v1" }'),
    encode('\ufeff' + query),
    encode('{"\\u0070rotocol":"source-replacement-capability-v1"}'),
  ])
    assert.deepEqual(diagnoseSourceReplacement(request), { status: 'invalid-request' });
});

test('response is immutable and does not echo input', () => {
  const result = diagnoseSourceReplacement(encode(query));
  assert.equal(Object.isFrozen(result), true);
  assert.equal(JSON.stringify(result).includes(query), false);
  assert.equal('grant' in result, false);
});
