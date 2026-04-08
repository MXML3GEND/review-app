import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { contextBridge, ipcRenderer } from 'electron'
import { ipcChannels } from './ipc.js'
import type {
  AppApi,
  AddCommentInput,
  StartVersionInput,
  StopVersionInput,
} from '../src/services/review.js'
import type { WorkspaceDesktopApi } from '../src/services/workspaceDesktop.js'

const api: AppApi = {
  guestPreloadUrl: pathToFileURL(path.join(__dirname, 'guest-preload.cjs')).toString(),
  selectProjectFolder: () => ipcRenderer.invoke(ipcChannels.selectProjectFolder),
  loadProject: (projectPath: string) => ipcRenderer.invoke(ipcChannels.loadProject, projectPath),
  startVersion: (input: StartVersionInput) => ipcRenderer.invoke(ipcChannels.startVersion, input),
  stopVersion: (input: StopVersionInput) => ipcRenderer.invoke(ipcChannels.stopVersion, input),
  listComments: (projectPath: string) => ipcRenderer.invoke(ipcChannels.listComments, projectPath),
  addComment: (input: AddCommentInput) => ipcRenderer.invoke(ipcChannels.addComment, input),
  deleteComment: (projectPath, commentId) =>
    ipcRenderer.invoke(ipcChannels.deleteComment, projectPath, commentId),
}

const workspaceDesktop: WorkspaceDesktopApi = {
  guestPreloadUrl: pathToFileURL(path.join(__dirname, 'guest-preload.cjs')).toString(),
  machineLabel: os.hostname(),
  selectLocalRepoFolder: () => ipcRenderer.invoke(ipcChannels.selectProjectFolder),
  inspectLocalRepo: (projectPath: string) => ipcRenderer.invoke(ipcChannels.inspectLocalRepo, projectPath),
  listRepoMappings: () => ipcRenderer.invoke(ipcChannels.listRepoMappings),
  saveRepoMapping: (input) => ipcRenderer.invoke(ipcChannels.saveRepoMapping, input),
  deleteRepoMapping: (repoId: string) => ipcRenderer.invoke(ipcChannels.deleteRepoMapping, repoId),
  ensureManagedRepoClone: (input) => ipcRenderer.invoke(ipcChannels.ensureManagedRepoClone, input),
  setRepoEnvVars: (input) => ipcRenderer.invoke(ipcChannels.setRepoEnvVars, input),
  detectMissingEnvVars: (input) => ipcRenderer.invoke(ipcChannels.detectMissingEnvVars, input),
  openExternalUrl: (url: string) => ipcRenderer.invoke(ipcChannels.openExternalUrl, url),
  startLocalReview: async ({ projectPath, branch, envVarsContent }) => {
    const result = await ipcRenderer.invoke(ipcChannels.startVersion, {
      projectPath,
      branch,
      envVarsContent,
      slot: 'A',
    } satisfies StartVersionInput)

    return {
      branch: result.branch,
      port: result.port,
      url: result.url,
      routeKey: result.routeKey,
    }
  },
  stopLocalReview: (projectPath: string) =>
    ipcRenderer.invoke(ipcChannels.stopVersion, {
      projectPath,
      slot: 'A',
    } satisfies StopVersionInput),
  consumePendingAuthCallback: () => ipcRenderer.invoke(ipcChannels.consumeAuthCallback),
  onAuthCallback: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, callbackUrl: string) => {
      listener(callbackUrl)
    }

    ipcRenderer.on(ipcChannels.authCallbackReceived, handler)
    return () => {
      ipcRenderer.removeListener(ipcChannels.authCallbackReceived, handler)
    }
  },
}

contextBridge.exposeInMainWorld('api', api)
contextBridge.exposeInMainWorld('reviewApp', api)
contextBridge.exposeInMainWorld('workspaceDesktop', workspaceDesktop)
