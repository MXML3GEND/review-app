import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createConnection, createServer } from 'node:net'
import { access } from 'node:fs/promises'
import path from 'node:path'
import type { PackageManager, ReviewFramework } from '../../src/services/review.js'

export type ManagedProcess = {
  child: ChildProcessWithoutNullStreams
  port: number
  startedAt: number
  workingDirectory: string
  framework: ReviewFramework
  packageManager: PackageManager
  recentOutput: string[]
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const MAX_RECENT_OUTPUT_LINES = 40

export const isPortAvailable = async (port: number, host = '127.0.0.1') => {
  await new Promise<void>((resolve, reject) => {
    const server = createServer()

    server.unref()
    server.once('error', (error) => {
      server.close()
      reject(error)
    })

    server.listen(port, host, () => {
      server.close((closeError) => {
        if (closeError) {
          reject(closeError)
          return
        }

        resolve()
      })
    })
  })
}

const canConnectToPort = async (port: number, host = '127.0.0.1', timeoutMs = 1000) =>
  new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host, port })

    const finishWithError = (error: Error) => {
      socket.destroy()
      reject(error)
    }

    socket.setTimeout(timeoutMs)
    socket.once('connect', () => {
      socket.end()
      resolve()
    })
    socket.once('timeout', () => finishWithError(new Error('Timed out connecting to preview port.')))
    socket.once('error', finishWithError)
  })

export const findAvailablePort = async (preferredPort: number) => {
  for (let port = preferredPort; port < preferredPort + 200; port += 1) {
    try {
      await isPortAvailable(port)
      return port
    } catch {
      continue
    }
  }

  throw new Error(`Unable to find a free port near ${preferredPort}.`)
}

const commandForPackageManager = (packageManager: PackageManager) => {
  if (process.platform === 'win32') {
    switch (packageManager) {
      case 'pnpm':
        return 'pnpm.cmd'
      case 'yarn':
        return 'yarn.cmd'
      case 'bun':
        return 'bun.cmd'
      case 'npm':
      default:
        return 'npm.cmd'
    }
  }

  switch (packageManager) {
    case 'pnpm':
      return 'pnpm'
    case 'yarn':
      return 'yarn'
    case 'bun':
      return 'bun'
    case 'npm':
    default:
      return 'npm'
  }
}

const installArgsForPackageManager = (packageManager: PackageManager) => {
  switch (packageManager) {
    case 'pnpm':
      return ['install', '--frozen-lockfile']
    case 'yarn':
      return ['install', '--immutable']
    case 'bun':
      return ['install', '--frozen-lockfile']
    case 'npm':
    default:
      return ['install']
  }
}

export const ensureDependenciesInstalled = async (input: {
  workingDirectory: string
  packageManager: PackageManager
}) => {
  const nodeModulesPath = path.join(input.workingDirectory, 'node_modules')
  try {
    await access(nodeModulesPath)
    return
  } catch {
    // Install dependencies below.
  }

  const command = commandForPackageManager(input.packageManager)
  const args = installArgsForPackageManager(input.packageManager)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: input.workingDirectory,
      env: process.env,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    })

    const installOutput: string[] = []
    const push = (chunk: Buffer, label: 'stdout' | 'stderr') => {
      const text = chunk.toString()
      for (const line of text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
        installOutput.push(`[${label}] ${line}`)
      }
      if (installOutput.length > MAX_RECENT_OUTPUT_LINES) {
        installOutput.splice(0, installOutput.length - MAX_RECENT_OUTPUT_LINES)
      }
    }

    child.stdout.on('data', (chunk: Buffer) => push(chunk, 'stdout'))
    child.stderr.on('data', (chunk: Buffer) => push(chunk, 'stderr'))
    child.once('error', (error) => reject(error))
    child.once('exit', (code) => {
      if (code === 0) {
        resolve()
        return
      }
      const details =
        installOutput.length > 0 ? ` Recent output:\n${installOutput.join('\n')}` : ''
      reject(
        new Error(
          `Dependency install failed in ${input.workingDirectory} using ${command} ${args.join(' ')} (exit ${String(code)}).${details}`,
        ),
      )
    })
  })
}

type DirectLaunch = {
  command: string
  args: string[]
}

const localFrameworkEntrypoint = (workingDirectory: string, framework: ReviewFramework) => {
  if (framework === 'next') {
    return path.join(workingDirectory, 'node_modules', 'next', 'dist', 'bin', 'next')
  }

  if (framework === 'vite') {
    return path.join(workingDirectory, 'node_modules', 'vite', 'bin', 'vite.js')
  }

  return null
}

const canUseDirectFrameworkLaunch = async (
  workingDirectory: string,
  framework: ReviewFramework,
  port: number,
) => {
  const entrypoint = localFrameworkEntrypoint(workingDirectory, framework)
  if (!entrypoint) {
    return null
  }

  try {
    await access(entrypoint)
    return {
      command: process.execPath,
      args: [entrypoint, ...directArgsForFramework(framework, port)],
    } satisfies DirectLaunch
  } catch {
    return null
  }
}

