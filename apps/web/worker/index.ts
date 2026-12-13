export interface AssetsFetcher {
  fetch(request: Request | string): Promise<Response>;
}

export interface ServiceFetcher {
  fetch(request: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WebWorkerEnv {
  ASSETS: AssetsFetcher;
  UPSTREAM_API?: ServiceFetcher;
  UPSTREAM_API_URL?: string;
}

const DEFAULT_UPSTREAM_API_URL = 'https://tapcheck-proxy.tapcheck-proxy.workers.dev';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
]);

export function shouldProxyPath(pathname: string): boolean {
  return (
    pathname === '/health' ||
    pathname === '/actions.json' ||
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/sell/')
  );
}

function buildUpstreamUrl(requestUrl: URL, upstreamBase: string): string {
  const normalizedBase = upstreamBase.replace(/\/+$/, '');
  const upstreamPath = requestUrl.pathname.startsWith('/sell/')
    ? `/api/actions${requestUrl.pathname}`
    : requestUrl.pathname;
  return `${normalizedBase}${upstreamPath}${requestUrl.search}`;
}

export async function proxyApiRequest(
  request: Request,
  upstreamBase: string,
  fetchImpl: typeof fetch = fetch,
  upstreamService?: ServiceFetcher,
): Promise<Response> {
  const requestUrl = new URL(request.url);
  const targetUrl = buildUpstreamUrl(requestUrl, upstreamBase);

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.set(key, value);
    }
  });
  forwardHeaders.set('accept', request.headers.get('accept') || 'application/json');

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && request.body !== null;
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers: forwardHeaders,
    body: hasBody ? request.body : undefined,
    ...(hasBody ? { duplex: 'half' } : {}),
    redirect: 'follow',
  };

  try {
    const upstreamResponse = upstreamService
      ? await upstreamService.fetch(new Request(targetUrl, init))
      : await fetchImpl(targetUrl, init);

    const responseHeaders = new Headers();
    upstreamResponse.headers.forEach((value, key) => {
      if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
        responseHeaders.set(key, value);
      }
    });
    responseHeaders.set('x-hindsight-proxy', 'same-origin');

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'UPSTREAM_UNAVAILABLE',
        message: 'Hindsight API upstream could not be reached. Please retry.',
      }),
      {
        status: 502,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        },
      },
    );
  }
}

export default {
  async fetch(request: Request, env: WebWorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (shouldProxyPath(url.pathname)) {
      const upstreamBase = env.UPSTREAM_API_URL?.trim() || DEFAULT_UPSTREAM_API_URL;
      return proxyApiRequest(request, upstreamBase, fetch, env.UPSTREAM_API);
    }

    return env.ASSETS.fetch(request);
  },
};
