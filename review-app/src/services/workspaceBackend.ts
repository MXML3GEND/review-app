import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import type {
  BackendMode,
  BranchSnapshot,
  CheckRunSnapshot,
  InvitationStatus,
  MemberRole,
  PullRequestSnapshot,
  ReviewComment,
  ReviewSession,
  Workspace,
  WorkspaceBundle,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRepo,
  WorkspaceUser,
} from './workspaceTypes'

const DEFAULT_SUPABASE_SCHEMA = 'review_workspace'
const DEFAULT_DESKTOP_AUTH_REDIRECT = 'review-app://auth/callback'
type AuthResultStatus =
  | 'signed_in'
  | 'verification_required'
  | 'reset_requested'
  | 'recovery_pending'

type AuthResult = {
  mode: BackendMode
  status: AuthResultStatus
  message: string
}

type SignUpWithPasswordInput = {
  firstName: string
  lastName: string
  email: string
  password: string
}

type UpdateProfileInput = {
  firstName: string
  lastName: string
  avatarUrl?: string | null
}

type StartReviewSessionInput = {
  workspaceId: string
  repoId: string
  branch: string
  routeKey: string
  url: string
  port: number
  machineLabel: string
}

type AddReviewCommentInput = {
  workspaceId: string
  repoId: string
  reviewSessionId: string
  branch: string
  routeKey: string
  xPercent: number
  yPercent: number
  body: string
}

export type WorkspaceBackend = {
  readonly mode: BackendMode
  readonly githubInstallUrl?: string
  loadBundle: () => Promise<WorkspaceBundle>
  signInWithPassword: (email: string, password: string) => Promise<AuthResult>
  signUpWithPassword: (input: SignUpWithPasswordInput) => Promise<AuthResult>
  updateProfile: (input: UpdateProfileInput) => Promise<WorkspaceUser>
  requestPasswordReset: (email: string) => Promise<AuthResult>
  updatePassword: (password: string) => Promise<AuthResult>
  handleAuthCallback: (callbackUrl: string) => Promise<AuthResult>
  signOut: () => Promise<void>
  createWorkspace: (name: string) => Promise<Workspace>
  acceptInvitation: (invitationId: string) => Promise<void>
  inviteMember: (workspaceId: string, email: string, role: MemberRole) => Promise<WorkspaceInvitation>
  connectGitHubInstallation: (workspaceId: string) => Promise<{
    installUrl?: string
    connected: boolean
    message?: string
  }>
  importWorkspaceRepos: (workspaceId: string) => Promise<WorkspaceRepo[]>
  getRepoCloneUrl: (workspaceId: string, repoId: string) => Promise<string>
  startReviewSession: (input: StartReviewSessionInput) => Promise<ReviewSession>
  updateReviewSessionRoute: (sessionId: string, routeKey: string, url: string) => Promise<void>
  stopReviewSession: (sessionId: string) => Promise<void>
  addComment: (input: AddReviewCommentInput) => Promise<ReviewComment>
  deleteComment: (commentId: string) => Promise<void>
}

const parseAuthCallback = (callbackUrl: string) => {
  const url = new URL(callbackUrl)
  const query = url.searchParams
  const hash = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : url.hash)

  return {
    code: query.get('code'),
    tokenHash: query.get('token_hash') ?? hash.get('token_hash'),
    type: query.get('type') ?? hash.get('type'),
    accessToken: query.get('access_token') ?? hash.get('access_token'),
    refreshToken: query.get('refresh_token') ?? hash.get('refresh_token'),
    error: query.get('error') ?? hash.get('error'),
    errorDescription: query.get('error_description') ?? hash.get('error_description'),
  }
}

type DemoState = {
  accounts: DemoAccount[]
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

type DemoAccount = {
  id: string
  email: string
  fullName: string
  firstName: string
  lastName: string
  avatarUrl?: string
  password: string
  emailVerifiedAt: string | null
}

const DEMO_STORAGE_KEY = 'review-app.workspace.demo-state'

const emptyBundle = (mode: BackendMode, currentUser: WorkspaceUser | null): WorkspaceBundle => ({
  mode,
  currentUser,
  workspaces: [],
  members: [],
  invitations: [],
  repos: [],
  branches: [],
  pullRequests: [],
  checks: [],
  sessions: [],
  comments: [],
})

const createAuthResult = (
  mode: BackendMode,
  status: AuthResultStatus,
  message: string,
): AuthResult => ({
  mode,
  status,
  message,
})

const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const createNameFromEmail = (email: string) =>
  email
    .split('@')[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(' ') || email

const splitFullName = (fullName: string) => {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean)

  if (parts.length === 0) {
    return { firstName: '', lastName: '' }
  }

  if (parts.length === 1) {
    return { firstName: parts[0], lastName: '' }
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  }
}

const readErrorMessage = (error: unknown) => {
  if (error instanceof Error) {
    return error.message
  }

  if (!error || typeof error !== 'object') {
    return 'Action failed.'
  }

  const candidate = error as {
    message?: unknown
    details?: unknown
    hint?: unknown
    error_description?: unknown
  }

  const parts = [
    typeof candidate.message === 'string' ? candidate.message : null,
    typeof candidate.details === 'string' ? candidate.details : null,
    typeof candidate.hint === 'string' ? candidate.hint : null,
    typeof candidate.error_description === 'string' ? candidate.error_description : null,
  ].filter(Boolean)

  return parts[0] ?? 'Action failed.'
}

const readFunctionInvokeErrorMessage = async (error: unknown) => {
  if (!error || typeof error !== 'object') {
    return readErrorMessage(error)
  }

  const candidate = error as {
    context?: {
      clone?: () => {
        json?: () => Promise<unknown>
        text?: () => Promise<string>
      }
      json?: () => Promise<unknown>
      text?: () => Promise<string>
    }
  }

  const response = candidate.context
  if (!response) {
    return readErrorMessage(error)
  }

  const readable = typeof response.clone === 'function' ? response.clone() : response

  try {
    if (typeof readable.json === 'function') {
      const payload = await readable.json()
      if (payload && typeof payload === 'object') {
        const body = payload as { error?: unknown; message?: unknown }
        if (typeof body.error === 'string') {
          return body.error
        }
        if (typeof body.message === 'string') {
          return body.message
        }
      }
    }
  } catch {
    // Fall back to text parsing below.
  }

  try {
    if (typeof readable.text === 'function') {
      const text = await readable.text()
      if (text.trim()) {
        return text
      }
    }
  } catch {
    // Fall through to the generic error message.
  }

  return readErrorMessage(error)
}

const ensureSignedIn = (user: WorkspaceUser | null) => {
  if (!user) {
    throw new Error('Sign in before continuing.')
  }

  return user
}

const readDemoState = (): DemoState => {
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY)
    if (!raw) {
      return {
        accounts: [],
        currentUser: null,
        workspaces: [],
        members: [],
        invitations: [],
        repos: [],
        branches: [],
        pullRequests: [],
        checks: [],
        sessions: [],
        comments: [],
      }
    }

    const parsed = JSON.parse(raw) as Partial<DemoState>
    const normalizedAccounts = (parsed.accounts ?? []).map((account) => {
      const candidate = account as Partial<DemoAccount>
      const fullName =
        typeof candidate.fullName === 'string' && candidate.fullName.trim().length > 0
          ? candidate.fullName
          : typeof candidate.email === 'string'
            ? createNameFromEmail(candidate.email)
            : 'User'
      const split = splitFullName(fullName)

      return {
        id: candidate.id ?? crypto.randomUUID(),
        email: candidate.email ?? '',
        fullName,
        firstName:
          typeof candidate.firstName === 'string' && candidate.firstName.trim().length > 0
            ? candidate.firstName
            : split.firstName,
        lastName:
          typeof candidate.lastName === 'string' && candidate.lastName.trim().length > 0
            ? candidate.lastName
            : split.lastName,
        avatarUrl: typeof candidate.avatarUrl === 'string' ? candidate.avatarUrl : undefined,
        password: candidate.password ?? 'password123',
        emailVerifiedAt: candidate.emailVerifiedAt ?? null,
      } satisfies DemoAccount
    })

    return {
      accounts: normalizedAccounts,
      currentUser: parsed.currentUser ?? null,
      workspaces: parsed.workspaces ?? [],
      members: parsed.members ?? [],
      invitations: parsed.invitations ?? [],
      repos: parsed.repos ?? [],
      branches: parsed.branches ?? [],
      pullRequests: parsed.pullRequests ?? [],
      checks: parsed.checks ?? [],
      sessions: parsed.sessions ?? [],
      comments: parsed.comments ?? [],
    }
  } catch {
    return {
      accounts: [],
      currentUser: null,
      workspaces: [],
      members: [],
      invitations: [],
      repos: [],
      branches: [],
      pullRequests: [],
      checks: [],
      sessions: [],
      comments: [],
    }
  }
}

