import type { RequestHandler } from './$types';

// Five lines, half a second apart, each with the time the server wrote it, so a reader can tell whether they
// arrive one by one or all at the end.
export const GET: RequestHandler = () => {
  const encoder = new TextEncoder();
  let sent = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (sent === 5) return controller.close();
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (cancelled) return;
      sent += 1;
      controller.enqueue(encoder.encode(`${JSON.stringify({ chunk: sent, writtenAt: Date.now() })}\n`));
    },
    cancel() { cancelled = true },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
};
