import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const compiledMain = path.join(root, 'dist-electron', 'electron', 'main.js')
const compiledPreload = path.join(root, 'dist-electron', 'electron', 'preload.cjs')
const compiledGuestPreload = path.join(root, 'dist-electron', 'electron', 'guest-preload.cjs')
const defaultViteUrl = 'http://127.0.0.1:5173'
const viteUrlPattern = /Local:\s+(http:\/\/127\.0\.0\.1:\d+\/?)/
const runtimeStateDir = path.join(root, '.tmp')
const viteUrlStatePath = path.join(runtimeStateDir, 'vite-dev-server-url')
const electronPidStatePath = path.join(runtimeStateDir, 'dev-electron.pid')

const children = new Set()
let electronProcess = null
let electronStarted = false
let resolvedViteUrl = null
let electronBuildReady = false

const spawnChild = (command, args, options = {}) => {
  const child = spawn(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      ...(options.env ?? {}),
    },
    ...options,
  })

  children.add(child)
  child.on('exit', () => {
    children.delete(child)
  })

  return child
}

const pipeOutput = (stream, writer, onText) => {
  if (!stream) {
    return
  }

  stream.on('data', (chunk) => {
    const text = chunk.toString()
    writer.write(text)
    onText?.(text)
  })
}

const shutdown = (code = 0) => {
  rmSync(viteUrlStatePath, { force: true })
  rmSync(electronPidStatePath, { force: true })

  if (electronProcess) {
    electronProcess.kill()
  }

  for (const child of children) {
    child.kill()
  }

  process.exit(code)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

const killStaleElectron = () => {
  if (!existsSync(electronPidStatePath)) {
    return
  }

  try {
    const rawPid = readFileSync(electronPidStatePath, 'utf8').trim()
    const pid = Number.parseInt(rawPid, 10)

    if (!Number.isFinite(pid) || pid <= 0) {
      rmSync(electronPidStatePath, { force: true })
      return
    }

    process.kill(pid, 0)
    process.kill(pid)
  } catch {
    // The previous Electron process is already gone or the pid file is stale.
  } finally {
    rmSync(electronPidStatePath, { force: true })
  }
}

const rendererProcess = spawn('npm', ['run', 'dev:renderer'], {
  cwd: root,
  env: process.env,
  shell: process.platform === 'win32',
  stdio: ['inherit', 'pipe', 'pipe'],
})

children.add(rendererProcess)
rendererProcess.on('exit', () => {
  children.delete(rendererProcess)
})

const detectViteUrl = (text) => {
  const match = text.match(viteUrlPattern)
  if (!match) {
    return
  }

  resolvedViteUrl = match[1].replace(/\/$/, '')
  mkdirSync(runtimeStateDir, { recursive: true })
  writeFileSync(viteUrlStatePath, resolvedViteUrl, 'utf8')
}

pipeOutput(rendererProcess.stdout, process.stdout, detectViteUrl)
pipeOutput(rendererProcess.stderr, process.stderr, detectViteUrl)

const runInitialElectronBuild = () =>
  new Promise((resolve, reject) => {
    const buildProcess = spawn('npx', ['tsc', '-p', 'tsconfig.electron.json'], {
      cwd: root,
      env: process.env,
      shell: process.platform === 'win32',
      stdio: 'inherit',
    })

    children.add(buildProcess)
    buildProcess.on('exit', (code) => {
      children.delete(buildProcess)

      if (code === 0) {
        resolve()
        return
      }

      reject(new Error(`Initial Electron build failed with exit code ${code ?? 'unknown'}.`))
    })
  })

const startElectron = () => {
  if (
    electronStarted ||
    !existsSync(compiledMain) ||
    !existsSync(compiledPreload) ||
    !existsSync(compiledGuestPreload)
  ) {
    return
  }

  const viteUrl = resolvedViteUrl ?? defaultViteUrl
  killStaleElectron()
  electronStarted = true
  electronProcess = spawnChild('npx', ['electron', '.'], {
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: viteUrl,
    },
  })

  if (electronProcess.pid) {
    mkdirSync(runtimeStateDir, { recursive: true })
    writeFileSync(electronPidStatePath, String(electronProcess.pid), 'utf8')
  }

  electronProcess.on('exit', (code) => {
    rmSync(electronPidStatePath, { force: true })
    shutdown(code ?? 0)
  })
}

const serverReady = async (viteUrl) => {
  try {
    const response = await fetch(viteUrl)
    return response.ok
  } catch {
    return false
  }
}

try {
  await runInitialElectronBuild()
  electronBuildReady = true
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Initial Electron build failed.')
  shutdown(1)
}

spawnChild('npx', ['tsc', '-w', '-p', 'tsconfig.electron.json', '--preserveWatchOutput'])

const poll = setInterval(async () => {
  if (!electronBuildReady) {
    return
  }

  if (
    !existsSync(compiledMain) ||
    !existsSync(compiledPreload) ||
    !existsSync(compiledGuestPreload)
  ) {
    return
  }

  const viteUrl = resolvedViteUrl ?? defaultViteUrl
  if (!(await serverReady(viteUrl))) {
    return
  }

  clearInterval(poll)
  startElectron()
}, 250)

process.stdin.resume()