const writeDemoState = (state: DemoState) => {
  window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state))
}

const isUserEmailVerified = (user: User | null) => Boolean(user?.email && user.email_confirmed_at)

const buildDemoGithubData = (workspaceId: string) => {
  const syncedAt = new Date().toISOString()
  const repos: WorkspaceRepo[] = [
    {
      id: crypto.randomUUID(),
      workspaceId,
      owner: 'ikonsfreelance',
      name: 'review-app',
      fullName: 'ikonsfreelance/review-app',
      defaultBranch: 'main',
      cloneUrl: 'git@github.com:ikonsfreelance/review-app.git',
      primaryLanguage: 'TypeScript',
      installationId: 'demo-installation',
      syncedAt,
      repoUpdatedAt: syncedAt,
    },
    {
      id: crypto.randomUUID(),
      workspaceId,
      owner: 'ikonsfreelance',
      name: 'marketing-site',
      fullName: 'ikonsfreelance/marketing-site',
      defaultBranch: 'main',
      cloneUrl: 'git@github.com:ikonsfreelance/marketing-site.git',
      primaryLanguage: 'TypeScript',
      installationId: 'demo-installation',
      syncedAt,
      repoUpdatedAt: syncedAt,
    },
  ]

  const branches: BranchSnapshot[] = repos.flatMap((repo) => [
    {
      id: crypto.randomUUID(),
      repoId: repo.id,
      name: 'main',
      lastCommitSha: 'b1f4b7f',
      lastCommitMessage: 'feat: improve workspace sync reliability',
      updatedAt: syncedAt,
    },
    {
      id: crypto.randomUUID(),
      repoId: repo.id,
      name: 'staging',
      lastCommitSha: 'd8c3f2a',
      lastCommitMessage: 'fix: align review session loading states',
      updatedAt: syncedAt,
    },
    {
      id: crypto.randomUUID(),
      repoId: repo.id,
      name: 'feature/non-it-onboarding',
      lastCommitSha: 'ac8120f',
      lastCommitMessage: 'feat: simplify onboarding for non-technical users',
      updatedAt: syncedAt,
    },
  ])

  const pullRequests: PullRequestSnapshot[] = repos.map((repo, index) => ({
    id: crypto.randomUUID(),
    repoId: repo.id,
    number: 10 + index,
    title: index === 0 ? 'Create workspace-first review flow' : 'Polish onboarding copy',
    author: index === 0 ? 'kobe' : 'iris',
    state: 'open',
    headBranch: index === 0 ? 'feature/non-it-onboarding' : 'feature/polish-onboarding',
    baseBranch: repo.defaultBranch,
    url: `https://github.com/${repo.fullName}/pull/${10 + index}`,
    updatedAt: syncedAt,
  }))

  const checks: CheckRunSnapshot[] = repos.flatMap((repo) => [
    {
      id: crypto.randomUUID(),
      repoId: repo.id,
      branchName: 'main',
      name: 'build',
      status: 'completed',
      conclusion: 'success',
      updatedAt: syncedAt,
      url: `https://github.com/${repo.fullName}/actions`,
    },
    {
      id: crypto.randomUUID(),
      repoId: repo.id,
      branchName: 'feature/non-it-onboarding',
      name: 'preview',
      status: 'in_progress',
      conclusion: null,
      updatedAt: syncedAt,
      url: `https://github.com/${repo.fullName}/actions`,
    },
  ])

  return { repos, branches, pullRequests, checks }
}

