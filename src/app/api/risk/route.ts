import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { getDeskSnapshot, updateRisk } from "@/lib/trading/desk";
import type { RiskConfig } from "@/lib/trading/types";

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, { mutate: true });
  if (auth instanceof Response) return auth;

  try {
    const body = (await request.json()) as Partial<RiskConfig>;
    const risk = updateRisk(auth.ownerKey, {
      ...(body.riskPercent != null
        ? { riskPercent: Math.min(3, Math.max(0.1, Number(body.riskPercent))) }
        : {}),
      ...(body.maxOpenTrades != null
        ? { maxOpenTrades: Math.min(20, Math.max(1, Number(body.maxOpenTrades))) }
        : {}),
      ...(body.maxDailyLossPercent != null
        ? {
            maxDailyLossPercent: Math.min(
              20,
              Math.max(1, Number(body.maxDailyLossPercent)),
            ),
          }
        : {}),
      ...(body.preferBreakeven != null
        ? { preferBreakeven: Boolean(body.preferBreakeven) }
        : {}),
      ...(body.breakevenBufferPips != null
        ? {
            breakevenBufferPips: Math.min(
              50,
              Math.max(0, Number(body.breakevenBufferPips)),
            ),
          }
        : {}),
      ...(body.trailAfterR != null
        ? { trailAfterR: Math.min(5, Math.max(0.5, Number(body.trailAfterR))) }
        : {}),
      ...(body.trailStepPips != null
        ? { trailStepPips: Math.min(100, Math.max(1, Number(body.trailStepPips))) }
        : {}),
    });
    return privateJson({ risk, desk: getDeskSnapshot(auth.ownerKey) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Risk update failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
