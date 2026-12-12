import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { getDeskSnapshot, listPositions, tickDesk } from "@/lib/trading/desk";

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, {
    mutate: true,
    rateLimit: "tick",
  });
  if (auth instanceof Response) return auth;

  try {
    const tick = await tickDesk(auth.ownerKey);
    const positions = await listPositions(auth.ownerKey);
    return privateJson({
      tick,
      positions,
      desk: getDeskSnapshot(auth.ownerKey),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Tick failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
