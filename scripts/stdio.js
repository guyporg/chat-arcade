// Runs the server over stdio, for desktop apps that start MCP servers themselves.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from '../src/arcade.js';

serveStdio(createServer);
