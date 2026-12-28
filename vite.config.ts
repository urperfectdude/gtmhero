import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { blog } from './scripts/blog.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), blog()],
  // GitHub Pages serves project sites from /<repo>/, so CI sets VITE_BASE_PATH
  base: process.env.VITE_BASE_PATH ?? '/',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
