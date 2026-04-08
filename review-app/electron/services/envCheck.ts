import path from 'node:path'
import { readdir, readFile } from 'node:fs/promises'
import { inspectProject } from './project.js'

const envFileCandidates = [
  '.env',
  '.env.local',
  '.env.development',
  '.env.development.local',
  '.env.production',
  '.env.production.local',
]

const ignoredKeys = new Set([
  'NODE_ENV',
  'PORT',
  'HOST',
  'PATH',
  'HOME',
  'SHELL',
  'USER',
  'PWD',
  'TMPDIR',
  'TEMP',
  'MODE',
  'DEV',
  'PROD',
  'SSR',
  'BASE_URL',
])

const envReferencePattern = /\b(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]*)\b/g

const parseEnvKeys = (content: string) => {
  const keys = new Set<string>()
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line
    const match = withoutExport.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=/)
    if (match?.[1]) {
      keys.add(match[1])
    }
  }
  return keys
}

const collectReferencedEnvKeys = async (rootPath: string) => {
  const found = new Set<string>()

  const walk = async (dirPath: string) => {
    const entries = await readdir(dirPath, { withFileTypes: true })
    for (const entry of entries) {
      const entryPath = path.join(dirPath, entry.name)
      if (entry.isDirectory()) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.git' ||
          entry.name === 'dist' ||
          entry.name === 'build' ||
          entry.name === '.next' ||
          entry.name === '.turbo'
        ) {
          continue
        }
        await walk(entryPath)
        continue
      }

      if (!entry.isFile()) {
        continue
      }

      if (!/\.(tsx?|jsx?|mjs|cjs)$/.test(entry.name)) {
        continue
      }

      const content = await readFile(entryPath, 'utf8').catch(() => '')
      if (!content) {
        continue
      }

      for (const match of content.matchAll(envReferencePattern)) {
        const key = match[1]
        if (key) {
          found.add(key)
        }
      }
    }
  }

  await walk(rootPath)
  return found
}

export const detectMissingEnvVars = async (input: { projectPath: string; envVarsContent?: string }) => {
  const inspection = await inspectProject(input.projectPath)
  const runtimePath = inspection.projectPath
  const referencedKeys = await collectReferencedEnvKeys(runtimePath)
  const availableKeys = new Set<string>(Object.keys(process.env))

  for (const fileName of envFileCandidates) {
    const content = await readFile(path.join(runtimePath, fileName), 'utf8').catch(() => '')
    for (const key of parseEnvKeys(content)) {
      availableKeys.add(key)
    }
  }

  if (input.envVarsContent) {
    for (const key of parseEnvKeys(input.envVarsContent)) {
      availableKeys.add(key)
    }
  }

  const missing = Array.from(referencedKeys)
    .filter((key) => !ignoredKeys.has(key) && !key.startsWith('npm_') && !availableKeys.has(key))
    .sort((left, right) => left.localeCompare(right))

  return missing
}
