import type {
  AddCommentInput,
  AppApi,
  CommentRecord,
  ProjectSummary,
  StartVersionInput,
  StartVersionResult,
  StopVersionInput,
  VersionSlot,
} from './review'

export type Slot = VersionSlot
export type SupportedFramework = ProjectSummary['framework']
export type VersionLaunchResult = StartVersionResult
export type CommentInput = AddCommentInput
export type VersionStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'error'

type ApiShape = {
  guestPreloadUrl: string
  selectProjectFolder: () => Promise<string | null>
  loadProject: (projectPath: string) => Promise<ProjectSummary>
  startVersion: (input: StartVersionInput) => Promise<VersionLaunchResult>
  stopVersion: (input: StopVersionInput) => Promise<void>
  listComments: (projectPath: string) => Promise<CommentRecord[]>
  addComment: (input: CommentInput) => Promise<CommentRecord>
  deleteComment: (projectPath: string, commentId: string) => Promise<void>
}

function maybeGetApi(): ApiShape | null {
  const fallback = (window as Window & { reviewApp?: ApiShape }).reviewApp
  return window.api ?? fallback ?? null
}

function getApi(): ApiShape {
  const api = maybeGetApi()

  if (!api) {
    throw new Error('Review API is not available.')
  }

  return api as AppApi
}

export function selectProjectFolder() {
  return getApi().selectProjectFolder()
}

export function loadProject(projectPath: string) {
  return getApi().loadProject(projectPath)
}

export function startVersion(input: StartVersionInput) {
  return getApi().startVersion(input)
}

export function stopVersion(input: StopVersionInput) {
  return getApi().stopVersion(input)
}

export function listComments(projectPath: string) {
  return getApi().listComments(projectPath)
}

export function addComment(input: CommentInput) {
  return getApi().addComment(input)
}

export function deleteComment(projectPath: string, commentId: string) {
  return getApi().deleteComment(projectPath, commentId)
}

export function getGuestPreloadUrl() {
  return maybeGetApi()?.guestPreloadUrl ?? ''
}

export function hasReviewApi() {
  return maybeGetApi() !== null
}