const devArgsForFramework = (framework: ReviewFramework, port: number) => {
  if (framework === 'next') {
    return ['--port', String(port), '--hostname', '127.0.0.1']
  }

  return ['--port', String(port), '--strictPort', '--host', '127.0.0.1']
}

const directArgsForFramework = (framework: ReviewFramework, port: number) => {
  const devArgs = devArgsForFramework(framework, port)

  if (framework === 'next') {
    return ['dev', ...devArgs]
  }

  return devArgs
}

const pushRecentOutput = (process: ManagedProcess, label: 'stdout' | 'stderr', text: string) => {
  for (const line of text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    process.recentOutput.push(`[${label}] ${line}`)
  }

  if (process.recentOutput.length > MAX_RECENT_OUTPUT_LINES) {
    process.recentOutput.splice(0, process.recentOutput.length - MAX_RECENT_OUTPUT_LINES)
  }
}

const buildStartupError = (message: string, process: ManagedProcess) => {
  const exitCode = process.child.exitCode
  const exitText = exitCode === null ? '' : ` Exit code: ${String(exitCode)}.`
  const recentOutput =
    process.recentOutput.length === 0
      ? ' No recent output was captured.'
      : ` Recent output:\n${process.recentOutput.join('\n')}`

  return `${message}${exitText}${recentOutput}`
}

const waitForReady = async (url: string, process: ManagedProcess, timeoutMs = 60000) => {
  const deadline = Date.now() + timeoutMs
  const parsedUrl = new URL(url)
  const host = parsedUrl.hostname
  const port = Number(parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80'))

  while (Date.now() < deadline) {
    if (process.child.exitCode !== null || process.child.killed) {
      throw new Error(buildStartupError('The development server exited before it became ready.', process))
    }

    try {
      await canConnectToPort(port, host)
      // The first successful socket connection can still be a transient state if
      // the dev server exits immediately afterwards. Require a short stability
      // window before marking the preview as ready.
      await delay(1200)
      if (process.child.exitCode !== null || process.child.killed) {
        throw new Error(buildStartupError('The development server exited after initial startup.', process))
      }
      await canConnectToPort(port, host)
      return
    } catch {
      // Wait and retry.
    }

    await delay(500)
  }

  throw new Error(buildStartupError(`Timed out waiting for ${url} to become ready.`, process))
}

const logChunk = (label: 'stdout' | 'stderr', workingDirectory: string, port: number, text: string) => {
  const prefix = `[review-app:${label}] ${path.basename(workingDirectory)}:${port}`
  for (const line of text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    if (label === 'stderr') {
      console.error(`${prefix} ${line}`)
      continue
    }

    console.log(`${prefix} ${line}`)
  }
}

export const startDevServer = async (input: {
  workingDirectory: string
  framework: ReviewFramework
  packageManager: PackageManager
  port: number
}) => {
  const directLaunch = await canUseDirectFrameworkLaunch(
    input.workingDirectory,
    input.framework,
    input.port,
  )
  if (!directLaunch) {
    throw new Error(
      `Could not find a local ${input.framework} binary in ${input.workingDirectory}/node_modules after dependency install. Refusing to run package scripts for preview startup.`,
    )
  }
  const command = directLaunch.command
  const args = directLaunch.args
  const child = spawn(command, args, {
    cwd: input.workingDirectory,
    env: {
      ...process.env,
      PORT: String(input.port),
      HOST: '127.0.0.1',
    },
    stdio: 'pipe',
    shell: false,
  })

  const managed: ManagedProcess = {
    child,
    port: input.port,
    startedAt: Date.now(),
    workingDirectory: input.workingDirectory,
    framework: input.framework,
    packageManager: input.packageManager,
    recentOutput: [],
  }

  child.stdout.on('data', (chunk: Buffer) => {
    const text = chunk.toString()
    pushRecentOutput(managed, 'stdout', text)
    logChunk('stdout', input.workingDirectory, input.port, text)
  })

  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString()
    pushRecentOutput(managed, 'stderr', text)
    logChunk('stderr', input.workingDirectory, input.port, text)
  })

  child.once('error', (error) => {
    pushRecentOutput(managed, 'stderr', `Process error: ${error.message}`)
  })

  child.once('exit', (code, signal) => {
    pushRecentOutput(managed, 'stderr', `Process exited with code ${String(code)} signal ${String(signal)}`)
  })

  return managed
}

export const stopDevServer = async (process: ManagedProcess) =>
  new Promise<void>((resolve) => {
    let settled = false
    let timeout: NodeJS.Timeout | null = null

    const finish = () => {
      if (settled) {
        return
      }

      settled = true
      if (timeout) {
        clearTimeout(timeout)
      }
      resolve()
    }

    if (process.child.exitCode !== null || process.child.killed) {
      finish()
      return
    }

    process.child.once('exit', finish)
    process.child.once('close', finish)

    timeout = setTimeout(() => {
      if (process.child.exitCode === null && !process.child.killed) {
        process.child.kill('SIGKILL')
      }
    }, 5000)

    try {
      process.child.kill('SIGTERM')
    } catch {
      finish()
    }
  })

export const waitForServer = waitForReady
