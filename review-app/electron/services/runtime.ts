import path from 'node:path'
import { access, copyFile, lstat, writeFile } from 'node:fs/promises'
import type {
  AddCommentInput,
  CommentRecord,
  ProjectSummary,
  StartVersionInput,
  StartVersionResult,
  StopVersionInput,
  VersionSlot,
} from '../../src/services/review.js'
import { CommentStore } from './comments.js'
import { createWorktree, hasBranch, removeWorktree } from './git.js'
import { inspectProject, type ProjectInspection } from './project.js'
import {
  ensureDependenciesInstalled,
  findAvailablePort,
  startDevServer,
  stopDevServer,
  waitForServer,
} from './process.js'
import { ensureDir, hashProjectPath, readJsonFile, removePath, writeJsonFile } from './storage.js'

type ActiveVersion = {
  branch: string
  port: number
  routeKey: string
  worktreePath: string
  child: Awaited<ReturnType<typeof startDevServer>>
  framework: ProjectInspection['framework']
  packageManager: ProjectInspection['packageManager']
}

type ProjectState = {
  inspection: ProjectInspection
  activeVersions: Partial<Record<VersionSlot, ActiveVersion>>
}

type RuntimeStateFile = {
  activeWorktrees: Array<{
    projectPath: string
    worktreePath: string
  }>
}

const DEFAULT_STATE: RuntimeStateFile = {
  activeWorktrees: [],
}

const preferredPortForSlot: Record<VersionSlot, number> = {
  A: 3000,
  B: 3001,
}

const mirroredRuntimeFiles = [
  '.env',
  '.env.local',
  '.env.development',
  '.env.development.local',
  '.env.production',
  '.env.production.local',
  '.npmrc',
]

const makeRouteKey = (url: string) => {
  const parsed = new URL(url)
  const routeKey = `${parsed.pathname}${parsed.search}${parsed.hash}`
  return routeKey || '/'
}

export class ReviewRuntime {
  private readonly appRoot: string

  private readonly worktreeRoot: string

  private readonly stateFilePath: string

  private readonly commentStore: CommentStore

  private readonly projectStates = new Map<string, ProjectState>()

  private isShuttingDown = false

  constructor(userDataDir: string) {
    this.appRoot = path.join(userDataDir, 'review-app')
    this.worktreeRoot = path.join(this.appRoot, 'worktrees')
    this.stateFilePath = path.join(this.appRoot, 'runtime-state.json')
    this.commentStore = new CommentStore(this.appRoot)
  }

  async initialize() {
    await ensureDir(this.appRoot)
    await ensureDir(this.worktreeRoot)
    await this.cleanupStaleWorktrees()
  }

  async shutdown() {
    if (this.isShuttingDown) {
      return
    }

    this.isShuttingDown = true

    const versionsToStop: Array<{ projectPath: string; slot: VersionSlot }> = []
    for (const [projectPath, state] of this.projectStates.entries()) {
      for (const slot of Object.keys(state.activeVersions) as VersionSlot[]) {
        versionsToStop.push({ projectPath, slot })
      }
    }

    for (const entry of versionsToStop) {
      await this.stopVersion(entry)
    }

    await this.cleanupStaleWorktrees()
  }

  async loadProject(projectPath: string): Promise<ProjectSummary> {
    const inspection = await inspectProject(projectPath)
    const existing = this.projectStates.get(inspection.projectPath)
    this.projectStates.set(inspection.projectPath, {
      inspection,
      activeVersions: existing?.activeVersions ?? ({} as Partial<Record<VersionSlot, ActiveVersion>>),
    })

    const summary: ProjectSummary = {
      projectPath: inspection.projectPath,
      branches: inspection.branches,
      supported: inspection.supported,
      framework: inspection.framework,
      reason: inspection.reason,
    }

    return summary
  }

