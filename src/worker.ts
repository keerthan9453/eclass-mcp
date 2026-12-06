import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createMcpServer } from './core.js';

interface Env {
  MCP_AUTH_TOKEN?: string;
  ECLASS_WS_TOKEN?: string;
  ECLASS_ICS_URL?: string;
  ECLASS_BASE_URL?: string;
  ECLASS_TIMEOUT_MS?: string;
  ECLASS_MAX_FILE_MB?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.MCP_AUTH_TOKEN || new TextEncoder().encode(env.MCP_AUTH_TOKEN).length < 32)
      return new Response('Server authentication is not configured.', { status: 503 });
    const encoder = new TextEncoder();
    const [actual, expected] = await Promise.all([
      crypto.subtle.digest('SHA-256', encoder.encode(request.headers.get('authorization') ?? '')),
      crypto.subtle.digest('SHA-256', encoder.encode(`Bearer ${env.MCP_AUTH_TOKEN}`)),
    ]);
    const a = new Uint8Array(actual), b = new Uint8Array(expected);
    let difference = 0;
    for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
    if (difference !== 0) return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' } });
    if (new URL(request.url).pathname !== '/mcp') return new Response(null, { status: 404 });
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });

    const server = createMcpServer({ ...env, ECLASS_TRANSPORT: 'fetch', ECLASS_USER_AGENT: 'curl/8.7.1' });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch {
      return new Response('Internal server error', { status: 500 });
    } finally {
      await server.close();
    }
  },
};
