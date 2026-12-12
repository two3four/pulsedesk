import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { getDeskSnapshot, updateAccountRisk } from "@/lib/trading/desk";

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, { mutate: true });
  if (auth instanceof Response) return auth;

  try {
    const body = (await request.json()) as {
      accountId?: string;
      riskPercent?: number;
      mirrorEnabled?: boolean;
      label?: string;
    };
    if (!body.accountId) {
      return privateJson({ error: "accountId required" }, { status: 400 });
    }
    const account = updateAccountRisk(auth.ownerKey, body.accountId, {
      riskPercent: body.riskPercent,
      mirrorEnabled: body.mirrorEnabled,
      label: body.label,
    });
    return privateJson({ account, desk: getDeskSnapshot(auth.ownerKey) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Update failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