const createDemoBackend = (): WorkspaceBackend => ({
  mode: 'demo',
  githubInstallUrl: undefined,
  async loadBundle() {
    const state = readDemoState()
    if (state.currentUser) {
      acceptPendingDemoInvitationsForUser(state, state.currentUser)
      writeDemoState(state)
    }

    return {
      mode: 'demo',
      currentUser: state.currentUser,
      workspaces: state.workspaces,
      members: state.members,
      invitations: state.invitations,
      repos: state.repos,
      branches: state.branches,
      pullRequests: state.pullRequests,
      checks: state.checks,
      sessions: state.sessions,
      comments: state.comments,
    }
  },
  async signInWithPassword(email, password) {
    const state = readDemoState()
    const account = findDemoAccount(state, email)
    if (!account || account.password !== password) {
      throw new Error('Incorrect email or password.')
    }

    if (!account.emailVerifiedAt) {
      return createAuthResult(
        'demo',
        'verification_required',
        'Demo accounts are marked verified locally after creation. Try logging in again if you just created the account.',
      )
    }

    state.currentUser = {
      id: account.id,
      email: account.email,
      fullName: account.fullName,
      firstName: account.firstName,
      lastName: account.lastName,
      avatarUrl: account.avatarUrl,
    }
    const attachedInvites = acceptPendingDemoInvitationsForUser(state, state.currentUser)
    writeDemoState(state)

    if (attachedInvites > 0) {
      return createAuthResult('demo', 'signed_in', `Signed in locally and joined ${attachedInvites} invited workspace${attachedInvites === 1 ? '' : 's'}.`)
    }

    if (state.workspaces.length === 0) {
      return createAuthResult('demo', 'signed_in', 'Signed in locally. Create your first workspace to continue.')
    }

    return createAuthResult('demo', 'signed_in', 'Signed in locally. Supabase is not configured, so the app is using demo workspace data.')
  },
  async signUpWithPassword(input) {
    const state = readDemoState()
    const email = input.email.trim().toLowerCase()
    if (findDemoAccount(state, email)) {
      throw new Error('An account with that email already exists.')
    }

    state.accounts.unshift({
      id: crypto.randomUUID(),
      email,
      fullName: `${input.firstName.trim()} ${input.lastName.trim()}`.trim(),
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      password: input.password,
      emailVerifiedAt: new Date().toISOString(),
    })
    writeDemoState(state)

    return createAuthResult(
      'demo',
      'verification_required',
      'Demo mode created the account and marked it verified locally. Log in with your password to continue.',
    )
  },
  async requestPasswordReset(email) {
    const state = readDemoState()
    const account = findDemoAccount(state, email)

    if (!account) {
      return createAuthResult('demo', 'reset_requested', 'If the account exists, a password reset email would be sent in production.')
    }

    return createAuthResult(
      'demo',
      'reset_requested',
      `Demo mode cannot email reset links. Use the current password for ${account.email} or recreate the account.`,
    )
  },
  async updateProfile(input) {
    const state = readDemoState()
    const user = ensureSignedIn(state.currentUser)
    const firstName = input.firstName.trim()
    const lastName = input.lastName.trim()
    const fullName = `${firstName} ${lastName}`.trim()

    if (!fullName) {
      throw new Error('Enter at least a first or last name.')
    }

    state.accounts = state.accounts.map((account) =>
      account.id === user.id
        ? {
            ...account,
            firstName,
            lastName,
            fullName,
            avatarUrl: input.avatarUrl ?? undefined,
          }
        : account,
    )

    state.currentUser = {
      ...user,
      fullName,
      firstName,
      lastName,
      avatarUrl: input.avatarUrl ?? undefined,
    }

    state.members = state.members.map((member) =>
      member.userId === user.id
        ? { ...member, fullName, avatarUrl: input.avatarUrl ?? undefined }
        : member,
    )

    writeDemoState(state)
    return state.currentUser
  },
  async updatePassword() {
    throw new Error('Demo mode does not support password recovery sessions.')
  },
  async handleAuthCallback() {
    return createAuthResult('demo', 'signed_in', 'Demo mode does not use external auth callbacks.')
  },
  async signOut() {
    const state = readDemoState()
    state.currentUser = null
    writeDemoState(state)
  },
  async createWorkspace(name) {
    const state = readDemoState()
    const user = ensureSignedIn(state.currentUser)
    const workspace: Workspace = {
      id: crypto.randomUUID(),
      name,
      slug: slugify(name),
      createdAt: new Date().toISOString(),
      ownerUserId: user.id,
    }
    const member: WorkspaceMember = {
      id: crypto.randomUUID(),
      workspaceId: workspace.id,
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      role: 'owner',
      joinedAt: new Date().toISOString(),
    }

    state.workspaces = [workspace, ...state.workspaces]
    state.members = [member, ...state.members]
    writeDemoState(state)
    return workspace
  },
  async acceptInvitation(invitationId) {
    const state = readDemoState()
    const user = ensureSignedIn(state.currentUser)
    const invitation = state.invitations.find((entry) => entry.id === invitationId)
    if (!invitation) {
      throw new Error('Invitation was not found.')
    }

    if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new Error('This invitation belongs to a different email address.')
    }

    invitation.status = 'accepted'
    const alreadyMember = state.members.some(
      (member) => member.workspaceId === invitation.workspaceId && member.userId === user.id,
    )

    if (!alreadyMember) {
      state.members.unshift({
        id: crypto.randomUUID(),
        workspaceId: invitation.workspaceId,
        userId: user.id,
        email: user.email,
        fullName: user.fullName,
        avatarUrl: user.avatarUrl,
        role: invitation.role,
        joinedAt: new Date().toISOString(),
      })
    }

    writeDemoState(state)
  },
  async inviteMember(workspaceId, email, role) {
    const state = readDemoState()
    const user = ensureSignedIn(state.currentUser)
    const invitation: WorkspaceInvitation = {
      id: crypto.randomUUID(),
      workspaceId,
      email,
      role,
      invitedByUserId: user.id,
      invitedByLabel: user.fullName,
      createdAt: new Date().toISOString(),
      status: 'pending',
    }
    state.invitations = [invitation, ...state.invitations]
    writeDemoState(state)
    return invitation
  },
  async connectGitHubInstallation(workspaceId) {
    const state = readDemoState()
    state.workspaces = state.workspaces.map((workspace) =>
      workspace.id === workspaceId
        ? { ...workspace, githubConnectedAt: new Date().toISOString() }
        : workspace,
    )
    writeDemoState(state)
    return {
      installUrl: githubInstallUrl,
      connected: true,
      message: 'GitHub connected in demo mode.',
    }
  },
  async importWorkspaceRepos(workspaceId) {
    const state = readDemoState()
    const existingRepos = state.repos.filter((repo) => repo.workspaceId === workspaceId)
    if (existingRepos.length > 0) {
      return existingRepos
    }

    const seeded = buildDemoGithubData(workspaceId)
    state.repos = [...seeded.repos, ...state.repos]
    state.branches = [...seeded.branches, ...state.branches]
    state.pullRequests = [...seeded.pullRequests, ...state.pullRequests]
    state.checks = [...seeded.checks, ...state.checks]
    writeDemoState(state)
    return seeded.repos
  },
  async getRepoCloneUrl(workspaceId, repoId) {
    const state = readDemoState()
    const repo = state.repos.find((entry) => entry.workspaceId === workspaceId && entry.id === repoId)
    if (!repo) {
      throw new Error('Repository was not found in this workspace.')
    }

    return repo.cloneUrl
  },
  async startReviewSession(input) {
    const state = readDemoState()
    const user = ensureSignedIn(state.currentUser)
    const session: ReviewSession = {
      id: crypto.randomUUID(),
      workspaceId: input.workspaceId,
      repoId: input.repoId,
      branch: input.branch,
      routeKey: input.routeKey,
      url: input.url,
      port: input.port,
      status: 'running',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdByUserId: user.id,
      createdByLabel: user.fullName,
      machineLabel: input.machineLabel,
    }
    state.sessions = [
      session,
      ...state.sessions.filter(
        (existingSession) =>
          !(existingSession.repoId === input.repoId && existingSession.status === 'running'),
      ),
    ]
    writeDemoState(state)
    return session
  },
  async updateReviewSessionRoute(sessionId, routeKey, url) {
    const state = readDemoState()
    state.sessions = state.sessions.map((session) =>
      session.id === sessionId ? { ...session, routeKey, url, updatedAt: new Date().toISOString() } : session,
    )
    writeDemoState(state)
  },
  async stopReviewSession(sessionId) {
    const state = readDemoState()
    state.sessions = state.sessions.map((session) =>
      session.id === sessionId
        ? { ...session, status: 'stopped', updatedAt: new Date().toISOString() }
        : session,
    )
    writeDemoState(state)
  },
  async addComment(input) {
    const state = readDemoState()
    const user = ensureSignedIn(state.currentUser)
    const comment: ReviewComment = {
      id: crypto.randomUUID(),
      workspaceId: input.workspaceId,
      repoId: input.repoId,
      reviewSessionId: input.reviewSessionId,
      branch: input.branch,
      routeKey: input.routeKey,
      xPercent: input.xPercent,
      yPercent: input.yPercent,
      body: input.body,
      authorId: user.id,
      authorLabel: user.fullName,
      createdAt: new Date().toISOString(),
    }
    state.comments = [comment, ...state.comments]
    writeDemoState(state)
    return comment
  },
  async deleteComment(commentId) {
    const state = readDemoState()
    state.comments = state.comments.filter((comment) => comment.id !== commentId)
    writeDemoState(state)
  },
})

