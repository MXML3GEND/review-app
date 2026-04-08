import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PackageManager, ReviewFramework } from '../../src/services/review.js'
import { normalizePath } from './storage.js'

const execFileAsync = promisify(execFile)

const candidateViteFiles = [
  'vite.config.ts',
  'vite.config.js',
  'vite.config.mts',
  'vite.config.mjs',
  'vite.config.cjs',
]

type PackageJson = {
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  packageManager?: string
}

export type ProjectInspection = {
  projectPath: string
  gitRoot?: string
  branches: string[]
  packageManager: PackageManager
  framework: ReviewFramework
  supported: boolean
  reason?: string
  originUrl?: string
  githubRepoFullName?: string
}

const fileExists = async (filePath: string) => {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

const readPackageJson = async (projectPath: string): Promise<PackageJson | null> => {
  const packageJsonPath = path.join(projectPath, 'package.json')
  if (!(await fileExists(packageJsonPath))) {
    return null
  }

  try {
    const raw = await readFile(packageJsonPath, 'utf8')
    return JSON.parse(raw) as PackageJson
  } catch {
    return null
  }
}

const resolveRuntimeRoot = async (selectedPath: string, gitRoot: string) => {
  const selectedPackage = await readPackageJson(selectedPath)
  if (selectedPackage) {
    return { runtimePath: selectedPath, packageJson: selectedPackage }
  }

  const rootPackage = await readPackageJson(gitRoot)
  if (rootPackage) {
    return { runtimePath: gitRoot, packageJson: rootPackage }
  }

  return null
}

const detectPackageManager = (packageJson: PackageJson): PackageManager => {
  const declared = packageJson.packageManager?.toLowerCase() ?? ''

  if (declared.startsWith('pnpm')) {
    return 'pnpm'
  }

  if (declared.startsWith('yarn')) {
    return 'yarn'
  }

  if (declared.startsWith('bun')) {
    return 'bun'
  }

  return 'npm'
}

const detectPackageManagerFromLockfiles = async (projectPath: string): Promise<PackageManager> => {
  if (await fileExists(path.join(projectPath, 'pnpm-lock.yaml'))) {
    return 'pnpm'
  }

  if (await fileExists(path.join(projectPath, 'yarn.lock'))) {
    return 'yarn'
  }

  if (await fileExists(path.join(projectPath, 'bun.lockb'))) {
    return 'bun'
  }

  return 'npm'
}

const hasViteConfigFile = async (projectPath: string) => {
  for (const candidate of candidateViteFiles) {
    if (await fileExists(path.join(projectPath, candidate))) {
      return true
    }
  }

  return false
}

const detectFramework = async (
  projectPath: string,
  packageJson: PackageJson,
): Promise<ReviewFramework> => {
  const scripts = packageJson.scripts ?? {}
  const deps = {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.devDependencies ?? {}),
  }

  const scriptText = Object.values(scripts).join(' ').toLowerCase()
  const isNext =
    Boolean(deps.next) ||
    scriptText.includes('next dev') ||
    scriptText.includes('next start') ||
    scriptText.includes('next ')
  const isVite =
    Boolean(deps.vite) ||
    scriptText.includes('vite') ||
    (await hasViteConfigFile(projectPath))

  if (isNext) {
    return 'next'
  }

  if (isVite) {
    return 'vite'
  }

  return 'unknown'
}

const detectGitRoot = async (projectPath: string) => {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', projectPath, 'rev-parse', '--show-toplevel'],
      { encoding: 'utf8' },
    )
    return stdout.trim() || null
  } catch {
    return null
  }
}

const detectOriginUrl = async (projectPath: string) => {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', projectPath, 'remote', 'get-url', 'origin'],
      { encoding: 'utf8' },
    )
    return stdout.trim() || null
  } catch {
    return null
  }
}

const parseGithubRepoFullName = (originUrl: string | null) => {
  if (!originUrl) {
    return null
  }

  const normalized = originUrl.trim().replace(/\.git$/i, '')
  const sshMatch = normalized.match(/^git@github\.com:(.+\/.+)$/i)
  if (sshMatch) {
    return sshMatch[1].toLowerCase()
  }

  try {
    const parsed = new URL(normalized)
    if (parsed.hostname !== 'github.com') {
      return null
    }

    return parsed.pathname.replace(/^\/+/, '').toLowerCase()
  } catch {
    return null
  }
}

const listLocalBranches = async (projectPath: string) => {
  const { stdout } = await execFileAsync(
    'git',
    ['-C', projectPath, 'for-each-ref', 'refs/heads', '--format=%(refname:short)'],
    { encoding: 'utf8' },
  )

  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right))
}

export const inspectProject = async (projectPath: string): Promise<ProjectInspection> => {
  const normalizedPath = normalizePath(projectPath)
  const gitRoot = await detectGitRoot(normalizedPath)

  if (!gitRoot) {
    return {
      projectPath: normalizedPath,
      branches: [],
      packageManager: 'npm',
      framework: 'unknown',
      supported: false,
      reason: 'Selected folder is not a Git repository.',
    }
  }

  const originUrl = await detectOriginUrl(gitRoot)
  const githubRepoFullName = parseGithubRepoFullName(originUrl)
  const runtimeRoot = await resolveRuntimeRoot(normalizedPath, gitRoot)

  if (!runtimeRoot) {
    return {
      projectPath: normalizedPath,
      gitRoot,
      branches: await listLocalBranches(gitRoot).catch(() => []),
      packageManager: 'npm',
      framework: 'unknown',
      supported: false,
      reason: 'package.json was not found in the selected project or repository root.',
      originUrl: originUrl ?? undefined,
      githubRepoFullName: githubRepoFullName ?? undefined,
    }
  }

  const { runtimePath, packageJson } = runtimeRoot
  const packageManager = detectPackageManager(packageJson)
  const lockfilePackageManager = await detectPackageManagerFromLockfiles(runtimePath)
  const resolvedPackageManager =
    packageJson.packageManager?.trim().length ? packageManager : lockfilePackageManager
  const framework = await detectFramework(runtimePath, packageJson)
  const branches = await listLocalBranches(gitRoot).catch(() => [])

  if (branches.length === 0) {
    return {
      projectPath: runtimePath,
      gitRoot,
      branches,
      packageManager: resolvedPackageManager,
      framework,
      supported: false,
      reason: 'No local branches were found to compare.',
      originUrl: originUrl ?? undefined,
      githubRepoFullName: githubRepoFullName ?? undefined,
    }
  }

  if (framework === 'unknown') {
    return {
      projectPath: runtimePath,
      gitRoot,
      branches,
      packageManager: resolvedPackageManager,
      framework,
      supported: false,
      reason: 'No supported dev framework was detected. MVP supports Vite and Next only.',
      originUrl: originUrl ?? undefined,
      githubRepoFullName: githubRepoFullName ?? undefined,
    }
  }

  return {
    projectPath: runtimePath,
    gitRoot,
    branches,
    packageManager: resolvedPackageManager,
    framework,
    supported: true,
    originUrl: originUrl ?? undefined,
    githubRepoFullName: githubRepoFullName ?? undefined,
  }
}
