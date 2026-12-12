import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { connectAccount } from "@/lib/trading/desk";

export async function POST(request: Request) {
  const auth = await requireDeskViewer(request, {
    mutate: true,
    rateLimit: "connect",
  });
  if (auth instanceof Response) return auth;

  try {
    const body = (await request.json()) as {
      login?: string;
      password?: string;
      server?: string;
      mode?: "demo" | "real";
      forcePaper?: boolean;
      riskPercent?: number;
      label?: string;
      terminalPath?: string;
    };

    if (!body.login || !body.password || !body.server || !body.mode) {
      return privateJson(
        { error: "login, password, server, and mode are required" },
        { status: 400 },
      );
    }

    if (body.mode !== "demo" && body.mode !== "real") {
      return privateJson({ error: "mode must be demo or real" }, { status: 400 });
    }

    const result = await connectAccount(auth.ownerKey, {
      login: body.login,
      password: body.password,
      server: body.server,
      mode: body.mode,
      forcePaper: body.forcePaper,
      riskPercent: body.riskPercent,
      label: body.label,
      terminalPath: body.terminalPath,
    });

    return privateJson(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connect failed";
    return privateJson({ error: message }, { status: 400 });
  }
}