const ensureSupabaseUser = async (client: SupabaseClient) => {
  const { data, error } = await client.auth.getUser()
  if (error) {
    throw error
  }

  return data.user
}

const toWorkspaceUser = (user: User | null): WorkspaceUser | null => {
  if (!user?.email || !isUserEmailVerified(user)) {
    return null
  }

  const firstName =
    typeof user.user_metadata.first_name === 'string' ? user.user_metadata.first_name.trim() : ''
  const lastName =
    typeof user.user_metadata.last_name === 'string' ? user.user_metadata.last_name.trim() : ''
  const combinedName = `${firstName} ${lastName}`.trim()
  const fullName =
    typeof user.user_metadata.full_name === 'string' && user.user_metadata.full_name.trim().length > 0
      ? user.user_metadata.full_name
      : combinedName.length > 0
        ? combinedName
      : createNameFromEmail(user.email)

  return {
    id: user.id,
    email: user.email,
    fullName,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    avatarUrl:
      typeof user.user_metadata.avatar_url === 'string' && user.user_metadata.avatar_url.trim().length > 0
        ? user.user_metadata.avatar_url
        : undefined,
  }
}

const mapRows = <T>(rows: T[] | null) => rows ?? []

const appendInstallState = (installUrl: string, state: string) => {
  const url = new URL(installUrl)
  url.searchParams.set('state', state)
  return url.toString()
}

const buildSignedInMessage = async (client: SupabaseClient, schemaName: string, user: User, inviteCount: number) => {
  const { count, error } = await client
    .schema(schemaName)
    .from('workspace_members')
    .select('id', { head: true, count: 'exact' })
    .eq('user_id', user.id)

  if (error) {
    throw error
  }

  if (inviteCount > 0) {
    return `Signed in and joined ${inviteCount} invited workspace${inviteCount === 1 ? '' : 's'}.`
  }

  if ((count ?? 0) === 0) {
    return 'Signed in. Create your first workspace to continue.'
  }

  return 'Signed in.'
}

