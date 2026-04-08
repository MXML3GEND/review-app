import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { removePath } from './storage.js'

const execFileAsync = promisify(execFile)

const runGit = async (cwd: string, args: string[]) => {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
  })
  return stdout.trim()
}

export const listBranches = async (repoRoot: string) => {
  const stdout = await runGit(repoRoot, [
    'for-each-ref',
    'refs/heads',
    '--format=%(refname:short)',
  ])

  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right))
}

export const hasBranch = async (repoRoot: string, branch: string) => {
  const branches = await listBranches(repoRoot)
  return branches.includes(branch)
}

export const createWorktree = async (
  repoRoot: string,
  worktreePath: string,
  branch: string,
) => {
  try {
    await execFileAsync('git', ['-C', repoRoot, 'worktree', 'prune', '--expire', 'now'], {
      encoding: 'utf8',
    })
  } catch {
    // Best effort cleanup before creating the next ephemeral worktree.
  }

  await removePath(worktreePath)
  await mkdir(path.dirname(worktreePath), { recursive: true })
  await execFileAsync(
    'git',
    ['-C', repoRoot, 'worktree', 'add', '--detach', '--force', worktreePath, branch],
    {
      encoding: 'utf8',
    },
  )
}

export const removeWorktree = async (repoRoot: string, worktreePath: string) => {
  try {
    await execFileAsync('git', ['-C', repoRoot, 'worktree', 'remove', '--force', worktreePath], {
      encoding: 'utf8',
    })
  } catch {
    // Best effort cleanup. The directory is app-local and ephemeral.
  }

  await removePath(worktreePath)

  try {
    await execFileAsync('git', ['-C', repoRoot, 'worktree', 'prune', '--expire', 'now'], {
      encoding: 'utf8',
    })
  } catch {
    // Ignore prune failures in the cleanup path.
  }
}
