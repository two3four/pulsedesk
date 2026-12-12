import { connection } from "next/server";
import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import {
  getDeskSnapshot,
  setBotStatus,
  unlockWinner,
} from "@/lib/trading/desk";

export async function GET(request: Request) {
  await connection();
  const auth = await requireDeskViewer(request);
  if (auth instanceof Response) return auth;
  const snap = getDeskSnapshot(auth.ownerKey);
  return privateJson({
    bots: snap.bots,
    lockedStrategyId: snap.lockedStrategyId,
  });
}

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, { mutate: true });
  if (auth instanceof Response) return auth;

  try {
    const body = (await request.json()) as {
      action?: "start" | "pause" | "stop" | "unlock";
      botId?: string;
    };

    if (body.action === "unlock") {
      unlockWinner(auth.ownerKey);
      return privateJson(getDeskSnapshot(auth.ownerKey));
    }

    if (!body.botId || !body.action) {
      return privateJson({ error: "botId and action required" }, { status: 400 });
    }

    const status =
      body.action === "start"
        ? "running"
        : body.action === "pause"
          ? "paused"
          : "idle";

    const bot = setBotStatus(auth.ownerKey, body.botId, status);
    return privateJson({ bot, desk: getDeskSnapshot(auth.ownerKey) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Bot action failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