const createSupabaseBackend = (
  supabaseUrl: string,
  supabaseAnonKey: string,
  githubInstallUrl?: string,
): WorkspaceBackend => {
  const schemaName = import.meta.env.VITE_SUPABASE_SCHEMA || DEFAULT_SUPABASE_SCHEMA
  const authRedirectTo = import.meta.env.VITE_AUTH_REDIRECT_TO || DEFAULT_DESKTOP_AUTH_REDIRECT
  const client = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  })
  const workspaceClient = client.schema(schemaName)

  async function reconcilePendingInvitations(user: User) {
    if (!user.email) {
      return 0
    }

    const email = user.email.toLowerCase()
    const { data: pendingInvitations, error: invitationError } = await workspaceClient
      .from('workspace_invitations')
      .select('*')
      .eq('email', email)
      .eq('status', 'pending')

    if (invitationError) {
      throw invitationError
    }

    const invitations = mapRows(pendingInvitations)
    if (invitations.length === 0) {
      return 0
    }

    const invitedWorkspaceIds = invitations.map((invitation) => invitation.workspace_id as string)
    const { data: memberRows, error: memberLookupError } = await workspaceClient
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', user.id)
      .in('workspace_id', invitedWorkspaceIds)

    if (memberLookupError) {
      throw memberLookupError
    }

    const existingWorkspaceIds = new Set(
      mapRows(memberRows).map((row) => row.workspace_id as string),
    )

    const fullName = toWorkspaceUser(user)?.fullName ?? createNameFromEmail(user.email)
    const rowsToInsert = invitations
      .filter((invitation) => !existingWorkspaceIds.has(invitation.workspace_id as string))
      .map((invitation) => ({
        workspace_id: invitation.workspace_id as string,
        user_id: user.id,
        email,
        full_name: fullName,
        avatar_url: toWorkspaceUser(user)?.avatarUrl ?? null,
        role: invitation.role as MemberRole,
        joined_at: new Date().toISOString(),
      }))

    if (rowsToInsert.length > 0) {
      const { error: insertError } = await workspaceClient.from('workspace_members').insert(rowsToInsert)
      if (insertError) {
        throw insertError
      }
    }

    const { error: updateError } = await workspaceClient
      .from('workspace_invitations')
      .update({ status: 'accepted' })
      .in('id', invitations.map((invitation) => invitation.id as string))

    if (updateError) {
      throw updateError
    }

    return invitations.length
  }

  const loadBundle = async (): Promise<WorkspaceBundle> => {
    const rawUser = (await client.auth.getUser()).data.user
    if (rawUser && isUserEmailVerified(rawUser)) {
      await reconcilePendingInvitations(rawUser)
    }

    const user = toWorkspaceUser(rawUser)
    if (!user) {
      return emptyBundle('supabase', null)
    }

    const { data: memberRows, error: memberError } = await client
      .schema(schemaName)
      .from('workspace_members')
      .select('*')
      .eq('user_id', user.id)

    if (memberError) {
      throw memberError
    }

    const workspaceIds = mapRows(memberRows).map((member) => member.workspace_id as string)

    if (workspaceIds.length === 0) {
      const { data: invitationRows, error: invitationError } = await client
        .schema(schemaName)
        .from('workspace_invitations')
        .select('*')
        .eq('email', user.email.toLowerCase())

      if (invitationError) {
        throw invitationError
      }

      return {
        ...emptyBundle('supabase', user),
        invitations: mapRows(invitationRows).map((row) => ({
          id: row.id as string,
          workspaceId: row.workspace_id as string,
          email: row.email as string,
          role: row.role as MemberRole,
          invitedByUserId: row.invited_by_user_id as string,
          invitedByLabel: row.invited_by_label as string,
          createdAt: row.created_at as string,
          status: row.status as InvitationStatus,
        })),
      }
    }

    const [
      workspacesResult,
      installationsResult,
      membersResult,
      invitationsResult,
      reposResult,
      branchesResult,
      pullRequestsResult,
      checksResult,
      sessionsResult,
      commentsResult,
    ] = await Promise.all([
      workspaceClient.from('workspaces').select('*').in('id', workspaceIds),
      workspaceClient.from('github_installations').select('workspace_id, updated_at').in('workspace_id', workspaceIds),
      workspaceClient.from('workspace_members').select('*').in('workspace_id', workspaceIds),
      workspaceClient.from('workspace_invitations').select('*').in('workspace_id', workspaceIds),
      workspaceClient.from('workspace_repos').select('*').in('workspace_id', workspaceIds),
      workspaceClient.from('repo_branches').select('*').in('workspace_id', workspaceIds),
      workspaceClient.from('pull_request_snapshots').select('*').in('workspace_id', workspaceIds),
      workspaceClient.from('check_run_snapshots').select('*').in('workspace_id', workspaceIds),
      workspaceClient.from('review_sessions').select('*').in('workspace_id', workspaceIds),
      workspaceClient.from('review_comments').select('*').in('workspace_id', workspaceIds),
    ])

    for (const result of [
      workspacesResult,
      installationsResult,
      membersResult,
      invitationsResult,
      reposResult,
      branchesResult,
      pullRequestsResult,
      checksResult,
      sessionsResult,
      commentsResult,
    ]) {
      if (result.error) {
        throw result.error
      }
    }

    const installationTimestampByWorkspaceId = new Map<string, string>()
    for (const row of mapRows(installationsResult.data)) {
      const workspaceId = row.workspace_id as string
      const updatedAt = row.updated_at as string
      const current = installationTimestampByWorkspaceId.get(workspaceId)
      if (!current || updatedAt > current) {
        installationTimestampByWorkspaceId.set(workspaceId, updatedAt)
      }
    }

    return {
      mode: 'supabase',
      currentUser: user,
      workspaces: mapRows(workspacesResult.data).map((row) => ({
        id: row.id as string,
        name: row.name as string,
        slug: row.slug as string,
        createdAt: row.created_at as string,
        ownerUserId: row.owner_user_id as string,
        githubConnectedAt: installationTimestampByWorkspaceId.get(row.id as string),
      })),
      members: mapRows(membersResult.data).map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        userId: row.user_id as string,
        email: row.email as string,
        fullName: row.full_name as string,
        avatarUrl: (row.avatar_url as string | null) ?? undefined,
        role: row.role as MemberRole,
        joinedAt: row.joined_at as string,
      })),
      invitations: mapRows(invitationsResult.data).map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        email: row.email as string,
        role: row.role as MemberRole,
        invitedByUserId: row.invited_by_user_id as string,
        invitedByLabel: row.invited_by_label as string,
        createdAt: row.created_at as string,
        status: row.status as InvitationStatus,
      })),
      repos: mapRows(reposResult.data).map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        owner: row.owner as string,
        name: row.name as string,
        fullName: row.full_name as string,
        defaultBranch: row.default_branch as string,
        cloneUrl: row.clone_url as string,
        primaryLanguage: (row.primary_language as string | null) ?? undefined,
        installationId: (row.installation_id as string | null) ?? undefined,
        syncedAt: row.synced_at as string,
        repoUpdatedAt: (row.repo_updated_at as string | null) ?? (row.synced_at as string),
      })),
      branches: mapRows(branchesResult.data).map((row) => ({
        id: row.id as string,
        repoId: row.repo_id as string,
        name: row.name as string,
        lastCommitSha: row.last_commit_sha as string,
        lastCommitMessage: (row.last_commit_message as string | null) ?? undefined,
        updatedAt: row.updated_at as string,
      })),
      pullRequests: mapRows(pullRequestsResult.data).map((row) => ({
        id: row.id as string,
        repoId: row.repo_id as string,
        number: row.number as number,
        title: row.title as string,
        author: row.author as string,
        state: row.state as 'open' | 'closed' | 'merged',
        headBranch: row.head_branch as string,
        baseBranch: row.base_branch as string,
        url: row.url as string,
        updatedAt: row.updated_at as string,
      })),
      checks: mapRows(checksResult.data).map((row) => ({
        id: row.id as string,
        repoId: row.repo_id as string,
        branchName: row.branch_name as string,
        name: row.name as string,
        status: row.status as CheckRunSnapshot['status'],
        conclusion: row.conclusion as CheckRunSnapshot['conclusion'],
        url: (row.url as string | null) ?? undefined,
        updatedAt: row.updated_at as string,
      })),
      sessions: mapRows(sessionsResult.data).map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        repoId: row.repo_id as string,
        branch: row.branch as string,
        routeKey: row.route_key as string,
        url: row.url as string,
        port: row.port as number,
        status: row.status as ReviewSession['status'],
        createdAt: row.created_at as string,
        updatedAt: row.updated_at as string,
        createdByUserId: row.created_by_user_id as string,
        createdByLabel: row.created_by_label as string,
        machineLabel: row.machine_label as string,
      })),
      comments: mapRows(commentsResult.data).map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        repoId: row.repo_id as string,
        reviewSessionId: row.review_session_id as string,
        branch: row.branch as string,
        routeKey: row.route_key as string,
        xPercent: row.x_percent as number,
        yPercent: row.y_percent as number,
        body: row.body as string,
        authorId: row.author_id as string,
        authorLabel: row.author_label as string,
        createdAt: row.created_at as string,
      })),
    }
  }

  return {
    mode: 'supabase',
    githubInstallUrl,
    loadBundle,
    async signInWithPassword(email, password) {
      const { data, error } = await client.auth.signInWithPassword({
        email,
        password,
      })

      if (error) {
        throw error
      }

      if (!isUserEmailVerified(data.user)) {
        await client.auth.signOut().catch(() => undefined)
        return createAuthResult(
          'supabase',
          'verification_required',
          'Check your email to verify your account before signing in.',
        )
      }

      const inviteCount = data.user ? await reconcilePendingInvitations(data.user) : 0
      const message =
        data.user
          ? await buildSignedInMessage(client, schemaName, data.user, inviteCount)
          : 'Signed in.'

      return createAuthResult('supabase', 'signed_in', message)
    },
    async signUpWithPassword(input) {
      const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`.trim()
      const { data, error } = await client.auth.signUp({
        email: input.email.trim().toLowerCase(),
        password: input.password,
        options: {
          emailRedirectTo: authRedirectTo,
          data: {
            full_name: fullName,
            first_name: input.firstName.trim(),
            last_name: input.lastName.trim(),
          },
        },
      })

      if (error) {
        throw error
      }

      if (isUserEmailVerified(data.user)) {
        const inviteCount = data.user ? await reconcilePendingInvitations(data.user) : 0
        const message =
          data.user
            ? await buildSignedInMessage(client, schemaName, data.user, inviteCount)
            : 'Account created.'

        return createAuthResult('supabase', 'signed_in', message)
      }

      await client.auth.signOut().catch(() => undefined)
      return createAuthResult(
        'supabase',
        'verification_required',
        `Check your email to verify your account. After verification the desktop app will finish sign-in via ${authRedirectTo}.`,
      )
    },
    async updateProfile(input) {
      const user = await ensureSupabaseUser(client)
      if (!user.email) {
        throw new Error('Authenticated user does not have an email address.')
      }

      const firstName = input.firstName.trim()
      const lastName = input.lastName.trim()
      const fullName = `${firstName} ${lastName}`.trim()

      if (!fullName) {
        throw new Error('Enter at least a first or last name.')
      }

      const { data, error } = await client.auth.updateUser({
        data: {
          ...user.user_metadata,
          first_name: firstName,
          last_name: lastName,
          full_name: fullName,
          avatar_url: input.avatarUrl ?? null,
        },
      })

      if (error) {
        throw error
      }

      const { error: memberError } = await client
        .schema(schemaName)
        .from('workspace_members')
        .update({ full_name: fullName, avatar_url: input.avatarUrl ?? null })
        .eq('user_id', user.id)

      if (memberError) {
        throw memberError
      }

      return (
        toWorkspaceUser(data.user) ?? {
          id: user.id,
          email: user.email,
          fullName,
          firstName,
          lastName,
          avatarUrl: input.avatarUrl ?? undefined,
        }
      )
    },
    async requestPasswordReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: authRedirectTo,
      })

      if (error) {
        throw error
      }

      return createAuthResult(
        'supabase',
        'reset_requested',
        `Password reset email sent. Open the link from your inbox and the desktop app will continue recovery via ${authRedirectTo}.`,
      )
    },
    async updatePassword(password) {
      const { data, error } = await client.auth.updateUser({
        password,
      })

      if (error) {
        throw error
      }

      if (!isUserEmailVerified(data.user)) {
        return createAuthResult(
          'supabase',
          'verification_required',
          'Password updated, but email verification is still required before entering a workspace.',
        )
      }

      const inviteCount = data.user ? await reconcilePendingInvitations(data.user) : 0
      const message =
        data.user
          ? await buildSignedInMessage(client, schemaName, data.user, inviteCount)
          : 'Password updated.'

      return createAuthResult('supabase', 'signed_in', message)
    },
    async handleAuthCallback(callbackUrl) {
      const payload = parseAuthCallback(callbackUrl)

      if (payload.error || payload.errorDescription) {
        throw new Error(payload.errorDescription ?? payload.error ?? 'Auth callback returned an error.')
      }

      if (payload.code) {
        const { error } = await client.auth.exchangeCodeForSession(payload.code)
        if (error) {
          throw error
        }

        if (payload.type === 'recovery') {
          return createAuthResult(
            'supabase',
            'recovery_pending',
            'Recovery confirmed. Enter your new password to finish resetting the account.',
          )
        }

        const user = await ensureSupabaseUser(client)
        if (!isUserEmailVerified(user)) {
          await client.auth.signOut().catch(() => undefined)
          return createAuthResult(
            'supabase',
            'verification_required',
            'Check your email to verify your account before entering a workspace.',
          )
        }

        const inviteCount = await reconcilePendingInvitations(user)
        return createAuthResult('supabase', 'signed_in', await buildSignedInMessage(client, schemaName, user, inviteCount))
      }

      if (payload.tokenHash && payload.type) {
        const { error } = await client.auth.verifyOtp({
          token_hash: payload.tokenHash,
          type: payload.type as 'signup' | 'invite' | 'magiclink' | 'recovery' | 'email_change' | 'email',
        })

        if (error) {
          throw error
        }

        if (payload.type === 'recovery') {
          return createAuthResult(
            'supabase',
            'recovery_pending',
            'Recovery confirmed. Enter your new password to finish resetting the account.',
          )
        }

        const user = await ensureSupabaseUser(client)
        if (!isUserEmailVerified(user)) {
          await client.auth.signOut().catch(() => undefined)
          return createAuthResult(
            'supabase',
            'verification_required',
            'Check your email to verify your account before entering a workspace.',
          )
        }

        const inviteCount = await reconcilePendingInvitations(user)
        return createAuthResult('supabase', 'signed_in', await buildSignedInMessage(client, schemaName, user, inviteCount))
      }

      if (payload.accessToken && payload.refreshToken) {
        const { error } = await client.auth.setSession({
          access_token: payload.accessToken,
          refresh_token: payload.refreshToken,
        })

        if (error) {
          throw error
        }

        if (payload.type === 'recovery') {
          return createAuthResult(
            'supabase',
            'recovery_pending',
            'Recovery confirmed. Enter your new password to finish resetting the account.',
          )
        }

        const user = await ensureSupabaseUser(client)
        if (!isUserEmailVerified(user)) {
          await client.auth.signOut().catch(() => undefined)
          return createAuthResult(
            'supabase',
            'verification_required',
            'Check your email to verify your account before entering a workspace.',
          )
        }

        const inviteCount = await reconcilePendingInvitations(user)
        return createAuthResult('supabase', 'signed_in', await buildSignedInMessage(client, schemaName, user, inviteCount))
      }

      throw new Error('Auth callback did not contain a session or verification code.')
    },
    async signOut() {
      const { error } = await client.auth.signOut()
      if (error) {
        throw error
      }
    },
    async createWorkspace(name) {
      const user = await ensureSupabaseUser(client)
      if (!user.email) {
        throw new Error('Authenticated user does not have an email address.')
      }

      const now = new Date().toISOString()
      const { data: workspaceRow, error: workspaceError } = await client
        .schema(schemaName)
        .from('workspaces')
        .insert({
          name,
          slug: slugify(name),
          owner_user_id: user.id,
          created_at: now,
        })
        .select('*')
        .single()

      if (workspaceError) {
        throw workspaceError
      }

      const { error: memberError } = await client.schema(schemaName).from('workspace_members').insert({
        workspace_id: workspaceRow.id,
        user_id: user.id,
        email: user.email.toLowerCase(),
        full_name: toWorkspaceUser(user)?.fullName ?? createNameFromEmail(user.email),
        avatar_url: toWorkspaceUser(user)?.avatarUrl ?? null,
        role: 'owner',
        joined_at: now,
      })

      if (memberError) {
        await client.schema(schemaName).from('workspaces').delete().eq('id', workspaceRow.id).catch(() => undefined)
        throw new Error(readErrorMessage(memberError))
      }

      return {
        id: workspaceRow.id as string,
        name: workspaceRow.name as string,
        slug: workspaceRow.slug as string,
        createdAt: workspaceRow.created_at as string,
        ownerUserId: workspaceRow.owner_user_id as string,
        githubConnectedAt: (workspaceRow.github_connected_at as string | null) ?? undefined,
      }
    },
    async acceptInvitation(invitationId) {
      const user = await ensureSupabaseUser(client)
      if (!user.email) {
        throw new Error('Authenticated user does not have an email address.')
      }

      const { data: invitation, error: invitationError } = await client
        .schema(schemaName)
        .from('workspace_invitations')
        .select('*')
        .eq('id', invitationId)
        .single()

      if (invitationError) {
        throw invitationError
      }

      if ((invitation.email as string).toLowerCase() !== user.email.toLowerCase()) {
        throw new Error('This invitation belongs to another email address.')
      }

      const { error: memberError } = await client.schema(schemaName).from('workspace_members').upsert({
        workspace_id: invitation.workspace_id,
        user_id: user.id,
        email: user.email.toLowerCase(),
        full_name: toWorkspaceUser(user)?.fullName ?? createNameFromEmail(user.email),
        avatar_url: toWorkspaceUser(user)?.avatarUrl ?? null,
        role: invitation.role,
        joined_at: new Date().toISOString(),
      })

      if (memberError) {
        throw memberError
      }

      const { error: updateError } = await client
        .schema(schemaName)
        .from('workspace_invitations')
        .update({ status: 'accepted' })
        .eq('id', invitationId)

      if (updateError) {
        throw updateError
      }
    },
    async inviteMember(workspaceId, email, role) {
      const user = await ensureSupabaseUser(client)
      const invitedBy = toWorkspaceUser(user)
      const { data, error } = await client
        .schema(schemaName)
        .from('workspace_invitations')
        .insert({
          workspace_id: workspaceId,
          email: email.toLowerCase(),
          role,
          invited_by_user_id: user.id,
          invited_by_label: invitedBy?.fullName ?? createNameFromEmail(user.email ?? ''),
          status: 'pending',
        })
        .select('*')
        .single()

      if (error) {
        throw error
      }

      return {
        id: data.id as string,
        workspaceId: data.workspace_id as string,
        email: data.email as string,
        role: data.role as MemberRole,
        invitedByUserId: data.invited_by_user_id as string,
        invitedByLabel: data.invited_by_label as string,
        createdAt: data.created_at as string,
        status: data.status as InvitationStatus,
      }
    },
    async connectGitHubInstallation(workspaceId) {
      if (!githubInstallUrl) {
        throw new Error('VITE_GITHUB_APP_INSTALL_URL is not configured.')
      }

      const { data, error } = await client.functions.invoke('github-connect', {
        body: { workspaceId },
      })

      if (error) {
        throw new Error(await readFunctionInvokeErrorMessage(error))
      }

      const requestId =
        data && typeof data === 'object' && typeof (data as { requestId?: unknown }).requestId === 'string'
          ? (data as { requestId: string }).requestId
          : null
      const connected =
        data && typeof data === 'object' && typeof (data as { connected?: unknown }).connected === 'boolean'
          ? (data as { connected: boolean }).connected
          : false
      const message =
        data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string'
          ? (data as { message: string }).message
          : undefined

      if (connected) {
        return {
          connected: true,
          message,
        }
      }

      if (!requestId) {
        throw new Error('GitHub install request could not be created.')
      }

      return {
        installUrl: appendInstallState(githubInstallUrl, requestId),
        connected: false,
        message,
      }
    },
    async importWorkspaceRepos(workspaceId) {
      const { data: syncData, error: syncError } = await client.functions.invoke('github-sync', {
        body: { workspaceId },
      })

      if (syncError) {
        throw new Error(await readFunctionInvokeErrorMessage(syncError))
      }

      const { data, error } = await client
        .schema(schemaName)
        .from('workspace_repos')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('full_name', { ascending: true })

      if (error) {
        throw error
      }

      const repos = mapRows(data).map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        owner: row.owner as string,
        name: row.name as string,
        fullName: row.full_name as string,
        defaultBranch: row.default_branch as string,
        cloneUrl: row.clone_url as string,
        primaryLanguage: (row.primary_language as string | null) ?? undefined,
        installationId: (row.installation_id as string | null) ?? undefined,
        syncedAt: row.synced_at as string,
        repoUpdatedAt: (row.repo_updated_at as string | null) ?? (row.synced_at as string),
      }))

      if (repos.length === 0) {
        const syncMessage =
          syncData && typeof syncData === 'object' && typeof (syncData as { message?: unknown }).message === 'string'
            ? (syncData as { message: string }).message
            : 'No synced repos are available yet.'

        throw new Error(syncMessage)
      }

      return repos
    },
    async getRepoCloneUrl(workspaceId, repoId) {
      const { data, error } = await client.functions.invoke('github-clone-url', {
        body: { workspaceId, repoId },
      })

      if (error) {
        throw new Error(await readFunctionInvokeErrorMessage(error))
      }

      if (!data || typeof data !== 'object' || typeof (data as { cloneUrl?: unknown }).cloneUrl !== 'string') {
        throw new Error('GitHub clone URL response was invalid.')
      }

      return (data as { cloneUrl: string }).cloneUrl
    },
    async startReviewSession(input) {
      const user = await ensureSupabaseUser(client)
      const now = new Date().toISOString()

      const { error: closeExistingError } = await client
        .schema(schemaName)
        .from('review_sessions')
        .update({ status: 'stopped', updated_at: now })
        .eq('workspace_id', input.workspaceId)
        .eq('repo_id', input.repoId)
        .eq('status', 'running')

      if (closeExistingError) {
        throw closeExistingError
      }

      const { data, error } = await client
        .schema(schemaName)
        .from('review_sessions')
        .insert({
          workspace_id: input.workspaceId,
          repo_id: input.repoId,
          branch: input.branch,
          route_key: input.routeKey,
          url: input.url,
          port: input.port,
          status: 'running',
          created_by_user_id: user.id,
          created_by_label: toWorkspaceUser(user)?.fullName ?? createNameFromEmail(user.email ?? ''),
          machine_label: input.machineLabel,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single()

      if (error) {
        throw error
      }

      return {
        id: data.id as string,
        workspaceId: data.workspace_id as string,
        repoId: data.repo_id as string,
        branch: data.branch as string,
        routeKey: data.route_key as string,
        url: data.url as string,
        port: data.port as number,
        status: data.status as ReviewSession['status'],
        createdAt: data.created_at as string,
        updatedAt: data.updated_at as string,
        createdByUserId: data.created_by_user_id as string,
        createdByLabel: data.created_by_label as string,
        machineLabel: data.machine_label as string,
      }
    },
    async updateReviewSessionRoute(sessionId, routeKey, url) {
      const { error } = await client
        .schema(schemaName)
        .from('review_sessions')
        .update({ route_key: routeKey, url, updated_at: new Date().toISOString() })
        .eq('id', sessionId)

      if (error) {
        throw error
      }
    },
    async stopReviewSession(sessionId) {
      const { error } = await client
        .schema(schemaName)
        .from('review_sessions')
        .update({ status: 'stopped', updated_at: new Date().toISOString() })
        .eq('id', sessionId)

      if (error) {
        throw error
      }
    },
    async addComment(input) {
      const user = await ensureSupabaseUser(client)
      const { data, error } = await client
        .schema(schemaName)
        .from('review_comments')
        .insert({
          workspace_id: input.workspaceId,
          repo_id: input.repoId,
          review_session_id: input.reviewSessionId,
          branch: input.branch,
          route_key: input.routeKey,
          x_percent: input.xPercent,
          y_percent: input.yPercent,
          body: input.body,
          author_id: user.id,
          author_label: toWorkspaceUser(user)?.fullName ?? createNameFromEmail(user.email ?? ''),
        })
        .select('*')
        .single()

      if (error) {
        throw error
      }

      return {
        id: data.id as string,
        workspaceId: data.workspace_id as string,
        repoId: data.repo_id as string,
        reviewSessionId: data.review_session_id as string,
        branch: data.branch as string,
        routeKey: data.route_key as string,
        xPercent: data.x_percent as number,
        yPercent: data.y_percent as number,
        body: data.body as string,
        authorId: data.author_id as string,
        authorLabel: data.author_label as string,
        createdAt: data.created_at as string,
      }
    },
    async deleteComment(commentId) {
      const { error } = await client.schema(schemaName).from('review_comments').delete().eq('id', commentId)
      if (error) {
        throw error
      }
    },
  }
}

export const createWorkspaceBackend = (): WorkspaceBackend => {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
  const githubInstallUrl = import.meta.env.VITE_GITHUB_APP_INSTALL_URL

  if (supabaseUrl && supabaseAnonKey) {
    return createSupabaseBackend(supabaseUrl, supabaseAnonKey, githubInstallUrl)
  }

  return createDemoBackend()
}
