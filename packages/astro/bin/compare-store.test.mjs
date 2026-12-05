import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CompareStoreError,
  compareWranglerConfig,
  parseCompareStoreArguments,
  runCompareStore,
} from './compare-store.mjs';

test('reads a bucket name, and a local state directory when given', () => {
  assert.deepEqual(parseCompareStoreArguments(['--bucket', 'example-docs']), {
    bucket: 'example-docs',
    local: undefined,
  });
  assert.deepEqual(
    parseCompareStoreArguments(['--bucket', 'example-docs', '--local', 'x']),
    { bucket: 'example-docs', local: 'x' },
  );
});

test('refuses no bucket, a name R2 does not allow, and an unknown option', () => {
  for (const args of [
    [],
    ['--bucket', 'Example_Docs'],
    ['--bucket', 'example-docs', '--env', 'production'],
  ]) {
    assert.throws(() => parseCompareStoreArguments(args), CompareStoreError);
  }
});

test('binds the bucket remotely, unless it reads a local one', () => {
  assert.deepEqual(
    compareWranglerConfig('example-docs', undefined).r2_buckets,
    [{ binding: 'CONTENT', bucket_name: 'example-docs', remote: true }],
  );
  assert.deepEqual(compareWranglerConfig('example-docs', 'state').r2_buckets, [
    { binding: 'CONTENT', bucket_name: 'example-docs' },
  ]);
});

test('stops before reading anything when the arguments are wrong', async () => {
  await assert.rejects(runCompareStore(['--bucket']), CompareStoreError);
});
