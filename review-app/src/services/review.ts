export type VersionSlot = 'A' | 'B'

export type ReviewFramework = 'vite' | 'next' | 'unknown'

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

export const previewUrlChangedChannel = 'review-app:preview-url-changed'

export type ProjectSummary = {
  projectPath: string
  branches: string[]
  supported: boolean
  framework: ReviewFramework
  reason?: string
}

export type StartVersionInput = {
  projectPath: string
  slot: VersionSlot
  branch: string
  envVarsContent?: string
}

export type StartVersionResult = {
  slot: VersionSlot
  branch: string
  port: number
  url: string
  routeKey: string
}

export type StopVersionInput = {
  projectPath: string
  slot: VersionSlot
}

export type AddCommentInput = {
  projectPath: string
  slot: VersionSlot
  branch: string
  routeKey: string
  xPercent: number
  yPercent: number
  body: string
}

export type CommentRecord = AddCommentInput & {
  id: string
  createdAt: string
}

export type PreviewUrlChange = {
  url: string
  routeKey: string
}

export type AppApi = {
  guestPreloadUrl: string
  selectProjectFolder: () => Promise<string | null>
  loadProject: (projectPath: string) => Promise<ProjectSummary>
  startVersion: (input: StartVersionInput) => Promise<StartVersionResult>
  stopVersion: (input: StopVersionInput) => Promise<void>
  listComments: (projectPath: string) => Promise<CommentRecord[]>
  addComment: (input: AddCommentInput) => Promise<CommentRecord>
  deleteComment: (projectPath: string, commentId: string) => Promise<void>
}
