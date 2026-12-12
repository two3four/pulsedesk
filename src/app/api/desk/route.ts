import { connection } from "next/server";
import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { getDeskSnapshot, refreshLocalMt5Status } from "@/lib/trading/desk";

export async function GET(request: Request) {
  await connection();
  const auth = await requireDeskViewer(request);
  if (auth instanceof Response) return auth;
  await refreshLocalMt5Status();
  return privateJson({
    ...getDeskSnapshot(auth.ownerKey),
    viewerName: auth.name,
    viewerSimulated: auth.simulated,
  });
}
