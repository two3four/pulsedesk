import { NextResponse } from "next/server";

/**
 * Refuse cross-site state-changing requests.
 * Allow same-origin / none; if Sec-Fetch-Site is missing, require Origin present and not "null".
 * Do NOT compare Origin to Host — published apps sit behind a proxy.
 */
export function refuseCrossSite(request: Request): NextResponse | null {
  const site = request.headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") return null;
  if (site && site !== "same-origin" && site !== "none") {
    return NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 });
  }
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") {
    return NextResponse.json({ error: "Missing origin" }, { status: 403 });
  }
  return null;
}
