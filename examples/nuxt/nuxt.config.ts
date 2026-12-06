import tailwindcss from '@tailwindcss/vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import type { Plugin } from 'vite'

// Node polyfills are only needed in the browser. vite-plugin-node-polyfills sets
// its aliases in a global `config` hook, which would also replace Node built-ins
// (e.g. `node:module`) in Nuxt's server build and break Vite 8's SSR runtime.
// Re-scope that config to the client environment only.
function clientOnly(plugins: Plugin[]): Plugin[] {
  return plugins.map(({ config, ...plugin }) => ({
    ...plugin,
    applyToEnvironment: (environment) => environment.name === 'client',
    ...(typeof config === 'function' && {
      configEnvironment(name, environmentConfig, env) {
        if (name !== 'client') return
        return (config as any).call(this, environmentConfig, env)
      }
    })
  }))
}

export default defineNuxtConfig({
  compatibilityDate: '2025-03-06',
  ssr: false,
  css: ['~/assets/css/main.css'],
  // Match the other examples' TypeScript settings
  typescript: {
    tsConfig: { compilerOptions: { noUncheckedIndexedAccess: false } }
  },
  vite: {
    // @ts-expect-error Vite version mismatch between plugins and Nuxt's bundled Vite
    plugins: [tailwindcss(), ...clientOnly(nodePolyfills())]
  }
})
