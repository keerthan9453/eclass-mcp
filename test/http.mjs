import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = 'test-only-secret-0123456789abcdef';
const port = 34789;
const child = spawn(process.execPath, ['dist/index.js', '--demo'], {
  env: { ...process.env, MCP_TRANSPORT: 'http', MCP_AUTH_TOKEN: token, PORT: String(port) },
  stdio: ['ignore', 'ignore', 'pipe'],
});
try {
  let logs = '';
  for await (const chunk of child.stderr) {
    logs += chunk;
    if (logs.includes('HTTP listening')) break;
  }
  const url = new URL(`http://127.0.0.1:${port}/mcp`);
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal((await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer wrong' } })).status, 401);
  const client = new Client({ name: 'http-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
  await client.connect(transport);
  const tools = await client.listTools();
  assert(tools.tools.some(tool => tool.name === 'list_courses'));
  const result = await client.callTool({ name: 'check_connection', arguments: {} });
  assert.equal(result.isError, undefined);
  await client.close();
  console.log('HTTP authentication and MCP tool call passed');
} finally {
  child.kill();
  if (child.exitCode === null) await once(child, 'exit');
}
