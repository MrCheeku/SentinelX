import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryRateLimiter } from '../src/rateLimit.ts';

test('allows a configured number of requests and rejects the next request', () => {
  const limiter = new InMemoryRateLimiter(2, 60_000);

  assert.deepEqual(limiter.consume('client-a', 1_000), {
    allowed: true, limit: 2, remaining: 1, retryAfterSeconds: 0,
  });
  assert.deepEqual(limiter.consume('client-a', 2_000), {
    allowed: true, limit: 2, remaining: 0, retryAfterSeconds: 0,
  });
  assert.deepEqual(limiter.consume('client-a', 3_000), {
    allowed: false, limit: 2, remaining: 0, retryAfterSeconds: 58,
  });
});

test('resets a client window after the configured duration', () => {
  const limiter = new InMemoryRateLimiter(1, 10_000);
  assert.equal(limiter.consume('client-a', 5_000).allowed, true);
  assert.equal(limiter.consume('client-a', 14_999).allowed, false);
  assert.equal(limiter.consume('client-a', 15_000).allowed, true);
});

test('keeps separate request budgets for different clients', () => {
  const limiter = new InMemoryRateLimiter(1, 60_000);
  assert.equal(limiter.consume('client-a', 1_000).allowed, true);
  assert.equal(limiter.consume('client-b', 1_000).allowed, true);
  assert.equal(limiter.consume('client-a', 1_001).allowed, false);
});

test('bounds the number of tracked keys and prunes expired windows', () => {
  const limiter = new InMemoryRateLimiter(1, 1_000, 1);
  assert.equal(limiter.consume('client-a', 1_000).allowed, true);
  assert.equal(limiter.consume('client-b', 1_500).allowed, false);
  assert.equal(limiter.consume('client-b', 2_000).allowed, true);
});

test('rejects invalid constructor arguments and client keys', () => {
  assert.throws(() => new InMemoryRateLimiter(0, 1_000), RangeError);
  assert.throws(() => new InMemoryRateLimiter(1, 0), RangeError);
  assert.throws(() => new InMemoryRateLimiter(1, 1_000, 0), RangeError);

  const limiter = new InMemoryRateLimiter(1, 1_000);
  assert.throws(() => limiter.consume('   ', 1_000), TypeError);
  assert.throws(() => limiter.consume('client-a', Number.NaN), RangeError);
  assert.throws(() => limiter.consume('client-a', -1), RangeError);
});

test('uses the runtime monotonic clock when no timestamp is supplied', () => {
  const limiter = new InMemoryRateLimiter(1, 60_000);
  const first = limiter.consume('default-clock-client');
  const second = limiter.consume('default-clock-client');

  assert.equal(first.allowed, true);
  assert.equal(second.allowed, false);
  assert.ok(second.retryAfterSeconds > 0);
});

