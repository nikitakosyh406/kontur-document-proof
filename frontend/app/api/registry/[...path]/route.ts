import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const backend = process.env.KONTUR_API_URL || 'http://127.0.0.1:8100';
const dataDir = process.env.KONTUR_DATA_DIR || path.resolve(process.cwd(), '../data');

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await context.params;
  const route = segments.join('/');
  const permitted = request.method === 'GET'
    ? /^(health|integration\/onec|blockchain\/config|documents|events|documents\/[A-Z0-9-]+(?:\/file)?)$/.test(route)
    : /^(documents|verify|examples|documents\/[A-Z0-9-]+\/registration)$/.test(route);
  if (!permitted) return Response.json({ detail: 'Маршрут не найден' }, { status: 404 });
  // This gateway is for a local single-user workspace, not a public deployment.
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!host || !['127.0.0.1:3100', 'localhost:3100'].includes(host)) return Response.json({ detail: 'Недопустимый адрес приложения' }, { status: 403 });
  // Next.js can normalize request.url to localhost even for a 127.0.0.1 request.
  const expectedOrigin = `http://${host}`;
  if ((origin && origin !== expectedOrigin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json({ detail: 'Запрос с другого сайта запрещён' }, { status: 403 });
  }
  if (Number(request.headers.get('content-length') || 0) > 21 * 1024 * 1024) return Response.json({ detail: 'Максимальный размер PDF — 20 МБ' }, { status: 413 });
  try {
    const key = process.env.KONTUR_API_KEY || (await readFile(path.join(dataDir, 'api-key.txt'), 'utf8')).trim();
    const headers: Record<string, string> = { 'X-API-Key': key };
    const contentType = request.headers.get('content-type');
    if (contentType) headers['Content-Type'] = contentType;
    let body: ArrayBuffer | undefined;
    if (request.method !== 'GET') {
      body = await request.arrayBuffer();
      if (body.byteLength > 21 * 1024 * 1024) return Response.json({ detail: 'Максимальный размер PDF — 20 МБ' }, { status: 413 });
    }
    const response = await fetch(`${backend}/${segments.map(encodeURIComponent).join('/')}`, { method: request.method, headers, body, cache: 'no-store', signal: AbortSignal.timeout(30000) });
    const output = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    for (const name of ['Content-Type', 'Content-Disposition']) { const value = response.headers.get(name); if (value) output.set(name, value); }
    return new Response(response.body, { status: response.status, headers: output });
  } catch {
    return Response.json({ detail: 'Сервер документов недоступен. Запустите FastAPI и повторите запрос.' }, { status: 503 });
  }
}

export const GET = proxy;
export const POST = proxy;
