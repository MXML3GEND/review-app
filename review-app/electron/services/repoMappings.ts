import path from 'node:path'
import type { MachineRepoMapping } from '../../src/services/workspaceTypes.js'
import { inspectProject } from './project.js'
import { ensureDir, readJsonFile, writeJsonFile } from './storage.js'

type RepoMappingsFile = {
  mappings: MachineRepoMapping[]
}

const DEFAULT_MAPPINGS: RepoMappingsFile = {
  mappings: [],
}

export class RepoMappingStore {
  private readonly filePath: string

  constructor(baseDir: string) {
    this.filePath = path.join(baseDir, 'local-repo-mappings.json')
  }

  async list() {
    const data = await readJsonFile<RepoMappingsFile>(this.filePath, DEFAULT_MAPPINGS)
    return data.mappings
  }

  async save(input: { repoId: string; localPath: string }) {
    const inspection = await inspectProject(input.localPath)

    if (!inspection.gitRoot) {
      throw new Error('Selected folder is not a Git repository.')
    }

    const existingMapping = (await this.list()).find((mapping) => mapping.repoId === input.repoId)
    const mapping: MachineRepoMapping = {
      repoId: input.repoId,
      localPath: input.localPath,
      gitRoot: inspection.gitRoot,
      branches: inspection.branches,
      packageManager: inspection.packageManager,
      framework: inspection.framework,
      supported: inspection.supported,
      reason: inspection.reason,
      originUrl: inspection.originUrl,
      githubRepoFullName: inspection.githubRepoFullName,
      repoEnvVars: existingMapping?.repoEnvVars,
      lastValidatedAt: new Date().toISOString(),
    }

    const current = await this.list()
    const nextMappings = [
      mapping,
      ...current.filter((existingMapping) => existingMapping.repoId !== input.repoId),
    ]

    await this.persist(nextMappings)
    return mapping
  }

  async setRepoEnvVars(repoId: string, repoEnvVars: string) {
    const current = await this.list()
    const mapping = current.find((entry) => entry.repoId === repoId)
    if (!mapping) {
      throw new Error('Repo mapping not found for env vars.')
    }

    const next: MachineRepoMapping = {
      ...mapping,
      repoEnvVars,
      lastValidatedAt: new Date().toISOString(),
    }

    const nextMappings = [next, ...current.filter((entry) => entry.repoId !== repoId)]
    await this.persist(nextMappings)
    return next
  }

  async delete(repoId: string) {
    const current = await this.list()
    const nextMappings = current.filter((mapping) => mapping.repoId !== repoId)
    await this.persist(nextMappings)
  }

  private async persist(mappings: MachineRepoMapping[]) {
    await ensureDir(path.dirname(this.filePath))
    await writeJsonFile(this.filePath, { mappings } satisfies RepoMappingsFile)
  }
}
