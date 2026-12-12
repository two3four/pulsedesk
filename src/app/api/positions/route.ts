import { connection } from "next/server";
import { privateJson, requireDeskViewer } from "@/lib/api-guard";
import { listPositions } from "@/lib/trading/desk";

export async function GET(request: Request) {
  await connection();
  const auth = await requireDeskViewer(request);
  if (auth instanceof Response) return auth;
  const positions = await listPositions(auth.ownerKey);
  return privateJson({ positions });
}
