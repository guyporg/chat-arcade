// Vercel entry point. vercel.json maps /mcp to this function.
import { handleMcp } from '../src/arcade.js';

export default {
  fetch: (request) => handleMcp(request),
};
