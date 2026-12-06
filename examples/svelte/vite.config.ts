import adapter from '@sveltejs/adapter-static'
import { sveltekit } from '@sveltejs/kit/vite'
import tailwindcss from '@tailwindcss/vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter({
        fallback: 'index.html'
      })
    }),
    tailwindcss(),
    nodePolyfills({ include: ['buffer', 'process', 'util', 'stream', 'events', 'crypto'] })
  ],
  ssr: {
    noExternal: [],
    external: ['net']
  }
})
