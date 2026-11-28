import { ZodError } from 'zod';
import { id } from '@/shared/decision-schema';
import { chatTurnRequest } from '@/shared/simulate-chat';
import type { ChatErrorEvent, ChatStreamEvent } from '@/shared/chat-stream';
import { simulateChat } from '@/backend/decisions/simulate-chat';
import { AiError } from '@/backend/models/ai-errors';
import { readBoundedText } from '@/backend/infrastructure/bounded-body';
import { CookinError, getWorkspace, verifyOrigin, workspaceIdentity } from '@/backend/workspaces/workspace-access';

const requestLimit = 256_000;

/** Public error shape shared by the JSON response and the NDJSON `error` event. */
function errorBody(error: unknown): Omit<ChatErrorEvent, 'type'> {
  if (error instanceof AiError) return { message: error.message, code: error.code, retry: error.retry, retryAt: error.retryAt };
  if (error instanceof CookinError) return { message: error.message };
  if (error instanceof ZodError || error instanceof SyntaxError) return { message: 'This reply or draft is outside the accepted size or range.' };
  return { message: 'Cookin’ could not finish this response. Your draft has not changed.' };
}

/**
 * POST /api/workspaces/:id/chat — one Simulate conversation turn.
 * With `Accept: application/x-ndjson` the turn streams progress, reply text and
 * a final `complete` or `error` event; otherwise a single JSON body is returned.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    verifyOrigin(request);
    const workspaceId = id.parse((await context.params).id);
    const user = await workspaceIdentity(workspaceId, request.headers);
    if (!user) throw new CookinError('Sign in to continue.', 401);
    const workspace = await getWorkspace(workspaceId, user);
    if (!workspace) throw new CookinError('Workspace not found.', 404);
    const input = chatTurnRequest.parse(JSON.parse(await readBoundedText(request, requestLimit)));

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
            const turn = await simulateChat(workspace, input, { actorId: user.id, signal, onEvent: emit });
            if (!signal.aborted) emit({ type: 'complete', turn });
          } catch (error) {
            if (!signal.aborted) emit({ type: 'error', ...errorBody(error) });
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
    return Response.json(await simulateChat(workspace, input, { actorId: user.id, signal: request.signal }),
      { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const status = error instanceof CookinError ? error.status : error instanceof ZodError || error instanceof SyntaxError ? 400 : 500;
    const body = errorBody(error);
    return Response.json(status === 500 ? { message: 'Could not complete this conversation turn.' } : body,
      { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
