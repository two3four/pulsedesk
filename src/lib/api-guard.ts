import { NextResponse } from "next/server";
import { requireIdentity } from "../../cursor/identity";
import { refuseCrossSite } from "./csrf";

type RateBucket = { count: number; resetAt: number };

const rateBuckets = new Map<string, RateBucket>();

const RATE_LIMITS: Record<string, { max: number; windowMs: number }> = {
  tick: { max: 1, windowMs: 2_000 },
  tournament: { max: 1, windowMs: 30_000 },
  backtest: { max: 2, windowMs: 15_000 },
  connect: { max: 5, windowMs: 60_000 },
  mutate: { max: 30, windowMs: 60_000 },
};

function rateLimitResponse(retryAfterSec: number) {
  return NextResponse.json(
    { error: "Too many requests — slow down and try again" },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSec),
        "Cache-Control": "private, no-store",
      },
    },
  );
}

export function checkRateLimit(
  ownerKey: string,
  kind: keyof typeof RATE_LIMITS,
): NextResponse | null {
  const rule = RATE_LIMITS[kind];
  if (!rule) return null;
  const key = `${ownerKey}:${kind}`;
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + rule.windowMs };
    rateBuckets.set(key, bucket);
  }
  if (bucket.count >= rule.max) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return rateLimitResponse(retryAfterSec);
  }
  bucket.count += 1;
  return null;
}

export type Authed = {
  ownerKey: string;
  name: string;
  simulated: boolean;
};

/**
 * Require a verified Cursor viewer and (for mutations) same-origin.
 * Desk state is keyed by stage + sub so each person has an isolated session.
 */
export async function requireDeskViewer(
  request: Request,
  opts?: {
    mutate?: boolean;
    rateLimit?: keyof typeof RATE_LIMITS;
  },
): Promise<Authed | NextResponse> {
  if (opts?.mutate) {
    const blocked = refuseCrossSite(request);
    if (blocked) return blocked;
  }

  const identity = await requireIdentity(request);
  if (identity instanceof Response) {
    return NextResponse.json(
      { error: "Sign in required" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  // Isolate preview vs production and each viewer
  const ownerKey = `${identity.stage}:${identity.sub}`;

  if (opts?.rateLimit) {
    const limited = checkRateLimit(ownerKey, opts.rateLimit);
    if (limited) return limited;
  } else if (opts?.mutate) {
    const limited = checkRateLimit(ownerKey, "mutate");
    if (limited) return limited;
  }

  return {
    ownerKey,
    name: identity.name || (identity.kind === "key" ? "API key" : "Trader"),
    simulated: Boolean(identity.simulated),
  };
}

export function privateJson(data: unknown, init?: { status?: number }) {
  return NextResponse.json(data, {
    status: init?.status ?? 200,
    headers: { "Cache-Control": "private, no-store" },
  });
}
