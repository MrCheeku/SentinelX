export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
};

type WindowState = {
  startedAt: number;
  count: number;
};

/**
 * Small single-process fixed-window limiter for endpoints that call paid APIs.
 * Use a shared gateway limiter as well when deploying multiple server instances.
 */
export class InMemoryRateLimiter {
  private readonly windows = new Map<string, WindowState>();
  // Earliest tracked expiry: avoid scanning the whole map on every rejected key.
  private nextCleanupAt = Number.POSITIVE_INFINITY;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError("Rate limit must be a positive safe integer.");
    }
    if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new RangeError("Window duration must be a positive safe integer.");
    }
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 1) {
      throw new RangeError("Maximum tracked keys must be a positive safe integer.");
    }
  }

  consume(key: string, nowMs = performance.now()): RateLimitResult {
    if (typeof key !== "string" || !key.trim()) {
      throw new TypeError("Rate-limit key must be a non-empty string.");
    }
    if (!Number.isFinite(nowMs) || nowMs < 0) {
      throw new RangeError("Current time must be a non-negative finite number.");
    }

    const existing = this.windows.get(key);
    if (existing && nowMs - existing.startedAt < this.windowMs) {
      if (existing.count >= this.limit) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((this.windowMs - (nowMs - existing.startedAt)) / 1000),
        );
        return {
          allowed: false,
          limit: this.limit,
          remaining: 0,
          retryAfterSeconds,
        };
      }

      existing.count += 1;
      return {
        allowed: true,
        limit: this.limit,
        remaining: this.limit - existing.count,
        retryAfterSeconds: 0,
      };
    }

    // Only sweep when the earliest tracked window could have expired. Under
    // key churn, a saturated table therefore rejects quickly instead of doing
    // an O(maxKeys) scan for every new client key.
    if (this.windows.size >= this.maxKeys && nowMs >= this.nextCleanupAt) {
      let nextExpiry = Number.POSITIVE_INFINITY;
      for (const [trackedKey, state] of this.windows) {
        const expiresAt = state.startedAt + this.windowMs;
        if (expiresAt <= nowMs) {
          this.windows.delete(trackedKey);
        } else if (expiresAt < nextExpiry) {
          nextExpiry = expiresAt;
        }
      }
      this.nextCleanupAt = nextExpiry;
    }

    // Fail closed rather than growing the map without a bound under key churn.
    if (!this.windows.has(key) && this.windows.size >= this.maxKeys) {
      return {
        allowed: false,
        limit: this.limit,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(this.windowMs / 1000)),
      };
    }

    this.windows.set(key, { startedAt: nowMs, count: 1 });
    this.nextCleanupAt = Math.min(
      this.nextCleanupAt,
      nowMs + this.windowMs,
    );
    return {
      allowed: true,
      limit: this.limit,
      remaining: this.limit - 1,
      retryAfterSeconds: 0,
    };
  }
}
