import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { disconnectAccount, getDeskSnapshot } from "@/lib/trading/desk";

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, { mutate: true });
  if (auth instanceof Response) return auth;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      accountId?: string;
    };
    await disconnectAccount(auth.ownerKey, body.accountId);
    return privateJson(getDeskSnapshot(auth.ownerKey));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Disconnect failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