  async startVersion(input: StartVersionInput): Promise<StartVersionResult> {
    const projectState = await this.ensureProjectState(input.projectPath)
    const normalizedProjectPath = projectState.inspection.projectPath
    const gitRoot = projectState.inspection.gitRoot ?? normalizedProjectPath

    if (!projectState.inspection.supported) {
      throw new Error(projectState.inspection.reason ?? 'This project is not supported.')
    }

    if (!(await hasBranch(normalizedProjectPath, input.branch))) {
      throw new Error(`Branch "${input.branch}" does not exist in this repository.`)
    }

    await this.stopVersion({ projectPath: normalizedProjectPath, slot: input.slot })

    const projectHash = hashProjectPath(normalizedProjectPath)
    const worktreePath = path.join(this.worktreeRoot, projectHash, input.slot)
    const runtimeRelativePath = path.relative(gitRoot, normalizedProjectPath)
    const worktreeRuntimePath =
      runtimeRelativePath && runtimeRelativePath !== ''
        ? path.join(worktreePath, runtimeRelativePath)
        : worktreePath

    await createWorktree(gitRoot, worktreePath, input.branch)
    await ensureDependenciesInstalled({
      workingDirectory: normalizedProjectPath,
      packageManager: projectState.inspection.packageManager,
    })
    await this.hydrateWorktree(normalizedProjectPath, worktreeRuntimePath)
    if (typeof input.envVarsContent === 'string' && input.envVarsContent.trim().length > 0) {
      await writeFile(path.join(worktreeRuntimePath, '.env.local'), `${input.envVarsContent.trim()}\n`, 'utf8')
    }

    const port = await findAvailablePort(preferredPortForSlot[input.slot])
    const url = `http://127.0.0.1:${port}`
    const child = await startDevServer({
      workingDirectory: worktreeRuntimePath,
      framework: projectState.inspection.framework,
      packageManager: projectState.inspection.packageManager,
      port,
    })

    const active: ActiveVersion = {
      branch: input.branch,
      port,
      routeKey: '/',
      worktreePath,
      child,
      framework: projectState.inspection.framework,
      packageManager: projectState.inspection.packageManager,
    }

    projectState.activeVersions[input.slot] = active

    try {
      await waitForServer(url, child)
    } catch (error) {
      await stopDevServer(child).catch(() => undefined)
      await removeWorktree(gitRoot, worktreePath).catch(() => undefined)
      delete projectState.activeVersions[input.slot]
      throw error
    }

    await this.persistState()

    return {
      slot: input.slot,
      branch: input.branch,
      port,
      url,
      routeKey: active.routeKey,
    }
  }

  async stopVersion(input: StopVersionInput) {
    const projectState = await this.ensureProjectState(input.projectPath)

    const active = projectState.activeVersions[input.slot]
    if (!active) {
      return
    }

    await stopDevServer(active.child).catch(() => undefined)
    await removeWorktree(projectState.inspection.gitRoot ?? projectState.inspection.projectPath, active.worktreePath).catch(() =>
      undefined,
    )
    delete projectState.activeVersions[input.slot]

    await this.persistState()
  }

  async listComments(projectPath: string): Promise<CommentRecord[]> {
    return this.commentStore.list(projectPath)
  }

  async addComment(input: AddCommentInput): Promise<CommentRecord> {
    return this.commentStore.add(input)
  }

  async deleteComment(projectPath: string, commentId: string) {
    await this.commentStore.delete(projectPath, commentId)
  }

  getGuestPreloadPath() {
    return new URL('../guest-preload.js', import.meta.url)
  }

  getCurrentRouteKey(projectPath: string, slot: VersionSlot) {
    const state = this.projectStates.get(path.resolve(projectPath))
    return state?.activeVersions[slot]?.routeKey ?? '/'
  }

  async updateRouteKey(projectPath: string, slot: VersionSlot, url: string) {
    const state = this.projectStates.get(path.resolve(projectPath))
    if (!state?.activeVersions[slot]) {
      return
    }

    state.activeVersions[slot]!.routeKey = makeRouteKey(url)
    await this.persistState()
  }

  private async ensureProjectState(projectPath: string) {
    const normalized = path.resolve(projectPath)
    const existing = this.projectStates.get(normalized)
    if (existing) {
      return existing
    }

    const inspection = await inspectProject(normalized)
    const state = {
      inspection,
      activeVersions: {} as Partial<Record<VersionSlot, ActiveVersion>>,
    }
    this.projectStates.set(inspection.projectPath, state)
    return state
  }

  private async hydrateWorktree(projectPath: string, worktreePath: string) {
    await this.copyLocalRuntimeFiles(projectPath, worktreePath)
    await ensureDependenciesInstalled({
      workingDirectory: worktreePath,
      packageManager: (await inspectProject(worktreePath)).packageManager,
    })
  }

  private async copyLocalRuntimeFiles(projectPath: string, worktreePath: string) {
    for (const relativePath of mirroredRuntimeFiles) {
      const sourcePath = path.join(projectPath, relativePath)
      const targetPath = path.join(worktreePath, relativePath)

      try {
        const sourceStats = await lstat(sourcePath)
        if (!sourceStats.isFile()) {
          continue
        }
      } catch {
        continue
      }

      try {
        await access(targetPath)
        continue
      } catch {
        // File does not exist in the worktree yet.
      }

      await copyFile(sourcePath, targetPath)
    }
  }

  private async persistState() {
    const activeWorktrees: RuntimeStateFile['activeWorktrees'] = []
    for (const [projectPath, state] of this.projectStates.entries()) {
      for (const active of Object.values(state.activeVersions)) {
        if (!active) {
          continue
        }

        activeWorktrees.push({
          projectPath,
          worktreePath: active.worktreePath,
        })
      }
    }

    await writeJsonFile(this.stateFilePath, { activeWorktrees } satisfies RuntimeStateFile)
  }

  private async cleanupStaleWorktrees() {
    const state = await readJsonFile<RuntimeStateFile>(this.stateFilePath, DEFAULT_STATE)

    for (const entry of state.activeWorktrees) {
      await removeWorktree(entry.projectPath, entry.worktreePath).catch(() => undefined)
      await removePath(entry.worktreePath).catch(() => undefined)
    }

    await removePath(this.stateFilePath)
  }
}
