import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { getDeskSnapshot, runDeskTournament } from "@/lib/trading/desk";

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, {
    mutate: true,
    rateLimit: "tournament",
  });
  if (auth instanceof Response) return auth;

  try {
    const body = (await request.json().catch(() => ({}))) as { days?: number };
    const days = Math.min(90, Math.max(7, Number(body.days) || 45));
    const tournament = await runDeskTournament(auth.ownerKey, days);
    return privateJson({ tournament, desk: getDeskSnapshot(auth.ownerKey) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Tournament failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
