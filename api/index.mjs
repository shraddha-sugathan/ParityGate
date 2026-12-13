import { createApiHandler } from '../server/api.mjs';

export const config = {
  maxDuration: 60,
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  // Normalize Vercel rewrite `/api/index.mjs?__pg_path=...` back to `/api/...` if needed.
  if (req.url) {
    try {
      const parsed = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
      const subPath = parsed.searchParams.get('__pg_path');
      if (subPath !== null && (parsed.pathname === '/api' || parsed.pathname === '/api/index' || parsed.pathname === '/api/index.mjs')) {
        parsed.searchParams.delete('__pg_path');
        const qs = parsed.searchParams.toString();
        const cleanSub = subPath.replace(/^\/+/, '');
        req.url = `/api/${cleanSub}${qs ? `?${qs}` : ''}`;
      }
    } catch {
      /* keep original req.url */
    }
  }

  const handle = await createApiHandler();
  const handled = await handle(req, res);
  if (!handled && !res.writableEnded) {
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, message: 'API route not found.' }));
  }
}
