import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = 'test-only-secret-0123456789abcdef';
const child = spawn('./node_modules/.bin/wrangler', ['dev', '--local', '--port', '34790', '--var', `MCP_AUTH_TOKEN:${token}`], { stdio: ['ignore', 'pipe', 'pipe'] });
try {
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Worker startup timed out: ${output}`)), 30000);
    const onData = chunk => { output += chunk; if (output.includes('Ready on')) { clearTimeout(timer); resolve(); } };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Worker exited ${code}: ${output}`)); });
  });
  const url = new URL('http://127.0.0.1:34790/mcp');
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  const client = new Client({ name: 'worker-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const tools = await client.listTools();
  assert(tools.tools.some(tool => tool.name === 'get_upcoming_deadlines'));
  await client.close();
  console.log('Cloudflare Worker authentication and MCP tool discovery passed');
} finally { child.kill('SIGTERM'); }
