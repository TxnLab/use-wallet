import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // Source files import each other as `src/...` (tsconfig `baseUrl`). Vitest 4 no
    // longer falls back to resolving bare specifiers from the project root.
    alias: [{ find: /^src\//, replacement: fileURLToPath(new URL('./src/', import.meta.url)) }]
  },
  test: {
    name: 'use-wallet',
    dir: './src',
    watch: false,
    globals: true,
    setupFiles: './setupTests.ts',
    deps: {
      // Import CommonJS packages the way Node and bundlers do, without Vitest's
      // named-export shim, so a dynamic import that only works under Vitest fails here
      interopDefault: false
    }
  }
})
