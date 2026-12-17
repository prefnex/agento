import env from '#start/env'

export function parseExtensionPackages(raw: string | undefined): string[] {
  if (!raw) return []

  const seen = new Set<string>()
  const packages: string[] = []

  for (const entry of raw.split(',')) {
    const trimmed = entry.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    packages.push(trimmed)
  }

  return packages
}

const extensionsConfig = {
  packages: parseExtensionPackages(env.get('EXTENSIONS')),
}

export default extensionsConfig
