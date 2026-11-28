import { ZodError } from 'zod';
import { id } from '@/shared/decision-schema';
import { chatTurnRequest } from '@/shared/simulate-chat';
import type { ChatStreamEvent } from '@/shared/chat-stream';
import { simulateChat } from '@/backend/decisions/simulate-chat';
import { CookinError, getWorkspace, verifyOrigin, workspaceIdentity } from '@/backend/workspaces/workspace-access';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    verifyOrigin(request);
    const workspaceId = id.parse((await context.params).id);
    const user = await workspaceIdentity(workspaceId, request.headers);
    if (!user) throw new CookinError('Sign in to continue.', 401);
    const workspace = await getWorkspace(workspaceId, user);
    if (!workspace) throw new CookinError('Workspace not found.', 404);
    const body = await request.text();
    if (Buffer.byteLength(body) > 256000) throw new CookinError('This request exceeds the size limit.', 413);
    const input = chatTurnRequest.parse(JSON.parse(body));
    if (request.headers.get('accept')?.includes('application/x-ndjson')) {
      const abort = new AbortController();
      const signal = AbortSignal.any([request.signal, abort.signal]);
      const encoder = new TextEncoder();
      let closed = false;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const emit = (event: ChatStreamEvent) => { if (!closed) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); };
          const heartbeat = setInterval(() => emit({ type: 'heartbeat' }), 10000);
          try {
            const turn = await simulateChat(workspace, input, signal, emit);
            if (!signal.aborted) emit({ type: 'complete', turn });
          } catch (error) {
            if (!signal.aborted) emit({ type: 'error', message: error instanceof CookinError ? error.message : 'Cookin’ could not finish this response. Your draft has not changed.' });
          } finally {
            clearInterval(heartbeat);
            if (!closed) { closed = true; controller.close(); }
          }
        },
        cancel() { closed = true; abort.abort(); },
      });
      return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
    }
    return Response.json(await simulateChat(workspace, input, request.signal), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const status = error instanceof CookinError ? error.status : error instanceof ZodError || error instanceof SyntaxError ? 400 : 500;
    const message = error instanceof CookinError ? error.message : status === 400
      ? 'This reply or draft is outside the accepted size or range.' : 'Could not complete this conversation turn.';
    return Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
