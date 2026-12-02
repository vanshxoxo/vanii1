export interface RateLimitRpcClient {
  rpc: (
    fn: string,
    params: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
  source: "distributed" | "local_fallback";
}

export const SERVICEABILITY_WINDOW_SEC = 60;
export const SERVICEABILITY_MAX_REQ_PER_IP = 20;
export const SERVICEABILITY_MAX_INVALID_PIN_PER_IP = 5;

const localBuckets = new Map<string, number[]>();
let loggedFallbackWarning = false;

export function normalizeIp(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[^\da-fA-F.:]/g, "").slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Extracts client IP from edge/proxy headers, prioritizing the originating client hop.
 */
export function extractClientIp(request: Request): string {
  const cfIp = normalizeIp(request.headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;

  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((part) => normalizeIp(part))
      .filter((part): part is string => Boolean(part));
    if (parts.length > 0) return parts[0];
  }

  const envoyIp = normalizeIp(request.headers.get("x-envoy-external-address"));
  if (envoyIp) return envoyIp;

  const realIp = normalizeIp(request.headers.get("x-real-ip"));
  if (realIp) return realIp;

  return "unknown";
}

export function checkLocalRateLimit(
  key: string,
  maxRequests: number,
  windowSec: number,
  now = Date.now()
): RateLimitResult {
  const windowMs = Math.max(1, windowSec) * 1000;
  const cutoff = now - windowMs;

  if (localBuckets.size > 2000) {
    for (const [bucketKey, stamps] of localBuckets.entries()) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) localBuckets.delete(bucketKey);
      else localBuckets.set(bucketKey, fresh);
    }
  }

  const existing = (localBuckets.get(key) || []).filter((t) => t > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    localBuckets.set(key, existing);
    return { allowed: false, remaining: 0, retryAfterSec, source: "local_fallback" };
  }

  existing.push(now);
  localBuckets.set(key, existing);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.length),
    retryAfterSec: 0,
    source: "local_fallback",
  };
}

/**
 * Enforces a distributed PostgreSQL rate limit across stateless Edge isolates,
 * degrading cleanly to per-isolate memory only if the RPC migration is not yet deployed.
 */
export async function checkDistributedRateLimit(
  service: RateLimitRpcClient,
  key: string,
  maxRequests: number,
  windowSec: number
): Promise<RateLimitResult> {
  try {
    const { data, error } = await service.rpc("check_rate_limit", {
      p_key: key,
      p_max_requests: maxRequests,
      p_window_seconds: windowSec,
    });

    const row = Array.isArray(data) ? data[0] : data;
    if (!error && row && typeof (row as Record<string, unknown>).allowed === "boolean") {
      const typed = row as { allowed: boolean; remaining?: number; retry_after?: number };
      return {
        allowed: typed.allowed,
        remaining: Math.max(0, Number(typed.remaining ?? 0)),
        retryAfterSec: typed.allowed ? 0 : Math.max(1, Number(typed.retry_after ?? windowSec)),
        source: "distributed",
      };
    }

    if (!loggedFallbackWarning) {
      loggedFallbackWarning = true;
      console.warn(
        "[shiprocket] Distributed check_rate_limit RPC unavailable; using local isolate fallback.",
        error?.code || error?.message || "invalid_rpc_response"
      );
    }
  } catch (err) {
    if (!loggedFallbackWarning) {
      loggedFallbackWarning = true;
      console.warn(
        "[shiprocket] Distributed rate-limit check failed; using local isolate fallback.",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return checkLocalRateLimit(key, maxRequests, windowSec);
}
