import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const LAYOUT_FILE = fileURLToPath(new URL('../cloud-world/layout.json', import.meta.url));

/** Writes a layout with one mass or route point per line, so changes read well in a diff. */
function formatLayout(layout: { masses: unknown[]; route: unknown[]; planet: unknown }) {
  const lines = (items: unknown[]) => items.map((item) => `    ${JSON.stringify(item)}`).join(',\n');
  return `{\n  "masses": [\n${lines(layout.masses)}\n  ],\n  "route": [\n${lines(layout.route)}\n  ],\n  "planet": ${JSON.stringify(layout.planet)}\n}\n`;
}

/** The layout editor reads and saves the shared layout file through /__layout. */
function layoutStore(): Plugin {
  return {
    name: 'layout-store',
    configureServer(server) {
      server.middlewares.use('/__layout', async (request, response) => {
        try {
          if (request.method === 'GET') {
            response.setHeader('Content-Type', 'application/json');
            response.end(await readFile(LAYOUT_FILE, 'utf8'));
            return;
          }
          if (request.method === 'POST') {
            let body = '';
            for await (const chunk of request) body += chunk;
            const layout = JSON.parse(body);
            if (!Array.isArray(layout.masses) || !Array.isArray(layout.route) || typeof layout.planet !== 'object') {
              throw new Error('not a layout');
            }
            await writeFile(LAYOUT_FILE, formatLayout(layout));
            response.end('saved');
            return;
          }
          response.statusCode = 405;
          response.end();
        } catch (error) {
          response.statusCode = 400;
          response.end(String(error));
        }
      });
    },
  };
}

// The cloud world lives in ../cloud-world and is shared with the final render.
// The build holds only the flight test, for phones on the same network: `npm run phone`
// serves it without the dev server's layout endpoint, so nothing on the network can write.
export default defineConfig({
  server: { fs: { allow: ['..'] } },
  plugins: [layoutStore()],
  build: {
    target: 'es2022',
    rollupOptions: { input: { flight: 'flight.html' } },
  },
});
