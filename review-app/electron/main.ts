import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ipcChannels } from './ipc.js'
import { ReviewRuntime } from './services/runtime.js'
import { inspectProject } from './services/project.js'
import { detectMissingEnvVars } from './services/envCheck.js'
import { RepoMappingStore } from './services/repoMappings.js'
import type {
  AddCommentInput,
  StartVersionInput,
  StopVersionInput,
} from '../src/services/review.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const isDev = !app.isPackaged
const appRoot = path.resolve(__dirname, '..', '..')
const appName = 'Luma'
const resolveAppIconPath = () => {
  const candidates = [
    path.join(appRoot, 'public', 'logo.png'),
    path.join(appRoot, 'dist', 'logo.png'),
    path.join(app.getAppPath(), 'dist', 'logo.png'),
    path.join(appRoot, 'public', 'logo.svg'),
    path.join(appRoot, 'dist', 'logo.svg'),
    path.join(app.getAppPath(), 'dist', 'logo.svg'),
  ]

  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]
}
const resolveDevServerUrl = () => {
  if (process.env.VITE_DEV_SERVER_URL) {
    return process.env.VITE_DEV_SERVER_URL
  }

  const stateFilePath = path.join(appRoot, '.tmp', 'vite-dev-server-url')
  if (existsSync(stateFilePath)) {
    try {
      const value = readFileSync(stateFilePath, 'utf8').trim()
      if (value) {
        return value
      }
    } catch {
      // Fall back to the default dev URL below.
    }
  }

  return 'http://127.0.0.1:5173'
}
const devServerUrl = resolveDevServerUrl()
const runtime = new ReviewRuntime(app.getPath('userData'))
const repoMappings = new RepoMappingStore(path.join(app.getPath('userData'), 'review-app'))
const authProtocol = 'review-app'
const pendingAuthCallbacks: string[] = []
let mainWindow: BrowserWindow | null = null
let isShuttingDown = false
const execFileAsync = promisify(execFile)

const safeRepoFolderName = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')

const ensureManagedRepoClone = async (input: { repoId: string; fullName: string; cloneUrl: string }) => {
  const managedRoot = path.join(app.getPath('userData'), 'review-app', 'managed-repos')
  await mkdir(managedRoot, { recursive: true })

  const repoFolder = `${safeRepoFolderName(input.fullName)}-${input.repoId.slice(0, 8)}`
  const repoPath = path.join(managedRoot, repoFolder)
  const hasGitDir = await stat(path.join(repoPath, '.git'))
    .then((entry) => entry.isDirectory())
    .catch(() => false)

  try {
    if (!hasGitDir) {
      await execFileAsync('git', ['clone', '--origin', 'origin', '--no-single-branch', input.cloneUrl, repoPath], {
        encoding: 'utf8',
      })
      await execFileAsync('git', ['-C', repoPath, 'remote', 'set-url', 'origin', `https://github.com/${input.fullName}.git`], {
        encoding: 'utf8',
      }).catch(() => undefined)
    } else {
      await execFileAsync(
        'git',
        ['-C', repoPath, 'fetch', '--prune', input.cloneUrl, '+refs/heads/*:refs/remotes/origin/*'],
        { encoding: 'utf8' },
      )
    }
  } catch {
    throw new Error(
      `Failed to prepare managed clone for ${input.fullName}. Ensure the workspace is connected to GitHub and you have access to this private repository.`,
    )
  }

  const { stdout } = await execFileAsync(
    'git',
    ['-C', repoPath, 'for-each-ref', 'refs/remotes/origin', '--format=%(refname:short)'],
    { encoding: 'utf8' },
  )

  const remoteBranches = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('origin/') && line !== 'origin/HEAD')
    .map((line) => line.slice('origin/'.length))

  for (const branch of remoteBranches) {
    await execFileAsync('git', ['-C', repoPath, 'branch', '--force', branch, `origin/${branch}`], {
      encoding: 'utf8',
    }).catch(() => undefined)
  }

  return repoPath
}

app.setName(appName)

const getAppIcon = () => {
  const appIconPath = resolveAppIconPath()
  const image = nativeImage.createFromPath(appIconPath)
  return image.isEmpty() ? undefined : image
}

const extractAuthCallbackUrl = (argv: string[]) =>
  argv.find((value) => value.startsWith(`${authProtocol}://`)) ?? null

const registerAuthProtocol = () => {
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(authProtocol, process.execPath, [path.resolve(process.argv[1])])
    return
  }

  app.setAsDefaultProtocolClient(authProtocol)
}

const deliverAuthCallback = (callbackUrl: string) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(ipcChannels.authCallbackReceived, callbackUrl)
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    mainWindow.focus()
    return
  }

  pendingAuthCallbacks.push(callbackUrl)
}

const singleInstanceLock = app.requestSingleInstanceLock()

if (!singleInstanceLock) {
  app.quit()
}

