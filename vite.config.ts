import { defineConfig } from 'vite';

/**
 * OpenAI serves no CORS headers on its inference endpoints, so a browser can
 * GET /v1/models but every POST fails outright. Anthropic supports direct
 * browser calls (via `anthropic-dangerous-direct-browser-access`) and is
 * called straight from the page; OpenAI is routed through this dev-server
 * proxy instead. The key still only ever travels from this browser to this
 * local server to OpenAI — it is never stored or seen by anything else.
 */
const openaiProxy = {
  '/openai': {
    target: 'https://api.openai.com',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/openai/, ''),
  },
};

export default defineConfig({
  server: { proxy: openaiProxy },
  preview: { proxy: openaiProxy },
});
