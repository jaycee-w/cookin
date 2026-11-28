import { CookinError } from './http-error';

/**
 * Reads a request body as text, stopping as soon as it exceeds `limit` bytes.
 * Unlike `request.text()`, an oversized or endless body is never fully buffered.
 */
export async function readBoundedText(request: Request, limit: number) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new CookinError('This request exceeds the size limit.', 413);
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new CookinError('This request exceeds the size limit.', 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
