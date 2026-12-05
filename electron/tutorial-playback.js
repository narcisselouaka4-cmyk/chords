import fs from 'node:fs/promises';
import { Readable } from 'node:stream';

/** Le lecteur HTML fait des requêtes Range pour se déplacer dans les longs MP4. */
export async function tutorialPlaybackResponse(request, file) {
  if (!file || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
  let handle;
  try {
    handle = await fs.open(file, 'r');
    const { size } = await handle.stat();
    const range = request.headers.get('range');
    let start = 0;
    let end = size - 1;
    const headers = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
    if (range) {
      const bounds = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (bounds?.[1]) {
        start = Number(bounds[1]);
        if (bounds[2]) end = Math.min(end, Number(bounds[2]));
      } else if (bounds?.[2]) start = Math.max(0, size - Number(bounds[2]));
      if ((!bounds?.[1] && !bounds?.[2]) || start > end) {
        return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
      }
      headers['content-range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['content-length'] = String(end - start + 1);
    const status = range ? 206 : 200;
    if (request.method === 'HEAD' || !size) return new Response(null, { status, headers });
    const stream = handle.createReadStream({ start, end, signal: request.signal });
    handle = null; // Le flux ferme son descripteur, même après un saut ou une annulation.
    return new Response(Readable.toWeb(stream), { status, headers });
  } catch {
    return new Response(null, { status: 404 });
  } finally {
    await handle?.close().catch(() => {});
  }
}
