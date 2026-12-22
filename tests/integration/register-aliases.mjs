// Lets plain Node load application modules that use the bundler-only `@/` alias
// and extensionless relative imports. `#accesshub-*` needs no help: Node resolves
// it through package.json "imports" using the default (non-Worker) condition.
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = new URL('../../', import.meta.url)

registerHooks({
  resolve(specifier, context, nextResolve) {
    // Next publishes these entry points without an "exports" map.
    if (specifier === 'next/server' || specifier === 'next/headers') return nextResolve(`${specifier}.js`, context)
    const isAlias = specifier.startsWith('@/')
    const isRelative = /^\.\.?\//.test(specifier) && context.parentURL?.startsWith(ROOT.href) && !context.parentURL.includes('/node_modules/')
    if (isAlias || isRelative) {
      const base = isAlias ? new URL(specifier.slice(2), ROOT) : new URL(specifier, context.parentURL)
      for (const suffix of ['.ts', '/index.ts']) {
        const candidate = new URL(base.href + suffix)
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context)
      }
      if (isAlias) return nextResolve(base.href, context)
    }
    return nextResolve(specifier, context)
  },
})
