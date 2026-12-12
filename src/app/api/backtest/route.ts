import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { backtestOne } from "@/lib/trading/desk";

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, {
    mutate: true,
    rateLimit: "backtest",
  });
  if (auth instanceof Response) return auth;

  try {
    const body = (await request.json()) as {
      strategyId?: string;
      symbol?: string;
      days?: number;
    };
    if (!body.strategyId || !body.symbol) {
      return privateJson(
        { error: "strategyId and symbol required" },
        { status: 400 },
      );
    }
    const days = Math.min(90, Math.max(7, Number(body.days) || 30));
    const result = await backtestOne(
      auth.ownerKey,
      body.strategyId,
      body.symbol,
      days,
    );
    return privateJson({ result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Backtest failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