const createWindow = async () => {
  const window = new BrowserWindow({
    title: appName,
    icon: resolveAppIconPath(),
    width: 1560,
    height: 980,
    minWidth: 1180,
    minHeight: 760,
    fullscreen: true,
    backgroundColor: '#0f1117',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  })

  const revealWindow = () => {
    if (!window.isDestroyed() && !window.isVisible()) {
      window.show()
    }
  }

  const revealTimeout = setTimeout(revealWindow, isDev ? 1500 : 3000)

  window.once('ready-to-show', revealWindow)
  window.webContents.once('did-finish-load', revealWindow)

  window.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const label = level >= 2 ? 'error' : 'log'
    console[label](`[renderer:${level}] ${sourceId}:${line} ${message}`)
  })

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      console.error(
        `[renderer:did-fail-load] mainFrame=${String(isMainFrame)} code=${String(errorCode)} url=${validatedUrl} ${errorDescription}`,
      )
    },
  )

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[renderer:gone] reason=${details.reason} exitCode=${String(details.exitCode)}`)
  })

  window.webContents.on('unresponsive', () => {
    console.error('[renderer] window became unresponsive')
  })

  window.on('closed', () => {
    clearTimeout(revealTimeout)
    if (mainWindow === window) {
      mainWindow = null
    }
  })

  mainWindow = window

  if (isDev) {
    await window.loadURL(devServerUrl)
    return
  }

  await window.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'))
}

app.on('second-instance', (_event, argv) => {
  const callbackUrl = extractAuthCallbackUrl(argv)
  if (callbackUrl) {
    deliverAuthCallback(callbackUrl)
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    mainWindow.focus()
  }
})

app.on('open-url', (event, url) => {
  event.preventDefault()
  deliverAuthCallback(url)
})

app.whenReady().then(async () => {
  app.setAboutPanelOptions({
    applicationName: appName,
  })

  const appIcon = getAppIcon()
  if (process.platform === 'darwin' && appIcon) {
    app.dock?.setIcon(appIcon)
  }

  registerAuthProtocol()

  const startupCallback = extractAuthCallbackUrl(process.argv)
  if (startupCallback) {
    deliverAuthCallback(startupCallback)
  }

  try {
    await runtime.initialize()
  } catch (error) {
    console.error('Failed to initialize review runtime:', error)
    app.quit()
    return
  }

  ipcMain.handle(ipcChannels.selectProjectFolder, async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Select project folder',
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return result.filePaths[0]
  })

  ipcMain.handle(ipcChannels.loadProject, async (_event, projectPath: string) =>
    runtime.loadProject(projectPath),
  )

  ipcMain.handle(ipcChannels.inspectLocalRepo, async (_event, projectPath: string) =>
    inspectProject(projectPath),
  )

  ipcMain.handle(ipcChannels.listRepoMappings, async () => repoMappings.list())

  ipcMain.handle(
    ipcChannels.saveRepoMapping,
    async (_event, input: { repoId: string; localPath: string }) => repoMappings.save(input),
  )

  ipcMain.handle(ipcChannels.deleteRepoMapping, async (_event, repoId: string) =>
    repoMappings.delete(repoId),
  )

  ipcMain.handle(
    ipcChannels.ensureManagedRepoClone,
    async (
      _event,
      input: {
        repoId: string
        fullName: string
        cloneUrl: string
      },
    ) => {
      const localPath = await ensureManagedRepoClone(input)
      return repoMappings.save({ repoId: input.repoId, localPath })
    },
  )

  ipcMain.handle(
    ipcChannels.setRepoEnvVars,
    async (_event, input: { repoId: string; repoEnvVars: string }) =>
      repoMappings.setRepoEnvVars(input.repoId, input.repoEnvVars),
  )

  ipcMain.handle(
    ipcChannels.detectMissingEnvVars,
    async (_event, input: { projectPath: string; envVarsContent?: string }) =>
      detectMissingEnvVars(input),
  )

  ipcMain.handle(ipcChannels.openExternalUrl, async (_event, targetUrl: string) => {
    await shell.openExternal(targetUrl)
  })

  ipcMain.handle(ipcChannels.consumeAuthCallback, async () => pendingAuthCallbacks.shift() ?? null)

  ipcMain.handle(ipcChannels.startVersion, async (_event, input: StartVersionInput) =>
    runtime.startVersion(input),
  )

  ipcMain.handle(ipcChannels.stopVersion, async (_event, input: StopVersionInput) =>
    runtime.stopVersion(input),
  )

  ipcMain.handle(ipcChannels.listComments, async (_event, projectPath: string) =>
    runtime.listComments(projectPath),
  )

  ipcMain.handle(ipcChannels.addComment, async (_event, input: AddCommentInput) =>
    runtime.addComment(input),
  )

  ipcMain.handle(
    ipcChannels.deleteComment,
    async (_event, projectPath: string, commentId: string) =>
      runtime.deleteComment(projectPath, commentId),
  )

  void createWindow()
})

app.on('before-quit', (event) => {
  if (isShuttingDown) {
    return
  }

  event.preventDefault()
  isShuttingDown = true

  void runtime.shutdown().finally(() => {
    app.exit(0)
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow()
  }
})
