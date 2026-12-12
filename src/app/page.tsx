import { Suspense } from "react";
import { connection } from "next/server";
import { requireIdentity } from "../../cursor/identity";
import { PulseDesk } from "@/components/desk/pulse-desk";
import { getDeskSnapshot, refreshLocalMt5Status } from "@/lib/trading/desk";

async function DeskApp({ request }: { request: Request }) {
  await connection();
  const identity = await requireIdentity(request);
  if (identity instanceof Response) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="font-[family-name:var(--font-heading)] text-3xl font-extrabold text-primary">
          PULSE DESK
        </p>
        <p className="max-w-md text-sm text-muted-foreground">
          Sign in with Cursor to open your private trading desk. Each signed-in
          person gets their own accounts and bots.
        </p>
      </div>
    );
  }

  const ownerKey = `${identity.stage}:${identity.sub}`;
  await refreshLocalMt5Status();
  const initial = getDeskSnapshot(ownerKey);
  return (
    <PulseDesk
      initial={{
        ...initial,
        viewerName: identity.name || "Trader",
        viewerSimulated: Boolean(identity.simulated),
      }}
    />
  );
}

export default function Home({
  // Next may not pass request to page in all versions — load via headers path
}: {
  params?: Promise<Record<string, string>>;
}) {
  // Build a Request from incoming headers for identity verification
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center font-[family-name:var(--font-heading)] text-2xl text-primary">
          PULSE DESK
        </div>
      }
    >
      <DeskFromHeaders />
    </Suspense>
  );
}

async function DeskFromHeaders() {
  await connection();
  const { headers } = await import("next/headers");
  const h = await headers();
  const request = new Request("http://local/desk", { headers: h });
  return <DeskApp request={request} />;
}
