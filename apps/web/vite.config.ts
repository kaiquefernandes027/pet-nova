import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { env } from 'node:process';

const port = Number(env.PET_NOVA_WEB_PORT ?? 4189);
const backend = 'http://127.0.0.1:' + (env.PET_NOVA_API_PORT ?? 4318);
const proxy = { '/api': { target: backend }, '/p/': { target: backend, rewrite: (value: string) => value.replace('/p/', '/api/v1/share/') } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port, proxy },
  preview: { port, proxy },
});
