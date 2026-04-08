import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const REVIEW_APP_ROOT = 'review-app'

export const normalizePath = (input: string) => path.resolve(input)

export const hashProjectPath = (projectPath: string) =>
  createHash('sha256').update(normalizePath(projectPath)).digest('hex')

export const ensureDir = async (dir: string) => {
  await mkdir(dir, { recursive: true })
}

const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

export const removePath = async (targetPath: string) => {
  let lastError: unknown = null

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(targetPath, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (code === 'ENOENT') {
        return
      }

      if (code !== 'ENOTEMPTY' && code !== 'EBUSY' && code !== 'EPERM') {
        throw error
      }

      lastError = error
      await wait(60 * (attempt + 1))
    }
  }

  if (lastError) {
    throw lastError
  }
}

export const readJsonFile = async <T>(filePath: string, fallback: T): Promise<T> => {
  try {
    const raw = await readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export const writeJsonFile = async (filePath: string, value: unknown) => {
  await ensureDir(path.dirname(filePath))
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}
