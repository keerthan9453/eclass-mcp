#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { createMcpServer } from "./core.js";
// `setup`: guided token setup (see src/setup.ts). Runs instead of the MCP server.
if (process.argv[2] === "setup") {
    const { runSetup } = await import("./setup.js");
    process.exit(await runSetup(process.argv.slice(3)));
}
// `--demo`: run against a built-in fake eClass so you can try the tools without any credentials.
if (process.argv.includes("--demo")) {
    const { startMock, GOOD_TOKEN } = await import("../demo/mock-eclass.mjs");
    const { base } = await startMock();
    process.env.ECLASS_BASE_URL = base;
    process.env.ECLASS_WS_TOKEN = GOOD_TOKEN;
    process.env.ECLASS_ICS_URL = `${base}/calendar/export_execute.php?authtoken=ok`;
    console.error(`[demo] fake eClass at ${base}`);
}
if (process.env.MCP_TRANSPORT === "http") {
    const key = process.env.MCP_AUTH_TOKEN;
    if (!key || Buffer.byteLength(key) < 32)
        throw new Error("HTTP mode requires MCP_AUTH_TOKEN of at least 32 bytes.");
    const port = Number(process.env.PORT ?? 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("PORT must be a valid TCP port.");
    const expected = Buffer.from(`Bearer ${key}`);
    createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const supplied = Buffer.from(req.headers.authorization ?? "");
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            res.writeHead(401, { "WWW-Authenticate": "Bearer", "Cache-Control": "no-store" }).end();
            return;
        }
        if (req.url !== "/mcp") {
            res.writeHead(404).end();
            return;
        }
        if (req.method !== "POST") {
            res.writeHead(405, { Allow: "POST" }).end();
            return;
        }
        const server = createMcpServer(process.env);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on("close", () => { void transport.close(); void server.close(); });
        try {
            await server.connect(transport);
            await transport.handleRequest(req, res);
        }
        catch {
            if (!res.headersSent)
                res.writeHead(500).end();
            else
                res.end();
        }
    }).listen(port, "0.0.0.0", () => console.error(`eclass MCP HTTP listening on port ${port}`));
}
else {
    await createMcpServer(process.env).connect(new StdioServerTransport());
    console.error(`eclass MCP running (ICS: ${process.env.ECLASS_ICS_URL ? "on" : "off"}, API: ${process.env.ECLASS_WS_TOKEN ? "on" : "off"})`);
    process.stdin.on("close", () => process.exit(0));
}
