#!/usr/bin/env node
// GOMINI STUDIO MCP server (stdio, local). Tools live in tools.mjs; the cloud entry point is http.mjs.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './tools.mjs';

await createServer().connect(new StdioServerTransport());
