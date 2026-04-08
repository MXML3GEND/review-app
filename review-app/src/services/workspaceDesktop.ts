import type { MachineRepoMapping, LocalRepoInspection } from './workspaceTypes.js'

export type StartLocalReviewInput = {
  projectPath: string
  branch: string
  envVarsContent?: string
}

export type StartLocalReviewResult = {
  branch: string
  port: number
  url: string
  routeKey: string
}

export type SaveRepoMappingInput = {
  repoId: string
  localPath: string
}

export type EnsureManagedRepoCloneInput = {
  repoId: string
  fullName: string
  cloneUrl: string
}

export type SetRepoEnvVarsInput = {
  repoId: string
  repoEnvVars: string
}

export type DetectMissingEnvVarsInput = {
  projectPath: string
  envVarsContent?: string
}

export type WorkspaceDesktopApi = {
  guestPreloadUrl: string
  machineLabel: string
  selectLocalRepoFolder: () => Promise<string | null>
  inspectLocalRepo: (projectPath: string) => Promise<LocalRepoInspection>
  listRepoMappings: () => Promise<MachineRepoMapping[]>
  saveRepoMapping: (input: SaveRepoMappingInput) => Promise<MachineRepoMapping>
  deleteRepoMapping: (repoId: string) => Promise<void>
  ensureManagedRepoClone: (input: EnsureManagedRepoCloneInput) => Promise<MachineRepoMapping>
  setRepoEnvVars: (input: SetRepoEnvVarsInput) => Promise<MachineRepoMapping>
  detectMissingEnvVars: (input: DetectMissingEnvVarsInput) => Promise<string[]>
  openExternalUrl: (url: string) => Promise<void>
  startLocalReview: (input: StartLocalReviewInput) => Promise<StartLocalReviewResult>
  stopLocalReview: (projectPath: string) => Promise<void>
  consumePendingAuthCallback: () => Promise<string | null>
  onAuthCallback: (listener: (callbackUrl: string) => void) => () => void
}

declare global {
  interface Window {
    workspaceDesktop?: WorkspaceDesktopApi
  }
}

function getApi() {
  const api = window.workspaceDesktop
  if (!api) {
    throw new Error('Workspace desktop API is not available.')
  }

  return api
}

export function getDesktopMachineLabel() {
  return getApi().machineLabel
}

export function getGuestPreloadUrl() {
  return getApi().guestPreloadUrl
}

export function selectLocalRepoFolder() {
  return getApi().selectLocalRepoFolder()
}

export function inspectLocalRepo(projectPath: string) {
  return getApi().inspectLocalRepo(projectPath)
}

export function listRepoMappings() {
  return getApi().listRepoMappings()
}

export function saveRepoMapping(input: SaveRepoMappingInput) {
  return getApi().saveRepoMapping(input)
}

export function deleteRepoMapping(repoId: string) {
  return getApi().deleteRepoMapping(repoId)
}

export function ensureManagedRepoClone(input: EnsureManagedRepoCloneInput) {
  return getApi().ensureManagedRepoClone(input)
}

export function setRepoEnvVars(input: SetRepoEnvVarsInput) {
  return getApi().setRepoEnvVars(input)
}

export function detectMissingEnvVars(input: DetectMissingEnvVarsInput) {
  return getApi().detectMissingEnvVars(input)
}

export function openExternalUrl(url: string) {
  return getApi().openExternalUrl(url)
}

export function startLocalReview(input: StartLocalReviewInput) {
  return getApi().startLocalReview(input)
}

export function stopLocalReview(projectPath: string) {
  return getApi().stopLocalReview(projectPath)
}

export function consumePendingAuthCallback() {
  return getApi().consumePendingAuthCallback()
}

export function onAuthCallback(listener: (callbackUrl: string) => void) {
  return getApi().onAuthCallback(listener)
}
