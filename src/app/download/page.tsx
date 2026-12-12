export default function DownloadPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-6 px-6 text-center">
      <p className="font-[family-name:var(--font-heading)] text-4xl font-extrabold text-primary">
        PULSE DESK
      </p>
      <h1 className="text-xl font-medium">Windows download</h1>
      <p className="text-sm text-muted-foreground">
        Save the zip, extract it (for example to D:\), then double-click{" "}
        <span className="font-mono text-foreground">START-PULSE-DESK.bat</span>.
        No MetaAPI — local Exness MT5 only.
      </p>
      <a
        href="/PulseDesk-Windows.zip"
        download="PulseDesk-Windows.zip"
        className="inline-flex h-12 items-center justify-center rounded-xl bg-primary px-8 text-base font-semibold text-primary-foreground"
      >
        Download PulseDesk-Windows.zip
      </a>
      <p className="text-xs text-muted-foreground">
        After download: extract → run START-PULSE-DESK.bat → connect MT5 accounts
        in the dashboard.
      </p>
    </main>
  );
}
