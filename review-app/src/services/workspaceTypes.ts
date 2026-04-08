import type { PackageManager, ReviewFramework } from './review.js'

export type BackendMode = 'demo' | 'supabase'
export type MemberRole = 'owner' | 'admin' | 'member'
export type InvitationStatus = 'pending' | 'accepted'
export type ReviewSessionStatus = 'starting' | 'running' | 'stopped' | 'error'
export type CheckRunStatus = 'queued' | 'in_progress' | 'completed'
export type CheckRunConclusion =
  | 'success'
  | 'failure'
  | 'neutral'
  | 'cancelled'
  | 'timed_out'
  | 'action_required'
  | 'skipped'
  | null

export type WorkspaceUser = {
  id: string
  email: string
  fullName: string
  firstName?: string
  lastName?: string
  avatarUrl?: string
}

export type Workspace = {
  id: string
  name: string
  slug: string
  createdAt: string
  ownerUserId: string
  githubConnectedAt?: string
}

export type WorkspaceMember = {
  id: string
  workspaceId: string
  userId: string
  email: string
  fullName: string
  avatarUrl?: string
  role: MemberRole
  joinedAt: string
}

export type WorkspaceInvitation = {
  id: string
  workspaceId: string
  email: string
  role: MemberRole
  invitedByUserId: string
  invitedByLabel: string
  createdAt: string
  status: InvitationStatus
}

export type WorkspaceRepo = {
  id: string
  workspaceId: string
  owner: string
  name: string
  fullName: string
  defaultBranch: string
  cloneUrl: string
  primaryLanguage?: string
  installationId?: string
  syncedAt: string
  repoUpdatedAt: string
}

export type BranchSnapshot = {
  id: string
  repoId: string
  name: string
  lastCommitSha: string
  lastCommitMessage?: string
  updatedAt: string
}

export type PullRequestSnapshot = {
  id: string
  repoId: string
  number: number
  title: string
  author: string
  state: 'open' | 'closed' | 'merged'
  headBranch: string
  baseBranch: string
  url: string
  updatedAt: string
}

export type CheckRunSnapshot = {
  id: string
  repoId: string
  branchName: string
  name: string
  status: CheckRunStatus
  conclusion: CheckRunConclusion
  url?: string
  updatedAt: string
}

export type MachineRepoMapping = {
  repoId: string
  localPath: string
  gitRoot: string
  branches: string[]
  packageManager: PackageManager
  framework: ReviewFramework
  supported: boolean
  reason?: string
  originUrl?: string
  githubRepoFullName?: string
  repoEnvVars?: string
  lastValidatedAt: string
}

export type LocalRepoInspection = {
  projectPath: string
  gitRoot?: string
  branches: string[]
  packageManager: PackageManager
  framework: ReviewFramework
  supported: boolean
  reason?: string
  originUrl?: string
  githubRepoFullName?: string
}

export type ReviewSession = {
  id: string
  workspaceId: string
  repoId: string
  branch: string
  routeKey: string
  url: string
  port: number
  status: ReviewSessionStatus
  createdAt: string
  updatedAt: string
  createdByUserId: string
  createdByLabel: string
  machineLabel: string
}

export type ReviewComment = {
  id: string
  workspaceId: string
  repoId: string
  reviewSessionId: string
  branch: string
  routeKey: string
  xPercent: number
  yPercent: number
  body: string
  authorId: string
  authorLabel: string
  createdAt: string
}

export type WorkspaceBundle = {
  mode: BackendMode
  currentUser: WorkspaceUser | null
  workspaces: Workspace[]
  members: WorkspaceMember[]
  invitations: WorkspaceInvitation[]
  repos: WorkspaceRepo[]
  branches: BranchSnapshot[]
  pullRequests: PullRequestSnapshot[]
  checks: CheckRunSnapshot[]
  sessions: ReviewSession[]
  comments: ReviewComment[]
}
