import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { toast } from 'sonner'
import {
  createWorkspaceBackend,
  type WorkspaceBackend,
} from '../services/workspaceBackend'
import {
  consumePendingAuthCallback,
  detectMissingEnvVars,
  deleteRepoMapping,
  ensureManagedRepoClone,
  getDesktopMachineLabel,
  inspectLocalRepo,
  listRepoMappings,
  onAuthCallback,
  openExternalUrl,
  setRepoEnvVars,
  saveRepoMapping,
  selectLocalRepoFolder,
  startLocalReview,
  stopLocalReview,
} from '../services/workspaceDesktop'
import type {
  MachineRepoMapping,
  MemberRole,
  WorkspaceBundle,
  WorkspaceRepo,
} from '../services/workspaceTypes'
import { LumaLogo } from './LumaLogo'

type PreviewState = {
  repoId: string
  sessionId: string
  projectPath: string
  branch: string
  url: string
  routeKey: string
  port: number
}

type AuthView = 'login' | 'signup' | 'reset' | 'set-password'
type WorkspacePage =
  | 'dashboard'
  | 'repositories'
  | 'repo-detail'
  | 'needs-review'
  | 'all-branches'
  | 'workspace-settings'
  | 'profile-settings'
type RepoDetailTab = 'branches' | 'pull-requests'
type PasswordFieldKey =
  | 'login'
  | 'signup'
  | 'signup-confirm'
  | 'recovery'
  | 'recovery-confirm'
  | 'profile'
  | 'profile-confirm'

const backend: WorkspaceBackend = createWorkspaceBackend()

const euDateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

const euDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatTimestamp(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }
  return euDateTimeFormatter.format(date)
}

function getInitials(label: string) {
  return (
    label
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'U'
  )
}

function formatRelativeTime(value: string) {
  const date = new Date(value)
  const timestamp = date.getTime()
  if (Number.isNaN(timestamp)) {
    return value
  }

  const diffMs = Date.now() - timestamp
  const hourMs = 60 * 60 * 1000
  const dayMs = 24 * hourMs

  if (diffMs < hourMs) {
    return 'now'
  }

  if (diffMs < dayMs) {
    const hoursAgo = Math.floor(diffMs / hourMs)
    return `${hoursAgo} ${hoursAgo === 1 ? 'hour' : 'hours'} ago`
  }

  const daysAgo = Math.floor(diffMs / dayMs)
  if (daysAgo <= 14) {
    return `${daysAgo} ${daysAgo === 1 ? 'day' : 'days'} ago`
  }

  return euDateFormatter.format(date)
}

function inferRepoLanguage(repo: WorkspaceRepo, mapping?: MachineRepoMapping | null) {
  if (repo.primaryLanguage) {
    return repo.primaryLanguage
  }

  if (mapping?.framework && mapping.framework !== 'unknown') {
    if (mapping.framework === 'next' || mapping.framework === 'vite') {
      return 'TypeScript'
    }

    return mapping.framework
  }

  const name = `${repo.name} ${repo.fullName}`.toLowerCase()
  if (name.includes('api') || name.includes('server')) {
    return 'JavaScript'
  }
  if (name.includes('mobile')) {
    return 'TypeScript'
  }
  if (name.includes('design')) {
    return 'TypeScript'
  }

  return 'TypeScript'
}

function BranchGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M7 7v10" />
      <path d="M7 17c0 1.7-1.3 3-3 3" />
      <path d="M7 17c0 1.7 1.3 3 3 3" />
      <path d="M17 7v3c0 2.8-2.2 5-5 5H7" />
      <path d="M17 7c0-1.7-1.3-3-3-3" />
      <path d="M17 7c0-1.7 1.3-3 3-3" />
    </svg>
  )
}

function PullRequestGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M7 7v10" />
      <path d="M17 7v4c0 2.2-1.8 4-4 4h-2" />
      <circle cx="7" cy="5" r="2.5" />
      <circle cx="7" cy="19" r="2.5" />
      <circle cx="17" cy="5" r="2.5" />
    </svg>
  )
}

function ClockGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

function EyeGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function PlayGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M7 5v14l11-7z" />
    </svg>
  )
}

function ExternalLinkGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M14 4h6v6" />
      <path d="M10 14L20 4" />
      <path d="M20 13v7H4V4h7" />
    </svg>
  )
}

function CloseGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M6 6l12 12" />
      <path d="M18 6l-12 12" />
    </svg>
  )
}

function SpinnerGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4a8 8 0 0 1 8 8" />
    </svg>
  )
}

const MAX_PROFILE_AVATAR_DATA_URL_LENGTH = 160_000

async function compressAvatarFile(file: File) {
  const objectUrl = URL.createObjectURL(file)

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const nextImage = new Image()
      nextImage.onload = () => resolve(nextImage)
      nextImage.onerror = () => reject(new Error('Unable to read the selected image.'))
      nextImage.src = objectUrl
    })

    const sizes = [256, 192, 160, 128]
    const qualities = [0.82, 0.72, 0.62, 0.52]

    for (const size of sizes) {
      const scale = Math.min(1, size / Math.max(image.width, image.height))
      const width = Math.max(1, Math.round(image.width * scale))
      const height = Math.max(1, Math.round(image.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height

      const context = canvas.getContext('2d')
      if (!context) {
        throw new Error('Unable to prepare the selected image.')
      }

      context.clearRect(0, 0, width, height)
      context.drawImage(image, 0, 0, width, height)

      for (const quality of qualities) {
        const dataUrl = canvas.toDataURL('image/webp', quality)
        if (dataUrl.length <= MAX_PROFILE_AVATAR_DATA_URL_LENGTH) {
          return dataUrl
        }
      }
    }

    throw new Error('Image is still too large after compression. Try a smaller photo.')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

function readErrorMessage(error: unknown) {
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

  return (
    (typeof candidate.message === 'string' && candidate.message) ||
    (typeof candidate.details === 'string' && candidate.details) ||
    (typeof candidate.hint === 'string' && candidate.hint) ||
    (typeof candidate.error_description === 'string' && candidate.error_description) ||
    'Action failed.'
  )
}

export function WorkspaceDesktopApp() {
  const [bundle, setBundle] = useState<WorkspaceBundle>({
    mode: backend.mode,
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
  })
  const [repoMappings, setRepoMappings] = useState<MachineRepoMapping[]>([])
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState('')
  const [selectedRepoId, setSelectedRepoId] = useState('')
  const [workspaceName, setWorkspaceName] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<MemberRole>('member')
  const [authView, setAuthView] = useState<AuthView>('login')
  const [recoverySessionActive, setRecoverySessionActive] = useState(false)
  const [topbarMenu, setTopbarMenu] = useState<'workspace' | 'profile' | null>(null)
  const [pageView, setPageView] = useState<WorkspacePage>('dashboard')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [signupFirstName, setSignupFirstName] = useState('')
  const [signupLastName, setSignupLastName] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [signupPassword, setSignupPassword] = useState('')
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('')
  const [resetEmail, setResetEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [profileFirstName, setProfileFirstName] = useState('')
  const [profileLastName, setProfileLastName] = useState('')
  const [profileAvatarUrl, setProfileAvatarUrl] = useState('')
  const [profileNewPassword, setProfileNewPassword] = useState('')
  const [profileConfirmPassword, setProfileConfirmPassword] = useState('')
  const [profileSettingsTab, setProfileSettingsTab] = useState<'profile' | 'notifications' | 'security'>('profile')
  const [notificationsEnabled, setNotificationsEnabled] = useState(true)
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false)
  const [visiblePasswords, setVisiblePasswords] = useState<Record<PasswordFieldKey, boolean>>({
    login: false,
    signup: false,
    'signup-confirm': false,
    recovery: false,
    'recovery-confirm': false,
    profile: false,
    'profile-confirm': false,
  })
  const [repoSearch, setRepoSearch] = useState('')
  const [branchSelection, setBranchSelection] = useState('')
  const [repoDetailTab, setRepoDetailTab] = useState<RepoDetailTab>('branches')
  const [allBranchesSearch, setAllBranchesSearch] = useState('')
  const [allBranchesNeedsReviewOnly, setAllBranchesNeedsReviewOnly] = useState(false)
  const [activePreview, setActivePreview] = useState<PreviewState | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewLoadError, setPreviewLoadError] = useState<string | null>(null)
  const [commentRouteKey, setCommentRouteKey] = useState('/')
  const [commentBody, setCommentBody] = useState('')
  const [repoEnvDraft, setRepoEnvDraft] = useState('')
  const [isRepoEnvModalOpen, setIsRepoEnvModalOpen] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const topbarRef = useRef<HTMLElement | null>(null)
  const workspaceNameInputRef = useRef<HTMLInputElement | null>(null)
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null)
  const pendingGithubReconnectWorkspaceIdRef = useRef<string | null>(null)
  const githubReconnectInFlightRef = useRef(false)
  const reconciledWorkspaceIdsRef = useRef(new Set<string>())
  const showAuthLanding = !bundle.currentUser || recoverySessionActive
  const machineLabel = useMemo(() => getDesktopMachineLabel(), [])

  const notify = useCallback((message: string, tone: 'default' | 'error' | 'success' = 'default') => {
    if (tone === 'success') {
      toast.success(message)
      return
    }

    if (tone === 'error') {
      toast.error(message)
      return
    }

    toast(message)
  }, [])

  const refreshAll = useCallback(async () => {
    const [nextBundle, nextMappings] = await Promise.all([
      backend.loadBundle(),
      listRepoMappings(),
    ])

    setBundle(nextBundle)
    setRepoMappings(nextMappings)
    setSelectedWorkspaceId((current) =>
      current && nextBundle.workspaces.some((workspace) => workspace.id === current)
        ? current
        : nextBundle.workspaces[0]?.id ?? '',
    )
    setSelectedRepoId((current) =>
      current && nextBundle.repos.some((repo) => repo.id === current) ? current : nextBundle.repos[0]?.id ?? '',
    )

    return nextBundle
  }, [])

  useEffect(() => {
    void refreshAll()

    const intervalId = window.setInterval(() => {
      void refreshAll()
    }, 15000)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [refreshAll])

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!topbarRef.current?.contains(event.target as Node)) {
        setTopbarMenu(null)
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [])

  useEffect(() => {
    const refreshGithubConnectionOnReturn = async () => {
      const pendingWorkspaceId = pendingGithubReconnectWorkspaceIdRef.current
      if (!pendingWorkspaceId || document.hidden || githubReconnectInFlightRef.current) {
        return
      }

      githubReconnectInFlightRef.current = true

      try {
        const nextBundle = await refreshAll()
        const refreshedWorkspace =
          nextBundle.workspaces.find((workspace) => workspace.id === pendingWorkspaceId) ?? null

        if (refreshedWorkspace?.githubConnectedAt) {
          pendingGithubReconnectWorkspaceIdRef.current = null
          notify('GitHub connection refreshed. You can import repos now.', 'success')
        }
      } catch (error) {
        notify(readErrorMessage(error), 'error')
      } finally {
        githubReconnectInFlightRef.current = false
      }
    }

    const handleWindowFocus = () => {
      void refreshGithubConnectionOnReturn()
    }

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        void refreshGithubConnectionOnReturn()
      }
    }

    window.addEventListener('focus', handleWindowFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.removeEventListener('focus', handleWindowFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [notify, refreshAll])

  useEffect(() => {
    const handleDesktopAuthCallback = async (callbackUrl: string) => {
      try {
        const result = await backend.handleAuthCallback(callbackUrl)

        if (result.status === 'recovery_pending') {
          setRecoverySessionActive(true)
          setAuthView('set-password')
          notify(result.message, 'success')
          return
        }

        setRecoverySessionActive(false)
        if (result.status === 'signed_in') {
          setPageView('repositories')
        }
        await refreshAll()
        notify(result.message, result.status === 'signed_in' ? 'success' : 'default')
      } catch (error) {
        notify(readErrorMessage(error), 'error')
      }
    }

    void consumePendingAuthCallback().then((callbackUrl) => {
      if (callbackUrl) {
        void handleDesktopAuthCallback(callbackUrl)
      }
    })

    return onAuthCallback((callbackUrl) => {
      void handleDesktopAuthCallback(callbackUrl)
    })
  }, [notify, refreshAll])

  const currentWorkspace =
    bundle.workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ?? bundle.workspaces[0] ?? null

  const currentUserInitials = useMemo(() => {
    const label = bundle.currentUser?.fullName || bundle.currentUser?.email || 'User'
    return getInitials(label)
  }, [bundle.currentUser?.email, bundle.currentUser?.fullName])

  useEffect(() => {
    const user = bundle.currentUser
    if (!user) {
      setProfileFirstName('')
      setProfileLastName('')
      setProfileAvatarUrl('')
      return
    }

    const nameParts = user.fullName.split(/\s+/).filter(Boolean)
    setProfileFirstName(user.firstName ?? nameParts[0] ?? '')
    setProfileLastName(user.lastName ?? nameParts.slice(1).join(' '))
    setProfileAvatarUrl(user.avatarUrl ?? '')
  }, [bundle.currentUser])

  const workspaceRepos = useMemo(
    () => bundle.repos.filter((repo) => repo.workspaceId === currentWorkspace?.id),
    [bundle.repos, currentWorkspace?.id],
  )

  const selectedRepo =
    workspaceRepos.find((repo) => repo.id === selectedRepoId) ?? workspaceRepos[0] ?? null

  const selectedMapping =
    repoMappings.find((mapping) => mapping.repoId === selectedRepo?.id) ?? null

  useEffect(() => {
    setRepoEnvDraft(selectedMapping?.repoEnvVars ?? '')
  }, [selectedMapping?.repoId, selectedMapping?.repoEnvVars])

  const repoBranchOptions = useMemo(() => {
    if (!selectedRepo) {
      return []
    }

    const syncedBranches = bundle.branches
      .filter((branch) => branch.repoId === selectedRepo.id)
      .map((branch) => branch.name)

    const localBranches = selectedMapping?.branches ?? []

    return Array.from(new Set([selectedRepo.defaultBranch, ...localBranches, ...syncedBranches])).filter(Boolean)
  }, [bundle.branches, selectedMapping?.branches, selectedRepo])

  useEffect(() => {
    if (!selectedRepo) {
      setBranchSelection('')
      return
    }

    setBranchSelection((current) => {
      if (current && repoBranchOptions.includes(current)) {
        return current
      }

      return selectedRepo.defaultBranch || repoBranchOptions[0] || ''
    })
  }, [repoBranchOptions, selectedRepo])

  const workspaceMembers = bundle.members.filter((member) => member.workspaceId === currentWorkspace?.id)
  const workspaceInvitations = bundle.invitations.filter(
    (invitation) => invitation.workspaceId === currentWorkspace?.id,
  )
  useEffect(() => {
    if (!currentWorkspace || !bundle.currentUser) {
      return
    }

    if (reconciledWorkspaceIdsRef.current.has(currentWorkspace.id)) {
      return
    }

    if (activePreview) {
      return
    }

    const staleMachineSessions = bundle.sessions.filter(
      (session) =>
        session.workspaceId === currentWorkspace.id &&
        session.status === 'running' &&
        session.machineLabel === machineLabel &&
        session.createdByUserId === bundle.currentUser?.id,
    )

    reconciledWorkspaceIdsRef.current.add(currentWorkspace.id)

    if (staleMachineSessions.length === 0) {
      return
    }

    void (async () => {
      await Promise.all(staleMachineSessions.map((session) => backend.stopReviewSession(session.id).catch(() => undefined)))
      notify('Recovered from stale local preview sessions.', 'default')
      await refreshAll()
    })()
  }, [activePreview, bundle.currentUser, bundle.sessions, currentWorkspace, machineLabel, notify, refreshAll])
  const repoSearchQuery = repoSearch.trim().toLowerCase()
  const filteredRepos = useMemo(() => {
    if (!repoSearchQuery) {
      return workspaceRepos
    }

    return workspaceRepos.filter((repo) => {
      const branchNames = bundle.branches
        .filter((branch) => branch.repoId === repo.id)
        .map((branch) => branch.name)
        .join(' ')
      const repoPullRequestText = bundle.pullRequests
        .filter((pullRequest) => pullRequest.repoId === repo.id)
        .map((pullRequest) => pullRequest.title)
        .join(' ')

      const haystack = [
        repo.fullName,
        repo.name,
        repo.defaultBranch,
        branchNames,
        repoPullRequestText,
      ]
        .join(' ')
        .toLowerCase()

      return haystack.includes(repoSearchQuery)
    })
  }, [bundle.branches, bundle.pullRequests, repoSearchQuery, workspaceRepos])
  const currentUserEmail = bundle.currentUser?.email?.toLowerCase() ?? null
  const userPendingInvitations = bundle.invitations.filter(
    (invitation) =>
      invitation.status === 'pending' &&
      currentUserEmail !== null &&
      invitation.email.toLowerCase() === currentUserEmail,
  )
  const repoSessions = bundle.sessions
    .filter((session) => session.repoId === selectedRepo?.id)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  const currentRepoPreview =
    activePreview?.repoId === selectedRepo?.id ? activePreview : null
  const highlightedSessionId =
    currentRepoPreview?.sessionId ?? repoSessions[0]?.id
  const sessionComments = bundle.comments
    .filter((comment) => comment.reviewSessionId === highlightedSessionId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  const reposNeedingReview = useMemo(() => {
    return workspaceRepos
      .map((repo) => {
        const repoCheckRows = bundle.checks.filter((check) => check.repoId === repo.id)
        const failingChecks = repoCheckRows.filter((check) => check.conclusion === 'failure').length
        const openPullRequests = bundle.pullRequests.filter(
          (pullRequest) => pullRequest.repoId === repo.id && pullRequest.state === 'open',
        ).length
        const liveSessions = bundle.sessions.filter(
          (session) => session.repoId === repo.id && session.status === 'running',
        ).length
        const commentCount = bundle.comments.filter((comment) => comment.repoId === repo.id).length
        const score = failingChecks * 5 + liveSessions * 4 + openPullRequests * 2 + commentCount

        return {
          repo,
          failingChecks,
          openPullRequests,
          liveSessions,
          commentCount,
          score,
          latestActivity:
            bundle.sessions
              .filter((session) => session.repoId === repo.id)
              .map((session) => session.updatedAt)
              .concat(
                bundle.pullRequests
                  .filter((pullRequest) => pullRequest.repoId === repo.id)
                  .map((pullRequest) => pullRequest.updatedAt),
              )
              .concat(
                bundle.comments
                  .filter((comment) => comment.repoId === repo.id)
                  .map((comment) => comment.createdAt),
              )
              .sort((left, right) => right.localeCompare(left))[0] ?? repo.repoUpdatedAt,
        }
      })
      .filter((item) => item.score > 0)
      .sort((left, right) => right.score - left.score || right.latestActivity.localeCompare(left.latestActivity))
  }, [bundle.checks, bundle.comments, bundle.pullRequests, bundle.sessions, workspaceRepos])

  const allBranchesRows = useMemo(() => {
    return workspaceRepos
      .flatMap((repo) => {
        const repoBranches = bundle.branches.filter((branch) => branch.repoId === repo.id)
        return repoBranches.map((branch) => {
          const openPrCount = bundle.pullRequests.filter(
            (pullRequest) =>
              pullRequest.repoId === repo.id &&
              pullRequest.state === 'open' &&
              pullRequest.headBranch === branch.name,
          ).length
          const liveSessionCount = bundle.sessions.filter(
            (session) => session.repoId === repo.id && session.status === 'running' && session.branch === branch.name,
          ).length

          return {
            repoId: repo.id,
            repoName: repo.name,
            repoFullName: repo.fullName,
            branchName: branch.name,
            updatedAt: branch.updatedAt,
            lastCommitSha: branch.lastCommitSha,
            openPrCount,
            liveSessionCount,
            isDefault: repo.defaultBranch === branch.name,
          }
        })
      })
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  }, [bundle.branches, bundle.pullRequests, bundle.sessions, workspaceRepos])

  const dashboardOpenPrCount = useMemo(
    () =>
      bundle.pullRequests.filter(
        (pullRequest) =>
          workspaceRepos.some((repo) => repo.id === pullRequest.repoId) && pullRequest.state === 'open',
      ).length,
    [bundle.pullRequests, workspaceRepos],
  )

  const dashboardNeedsReviewCount = useMemo(() => reposNeedingReview.length, [reposNeedingReview.length])
  const dashboardTeamCount = workspaceMembers.length

  const dashboardRecentCommits = useMemo(
    () => allBranchesRows.slice(0, 8),
    [allBranchesRows],
  )

  const dashboardNeedsAttentionRows = useMemo(() => {
    return allBranchesRows
      .filter((row) => row.openPrCount > 0 || row.liveSessionCount > 0)
      .slice(0, 8)
  }, [allBranchesRows])

  const runAction = async (actionKey: string, callback: () => Promise<void>) => {
    try {
      setBusyKey(actionKey)
      await callback()
      await refreshAll()
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleSignIn = async () => {
    if (!loginEmail.trim() || !loginPassword) {
      notify('Enter your email and password first.', 'error')
      return
    }

    try {
      setBusyKey('sign-in')
      const result = await backend.signInWithPassword(loginEmail.trim(), loginPassword)
      setRecoverySessionActive(false)
      notify(result.message, result.status === 'signed_in' ? 'success' : 'default')

      if (result.status === 'signed_in') {
        setPageView('repositories')
        await refreshAll()
        setLoginPassword('')
      }
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleCreateAccount = async () => {
    if (!signupFirstName.trim() || !signupLastName.trim() || !signupEmail.trim() || !signupPassword || !signupConfirmPassword) {
      notify('Complete every field before creating the account.', 'error')
      return
    }

    if (signupPassword !== signupConfirmPassword) {
      notify('Passwords do not match.', 'error')
      return
    }

    if (signupPassword.length < 8) {
      notify('Use a password with at least 8 characters.', 'error')
      return
    }

    try {
      setBusyKey('sign-up')
      const result = await backend.signUpWithPassword({
        firstName: signupFirstName.trim(),
        lastName: signupLastName.trim(),
        email: signupEmail.trim(),
        password: signupPassword,
      })

      setLoginEmail(signupEmail.trim())
      setResetEmail(signupEmail.trim())
      setSignupPassword('')
      setSignupConfirmPassword('')
      notify(result.message, result.status === 'signed_in' ? 'success' : 'default')

      if (result.status === 'signed_in') {
        setRecoverySessionActive(false)
        setPageView('repositories')
        await refreshAll()
      }
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleRequestPasswordReset = async () => {
    if (!resetEmail.trim()) {
      notify('Enter the email address for the account first.', 'error')
      return
    }

    try {
      setBusyKey('password-reset')
      const result = await backend.requestPasswordReset(resetEmail.trim())
      notify(result.message, 'success')
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleUpdatePassword = async () => {
    if (!newPassword || !confirmNewPassword) {
      notify('Enter the new password twice to finish recovery.', 'error')
      return
    }

    if (newPassword !== confirmNewPassword) {
      notify('New passwords do not match.', 'error')
      return
    }

    if (newPassword.length < 8) {
      notify('Use a password with at least 8 characters.', 'error')
      return
    }

    try {
      setBusyKey('update-password')
      const result = await backend.updatePassword(newPassword)
      setRecoverySessionActive(false)
      setAuthView('login')
      setLoginPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      notify(result.message, 'success')

      if (result.status === 'signed_in') {
        setPageView('repositories')
        await refreshAll()
      }
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleCreateWorkspace = async () => {
    if (!workspaceName.trim()) {
      notify('Enter a workspace name first.', 'error')
      return
    }

    await runAction('create-workspace', async () => {
      const workspace = await backend.createWorkspace(workspaceName.trim())
      setWorkspaceName('')
      setSelectedWorkspaceId(workspace.id)
      notify(`Workspace "${workspace.name}" created.`, 'success')
    })
  }

  const handleOpenWorkspaceSettings = (focusCreate = false) => {
    setTopbarMenu(null)
    setPageView('workspace-settings')

    if (focusCreate) {
      requestAnimationFrame(() => {
        workspaceNameInputRef.current?.focus()
      })
    }
  }

  const handleSignOut = async () => {
    await runAction('sign-out', async () => {
      await backend.signOut()
      setActivePreview(null)
      setCommentBody('')
      pendingGithubReconnectWorkspaceIdRef.current = null
      setRecoverySessionActive(false)
      setAuthView('login')
      setLoginPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      setPageView('repositories')
      setTopbarMenu(null)
      notify('Signed out.', 'success')
    })
  }

  const handleAcceptInvitation = async (invitationId: string) => {
    await runAction(`accept-${invitationId}`, async () => {
      await backend.acceptInvitation(invitationId)
      notify('Invitation accepted.', 'success')
    })
  }

  const handleInviteMember = async () => {
    if (!currentWorkspace || !inviteEmail.trim()) {
      notify('Choose a workspace and email first.', 'error')
      return
    }

    await runAction('invite-member', async () => {
      await backend.inviteMember(currentWorkspace.id, inviteEmail.trim(), inviteRole)
      setInviteEmail('')
      notify(`Invitation sent to ${inviteEmail.trim()}.`, 'success')
    })
  }

  const handleConnectGithub = async () => {
    if (!currentWorkspace) {
      return
    }

    await runAction('connect-github', async () => {
      const result = await backend.connectGitHubInstallation(currentWorkspace.id)
      if (result.installUrl) {
        pendingGithubReconnectWorkspaceIdRef.current = currentWorkspace.id
        await openExternalUrl(result.installUrl)
      }
      notify(
        result.installUrl
          ? result.message ?? 'GitHub install page opened. Complete the install, then import repos back in the app.'
          : result.message ?? 'GitHub connected for this workspace.',
        'success',
      )
    })
  }

  const handleImportRepos = async () => {
    if (!currentWorkspace) {
      return
    }

    await runAction('import-repos', async () => {
      const repos = await backend.importWorkspaceRepos(currentWorkspace.id)

      setSelectedRepoId(repos[0].id)
      notify(`Imported ${repos.length} repo${repos.length === 1 ? '' : 's'} into the workspace.`, 'success')
    })
  }

  const handleMapRepo = async (repo: WorkspaceRepo) => {
    const selectedPath = await selectLocalRepoFolder()
    if (!selectedPath) {
      notify('Local repo selection cancelled.')
      return
    }

    await runAction(`map-${repo.id}`, async () => {
      const inspection = await inspectLocalRepo(selectedPath)
      if (!inspection.gitRoot) {
        throw new Error('Selected folder is not a Git repository.')
      }

      if (
        inspection.githubRepoFullName &&
        inspection.githubRepoFullName.toLowerCase() !== repo.fullName.toLowerCase()
      ) {
        throw new Error(
          `Selected repo points to ${inspection.githubRepoFullName}, not ${repo.fullName}.`,
        )
      }

      await saveRepoMapping({
        repoId: repo.id,
        localPath: inspection.gitRoot,
      })

      notify(`Mapped ${repo.fullName} to ${inspection.gitRoot}.`, 'success')
    })
  }

  const handleRemoveMapping = async (repoId: string) => {
    await runAction(`unmap-${repoId}`, async () => {
      await deleteRepoMapping(repoId)
      if (activePreview?.repoId === repoId) {
        setActivePreview(null)
      }
      notify('Local repo mapping removed.', 'success')
    })
  }

  const handleSaveRepoEnvVars = async (repoId: string) => {
    await runAction(`save-env-${repoId}`, async () => {
      await setRepoEnvVars({
        repoId,
        repoEnvVars: repoEnvDraft,
      })
      notify('Repository env vars saved.', 'success')
    })
  }

  const handleStartReview = async (branchOverride?: string) => {
    const targetBranch = branchOverride ?? branchSelection

    if (!currentWorkspace || !selectedRepo || !targetBranch) {
      notify('Select a repo and branch first.', 'error')
      return
    }

    await runAction(`start-${selectedRepo.id}-${targetBranch}`, async () => {
      setBranchSelection(targetBranch)
      const cloneUrl = await backend.getRepoCloneUrl(currentWorkspace.id, selectedRepo.id)
      const resolvedMapping =
        selectedMapping ??
        (await ensureManagedRepoClone({
          repoId: selectedRepo.id,
          fullName: selectedRepo.fullName,
          cloneUrl,
        }))
      const envVarsContent = repoEnvDraft.trim() ? repoEnvDraft : undefined
      try {
        const missingEnvVars = await detectMissingEnvVars({
          projectPath: resolvedMapping.gitRoot,
          envVarsContent,
        })
        if (missingEnvVars.length > 0) {
          const preview = missingEnvVars.slice(0, 6).join(', ')
          const suffix = missingEnvVars.length > 6 ? ` +${missingEnvVars.length - 6} more` : ''
          throw new Error(`Missing required env vars: ${preview}${suffix}. Add them in the Env vars popup.`)
        }
      } catch (error) {
        const message = readErrorMessage(error)
        if (!message.includes("No handler registered for 'review-app:detect-missing-env-vars'")) {
          throw error
        }
      }

      const launched = await startLocalReview({
        projectPath: resolvedMapping.gitRoot,
        branch: targetBranch,
        envVarsContent,
      })

      const session = await backend.startReviewSession({
        workspaceId: currentWorkspace.id,
        repoId: selectedRepo.id,
        branch: targetBranch,
        routeKey: launched.routeKey,
        url: launched.url,
        port: launched.port,
        machineLabel: getDesktopMachineLabel(),
      })

      setActivePreview({
        repoId: selectedRepo.id,
        sessionId: session.id,
        projectPath: resolvedMapping.gitRoot,
        branch: targetBranch,
        url: launched.url,
        routeKey: launched.routeKey,
        port: launched.port,
      })
      setCommentBody('')
      setRepoDetailTab('branches')
      setPreviewLoading(false)
      setPreviewLoadError(null)
      setCommentRouteKey(launched.routeKey)
      notify(`Preview for ${targetBranch} is live on port ${launched.port}.`, 'success')
    })
  }

  const handleStartReviewForRepo = async (repoId: string, branchName: string) => {
    if (!currentWorkspace || !branchName) {
      notify('Select a workspace and branch first.', 'error')
      return
    }

    const repo = workspaceRepos.find((entry) => entry.id === repoId)
    if (!repo) {
      notify('Repository not found in this workspace.', 'error')
      return
    }

    const mappingForRepo = repoMappings.find((entry) => entry.repoId === repoId) ?? null

    await runAction(`start-${repo.id}-${branchName}`, async () => {
      setSelectedRepoId(repo.id)
      setBranchSelection(branchName)

      const cloneUrl = await backend.getRepoCloneUrl(currentWorkspace.id, repo.id)
      const resolvedMapping =
        mappingForRepo ??
        (await ensureManagedRepoClone({
          repoId: repo.id,
          fullName: repo.fullName,
          cloneUrl,
        }))
      const envVarsContent = (resolvedMapping.repoEnvVars ?? '').trim() || undefined

      try {
        const missingEnvVars = await detectMissingEnvVars({
          projectPath: resolvedMapping.gitRoot,
          envVarsContent,
        })
        if (missingEnvVars.length > 0) {
          const preview = missingEnvVars.slice(0, 6).join(', ')
          const suffix = missingEnvVars.length > 6 ? ` +${missingEnvVars.length - 6} more` : ''
          throw new Error(`Missing required env vars: ${preview}${suffix}. Add them in the Env vars popup.`)
        }
      } catch (error) {
        const message = readErrorMessage(error)
        if (!message.includes("No handler registered for 'review-app:detect-missing-env-vars'")) {
          throw error
        }
      }

      const launched = await startLocalReview({
        projectPath: resolvedMapping.gitRoot,
        branch: branchName,
        envVarsContent,
      })

      const session = await backend.startReviewSession({
        workspaceId: currentWorkspace.id,
        repoId: repo.id,
        branch: branchName,
        routeKey: launched.routeKey,
        url: launched.url,
        port: launched.port,
        machineLabel: getDesktopMachineLabel(),
      })

      setActivePreview({
        repoId: repo.id,
        sessionId: session.id,
        projectPath: resolvedMapping.gitRoot,
        branch: branchName,
        url: launched.url,
        routeKey: launched.routeKey,
        port: launched.port,
      })
      setCommentBody('')
      setRepoDetailTab('branches')
      setPreviewLoading(false)
      setPreviewLoadError(null)
      setCommentRouteKey(launched.routeKey)
      notify(`Preview for ${branchName} is live on port ${launched.port}.`, 'success')
    })
  }

  const handleStopReview = async () => {
    if (!activePreview) {
      return
    }

    await runAction(`stop-${activePreview.repoId}`, async () => {
      if (activePreview.projectPath) {
        await stopLocalReview(activePreview.projectPath)
      }
      await backend.stopReviewSession(activePreview.sessionId)
      notify(`Stopped preview for ${activePreview.branch}.`, 'success')
      setActivePreview(null)
      setRepoDetailTab('branches')
      setCommentBody('')
    })
  }

  const handleSaveComment = async () => {
    if (!currentWorkspace || !selectedRepo || !activePreview || !commentBody.trim()) {
      notify('Write a comment first.', 'error')
      return
    }

    await runAction('add-comment', async () => {
      await backend.addComment({
        workspaceId: currentWorkspace.id,
        repoId: selectedRepo.id,
        reviewSessionId: activePreview.sessionId,
        branch: activePreview.branch,
        routeKey: commentRouteKey || activePreview.routeKey,
        xPercent: 50,
        yPercent: 50,
        body: commentBody.trim(),
      })

      setCommentBody('')
      notify('Shared comment saved.', 'success')
    })
  }

  const handleDeleteComment = async (commentId: string) => {
    await runAction(`delete-comment-${commentId}`, async () => {
      await backend.deleteComment(commentId)
      notify('Comment deleted.', 'success')
    })
  }

  const handleChooseAvatar = () => {
    avatarFileInputRef.current?.click()
  }

  const persistProfile = async (
    overrides?: {
      firstName?: string
      lastName?: string
      avatarUrl?: string | null
    },
    successMessage?: string,
  ) => {
    if (!bundle.currentUser) {
      return
    }

    await runAction('update-profile', async () => {
      const updatedUser = await backend.updateProfile({
        firstName: overrides?.firstName ?? profileFirstName,
        lastName: overrides?.lastName ?? profileLastName,
        avatarUrl:
          overrides && 'avatarUrl' in overrides ? (overrides.avatarUrl ?? null) : profileAvatarUrl || null,
      })

      setProfileFirstName(updatedUser.firstName ?? '')
      setProfileLastName(updatedUser.lastName ?? '')
      setProfileAvatarUrl(updatedUser.avatarUrl ?? '')
      if (successMessage) {
        notify(successMessage, 'success')
      }
    })
  }

  const handleAvatarFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''

    if (!file) {
      return
    }

    if (!file.type.startsWith('image/')) {
      notify('Choose an image file for the profile photo.', 'error')
      return
    }

    if (file.size > 8_000_000) {
      notify('Keep the profile photo under 8 MB before upload.', 'error')
      return
    }

    try {
      const dataUrl = await compressAvatarFile(file)

      setProfileAvatarUrl(dataUrl)
      await persistProfile(
        {
          avatarUrl: dataUrl,
        },
        'Profile photo updated.',
      )
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    }
  }

  useEffect(() => {
    if (!bundle.currentUser || pageView !== 'profile-settings' || profileSettingsTab !== 'profile') {
      return
    }

    const firstName = profileFirstName.trim()
    const lastName = profileLastName.trim()
    const currentFirstName = (bundle.currentUser.firstName ?? '').trim()
    const currentLastName = (bundle.currentUser.lastName ?? '').trim()

    if (busyKey === 'update-profile' || (firstName === currentFirstName && lastName === currentLastName)) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      void persistProfile({ firstName, lastName })
    }, 450)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [
    bundle.currentUser,
    busyKey,
    pageView,
    profileFirstName,
    profileLastName,
    profileSettingsTab,
  ])

  const handleSendPasswordReset = async () => {
    if (!bundle.currentUser?.email) {
      return
    }

    try {
      setBusyKey('request-profile-reset')
      const result = await backend.requestPasswordReset(bundle.currentUser.email)
      notify(result.message, 'success')
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleChangePasswordFromProfile = async () => {
    if (!profileNewPassword || !profileConfirmPassword) {
      notify('Enter the new password twice first.', 'error')
      return
    }

    if (profileNewPassword !== profileConfirmPassword) {
      notify('New passwords do not match.', 'error')
      return
    }

    if (profileNewPassword.length < 8) {
      notify('Use a password with at least 8 characters.', 'error')
      return
    }

    try {
      setBusyKey('profile-password')
      const result = await backend.updatePassword(profileNewPassword)
      setProfileNewPassword('')
      setProfileConfirmPassword('')
      await refreshAll()
      notify(result.message || 'Password updated.', 'success')
    } catch (error) {
      notify(readErrorMessage(error), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const renderPasswordField = ({
    id,
    label,
    name,
    value,
    placeholder,
    autoComplete,
    onChange,
  }: {
    id: PasswordFieldKey
    label: string
    name: string
    value: string
    placeholder?: string
    autoComplete: string
    onChange: (value: string) => void
  }) => {
    const isVisible = visiblePasswords[id]

    return (
      <label className="password-field">
        <span>{label}</span>
        <div className="password-control">
          <input
            type={isVisible ? 'text' : 'password'}
            name={name}
            autoComplete={autoComplete}
            value={value}
            placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
          />
          <button
            className="password-toggle"
            type="button"
            aria-label={isVisible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            aria-pressed={isVisible}
            onClick={() =>
              setVisiblePasswords((current) => ({
                ...current,
                [id]: !current[id],
              }))
            }
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
              {isVisible ? (
                <>
                  <path d="M3 3l18 18" />
                  <path d="M10.7 5.1A10.2 10.2 0 0 1 12 5c5 0 8.6 4 10 7-0.5 1.1-1.4 2.4-2.6 3.5" />
                  <path d="M6.5 6.8C4.4 8.1 3 10.2 2 12c1.4 3 5 7 10 7 1.5 0 2.9-0.4 4.1-1" />
                  <path d="M9.9 9.9A3 3 0 0 0 14.1 14.1" />
                </>
              ) : (
                <>
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                  <path d="M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z" />
                </>
              )}
            </svg>
          </button>
        </div>
      </label>
    )
  }

  const renderAuthGate = () => (
    <section className="grid min-h-[calc(100svh-48px)] grid-cols-[minmax(0,1.15fr)_minmax(380px,460px)] gap-4 max-[1400px]:grid-cols-1 max-[860px]:min-h-auto">
      <section className="grid grid-rows-[auto_auto_minmax(0,1fr)] gap-6 rounded-[24px] border border-[color:var(--border)] bg-[color:var(--panel)] p-7 shadow-[var(--shadow)] backdrop-blur-[18px] max-[860px]:p-6">
        <div className="max-w-[72ch]">
          <p className="mb-2.5 text-[12px] uppercase tracking-[0.14em] text-[color:var(--muted)]">Visual review workspace</p>
          <h1 className="m-0 max-w-[12ch] font-['Iowan_Old_Style','Palatino_Linotype',Georgia,serif] text-[clamp(2.4rem,4.5vw,4.25rem)] leading-[0.96] tracking-[-0.04em] text-[color:var(--text)]">
            Review running app versions without touching Git or a terminal
          </h1>
          <p className="mt-3 max-w-[64ch] text-[color:var(--muted)]">
            Open a workspace, connect a project, compare live versions side by side, and collect feedback directly on the UI instead of over screenshares and screenshots.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <span className="inline-flex min-h-[34px] items-center justify-center rounded-full border border-[color:var(--border)] bg-[rgba(14,86,88,0.12)] px-3 text-[13px] text-[color:var(--accent)]">
            {bundle.mode} backend
          </span>
          <span className="inline-flex min-h-[34px] items-center justify-center rounded-full border border-[color:var(--border)] bg-[rgba(255,255,255,0.58)] px-3 text-[13px] text-[color:var(--muted)]">
            {bundle.workspaces.length} workspaces
          </span>
          <span className="inline-flex min-h-[34px] items-center justify-center rounded-full border border-[color:var(--border)] bg-[rgba(255,255,255,0.58)] px-3 text-[13px] text-[color:var(--muted)]">
            {bundle.repos.length} repos
          </span>
        </div>

        <div className="grid grid-cols-3 gap-3 self-end max-[1400px]:grid-cols-1">
          <article className="rounded-[18px] border border-[rgba(29,27,23,0.12)] bg-[rgba(255,255,255,0.48)] p-[18px]">
            <strong>Pick two versions</strong>
            <p className="mt-2 text-[color:var(--muted)]">Choose the branches people need to compare instead of asking a developer to keep switching them.</p>
          </article>
          <article className="rounded-[18px] border border-[rgba(29,27,23,0.12)] bg-[rgba(255,255,255,0.48)] p-[18px]">
            <strong>Run both side by side</strong>
            <p className="mt-2 text-[color:var(--muted)]">Launch localhost previews in parallel so stakeholders can inspect the change live.</p>
          </article>
          <article className="rounded-[18px] border border-[rgba(29,27,23,0.12)] bg-[rgba(255,255,255,0.48)] p-[18px]">
            <strong>Comment directly on the UI</strong>
            <p className="mt-2 text-[color:var(--muted)]">Leave route-aware notes tied to what reviewers actually clicked and saw.</p>
          </article>
        </div>
      </section>

      <section className="grid content-start gap-4 rounded-[24px] border border-[color:var(--border)] bg-[color:var(--panel)] p-[22px] shadow-[var(--shadow)] backdrop-blur-[18px]">
        <div>
          <p className="mb-2.5 text-[12px] uppercase tracking-[0.14em] text-[color:var(--muted)]">Workspace access</p>
          <h2 className="m-0 font-['Iowan_Old_Style','Palatino_Linotype',Georgia,serif] text-[2rem] leading-[0.96] tracking-[-0.04em] text-[color:var(--text)]">
            {recoverySessionActive
              ? 'Finish resetting your password'
              : authView === 'signup'
                ? 'Create your account'
                : authView === 'reset'
                  ? 'Reset your password'
                  : 'Log in to your workspace'}
          </h2>
          <p className="mt-3 text-[color:var(--muted)]">
            {recoverySessionActive
              ? 'Set a new password to complete account recovery and return to the desktop workspace.'
              : authView === 'signup'
                ? 'Use the invited email if you are joining an existing workspace. You will verify your email before entering the app.'
                : authView === 'reset'
                  ? 'Enter the email for your account and we will send a reset link that returns to the desktop app.'
                  : 'Sign in with your email and password. If your account is new, create it and verify the email before entering your workspace.'}
          </p>
        </div>

        {!recoverySessionActive ? (
          <div className="grid grid-cols-2 gap-3" role="tablist" aria-label="Authentication">
            <button
              className={`rounded-[14px] border px-4 py-3 text-left transition ${
                authView === 'login'
                  ? 'border-[rgba(14,86,88,0.26)] bg-[rgba(14,86,88,0.14)] text-[color:var(--accent)]'
                  : 'border-[color:var(--border)] bg-[rgba(255,255,255,0.7)] text-[color:var(--text)]'
              }`}
              type="button"
              role="tab"
              aria-selected={authView === 'login'}
              onClick={() => {
                setAuthView('login')
                setResetEmail(loginEmail)
              }}
            >
              Log in
            </button>
            <button
              className={`rounded-[14px] border px-4 py-3 text-left transition ${
                authView === 'signup'
                  ? 'border-[rgba(14,86,88,0.26)] bg-[rgba(14,86,88,0.14)] text-[color:var(--accent)]'
                  : 'border-[color:var(--border)] bg-[rgba(255,255,255,0.7)] text-[color:var(--text)]'
              }`}
              type="button"
              role="tab"
              aria-selected={authView === 'signup'}
              onClick={() => setAuthView('signup')}
            >
              Create account
            </button>
          </div>
        ) : null}

        {recoverySessionActive ? (
          <>
            {renderPasswordField({
              id: 'recovery',
              label: 'New password',
              name: 'new-password',
              autoComplete: 'new-password',
              value: newPassword,
              placeholder: 'Choose a new password',
              onChange: setNewPassword,
            })}

            {renderPasswordField({
              id: 'recovery-confirm',
              label: 'Confirm new password',
              name: 'confirm-new-password',
              autoComplete: 'new-password',
              value: confirmNewPassword,
              placeholder: 'Repeat the new password',
              onChange: setConfirmNewPassword,
            })}

            <div className="flex flex-wrap gap-2.5">
              <button
                className="rounded-[14px] border border-transparent bg-[color:var(--text)] px-[18px] py-3 text-white transition hover:-translate-y-px"
                type="button"
                onClick={() => void handleUpdatePassword()}
                disabled={busyKey === 'update-password'}
              >
                Save new password
              </button>
            </div>
          </>
        ) : authView === 'signup' ? (
          <>
            <div className="detail-grid">
              <label className="grid gap-2">
                <span className="text-[12px] uppercase tracking-[0.12em] text-[color:var(--muted)]">First name</span>
                <input
                  className="w-full rounded-2xl border border-[color:var(--border)] bg-[rgba(255,255,255,0.82)] px-[14px] py-3 text-[color:var(--text)]"
                  type="text"
                  name="given-name"
                  autoComplete="given-name"
                  autoCapitalize="words"
                  autoCorrect="off"
                  value={signupFirstName}
                  placeholder="Iris"
                  onChange={(event) => setSignupFirstName(event.target.value)}
                />
              </label>

              <label className="grid gap-2">
                <span className="text-[12px] uppercase tracking-[0.12em] text-[color:var(--muted)]">Last name</span>
                <input
                  className="w-full rounded-2xl border border-[color:var(--border)] bg-[rgba(255,255,255,0.82)] px-[14px] py-3 text-[color:var(--text)]"
                  type="text"
                  name="family-name"
                  autoComplete="family-name"
                  autoCapitalize="words"
                  autoCorrect="off"
                  value={signupLastName}
                  placeholder="Monard"
                  onChange={(event) => setSignupLastName(event.target.value)}
                />
              </label>
            </div>

            <label className="grid gap-2">
              <span className="text-[12px] uppercase tracking-[0.12em] text-[color:var(--muted)]">Email</span>
              <input
                className="w-full rounded-2xl border border-[color:var(--border)] bg-[rgba(255,255,255,0.82)] px-[14px] py-3 text-[color:var(--text)]"
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={signupEmail}
                placeholder="kobe@ikonsfreelance.io"
                onChange={(event) => setSignupEmail(event.target.value)}
              />
            </label>

            {renderPasswordField({
              id: 'signup',
              label: 'Password',
              name: 'new-password',
              autoComplete: 'new-password',
              value: signupPassword,
              placeholder: 'At least 8 characters',
              onChange: setSignupPassword,
            })}

            {renderPasswordField({
              id: 'signup-confirm',
              label: 'Confirm password',
              name: 'confirm-password',
              autoComplete: 'new-password',
              value: signupConfirmPassword,
              placeholder: 'Repeat the password',
              onChange: setSignupConfirmPassword,
            })}

            <p className="text-sm text-[color:var(--muted)]">Using an invite? Sign up with the invited email address.</p>

            <div className="flex flex-wrap gap-2.5">
              <button
                className="rounded-[14px] border border-transparent bg-[color:var(--text)] px-[18px] py-3 text-white transition hover:-translate-y-px"
                type="button"
                onClick={() => void handleCreateAccount()}
                disabled={busyKey === 'sign-up'}
              >
                Create account
              </button>
            </div>
          </>
        ) : authView === 'reset' ? (
          <>
            <label className="grid gap-2">
              <span className="text-[12px] uppercase tracking-[0.12em] text-[color:var(--muted)]">Email</span>
              <input
                className="w-full rounded-2xl border border-[color:var(--border)] bg-[rgba(255,255,255,0.82)] px-[14px] py-3 text-[color:var(--text)]"
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={resetEmail}
                placeholder="kobe@ikonsfreelance.io"
                onChange={(event) => setResetEmail(event.target.value)}
              />
            </label>

            <div className="flex flex-wrap gap-2.5">
              <button
                className="rounded-[14px] border border-transparent bg-[color:var(--text)] px-[18px] py-3 text-white transition hover:-translate-y-px"
                type="button"
                onClick={() => void handleRequestPasswordReset()}
                disabled={busyKey === 'password-reset'}
              >
                Send reset link
              </button>
              <button
                className="rounded-[14px] border border-[color:var(--border)] bg-[rgba(255,255,255,0.7)] px-4 py-3 text-[color:var(--text)] transition hover:-translate-y-px"
                type="button"
                onClick={() => setAuthView('login')}
              >
                Back to login
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="grid gap-2">
              <span className="text-[12px] uppercase tracking-[0.12em] text-[color:var(--muted)]">Email</span>
              <input
                className="w-full rounded-2xl border border-[color:var(--border)] bg-[rgba(255,255,255,0.82)] px-[14px] py-3 text-[color:var(--text)]"
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={loginEmail}
                placeholder="kobe@ikonsfreelance.io"
                onChange={(event) => {
                  setLoginEmail(event.target.value)
                  setResetEmail(event.target.value)
                }}
              />
            </label>

            {renderPasswordField({
              id: 'login',
              label: 'Password',
              name: 'password',
              autoComplete: 'current-password',
              value: loginPassword,
              placeholder: 'Enter your password',
              onChange: setLoginPassword,
            })}

            <div className="flex flex-wrap items-start gap-3">
              <button
                className="rounded-[14px] border border-transparent bg-[color:var(--text)] px-[18px] py-3 text-white transition hover:-translate-y-px"
                type="button"
                onClick={() => void handleSignIn()}
                disabled={busyKey === 'sign-in'}
              >
                Log in
              </button>
              <button
                className="border-none bg-transparent p-0 text-[color:var(--accent)]"
                type="button"
                onClick={() => {
                  setResetEmail(loginEmail)
                  setAuthView('reset')
                }}
              >
                Forgot password?
              </button>
            </div>
          </>
        )}
      </section>
    </section>
  )

  const renderProfileSettingsPage = () => {
    const email = bundle.currentUser?.email ?? 'you@company.com'
    const displayName = `${profileFirstName} ${profileLastName}`.trim() || bundle.currentUser?.fullName || 'You'

    return (
      <section className="settings-profile-page">
        <header className="settings-profile-hero">
          <div className="settings-profile-hero__backdrop" aria-hidden="true" />
          <div className="settings-profile-hero__body">
            <button className="settings-profile-hero__avatar" type="button" onClick={handleChooseAvatar}>
              {profileAvatarUrl ? (
                <img className="workspace-avatar__image" src={profileAvatarUrl} alt="Profile avatar" />
              ) : (
                currentUserInitials
              )}
            </button>
            <div>
              <h2>{displayName}</h2>
              <p>{email}</p>
            </div>
            <div className="settings-profile-hero__actions">
              <span className="settings-profile-hero__role">Developer</span>
            </div>
          </div>
        </header>

        <input
          ref={avatarFileInputRef}
          className="sr-only"
          type="file"
          accept="image/*"
          onChange={(event) => {
            void handleAvatarFileChange(event)
          }}
        />

        <div className="settings-profile-tabs" role="tablist" aria-label="Profile sections">
          <button
            className={profileSettingsTab === 'profile' ? 'is-active' : ''}
            type="button"
            role="tab"
            aria-selected={profileSettingsTab === 'profile'}
            onClick={() => setProfileSettingsTab('profile')}
          >
            Profile
          </button>
          <button
            className={profileSettingsTab === 'notifications' ? 'is-active' : ''}
            type="button"
            role="tab"
            aria-selected={profileSettingsTab === 'notifications'}
            onClick={() => setProfileSettingsTab('notifications')}
          >
            Notifications
          </button>
          <button
            className={profileSettingsTab === 'security' ? 'is-active' : ''}
            type="button"
            role="tab"
            aria-selected={profileSettingsTab === 'security'}
            onClick={() => setProfileSettingsTab('security')}
          >
            Security
          </button>
        </div>

        {profileSettingsTab === 'profile' ? (
          <div className="settings-profile-sections">
            <section className="panel settings-profile-card">
              <h3>Basic Info</h3>
              <div className="settings-profile-grid">
                <label className="field">
                  <span>Display Name</span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(event) => {
                      const parts = event.target.value.trim().split(/\s+/).filter(Boolean)
                      setProfileFirstName(parts[0] ?? '')
                      setProfileLastName(parts.slice(1).join(' '))
                    }}
                  />
                </label>
                <label className="field settings-profile-grid__full">
                  <span>Email</span>
                  <input type="text" value={email} readOnly />
                </label>
              </div>
            </section>
          </div>
        ) : null}

        {profileSettingsTab === 'notifications' ? (
          <section className="panel settings-profile-card">
            <h3>Notifications</h3>
            <label className="settings-toggle-row">
              <span>
                <strong>Email updates</strong>
                <p>Get activity summaries and review updates by email.</p>
              </span>
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={(event) => setNotificationsEnabled(event.target.checked)}
              />
            </label>
          </section>
        ) : null}

        {profileSettingsTab === 'security' ? (
          <div className="settings-profile-sections">
            <section className="panel settings-profile-card">
              <h3>Two-Factor Authentication</h3>
              <label className="settings-toggle-row">
                <span>
                  <strong>Authenticator app</strong>
                  <p>{twoFactorEnabled ? 'Enabled' : 'Not enabled yet'}</p>
                </span>
                <input
                  type="checkbox"
                  checked={twoFactorEnabled}
                  onChange={(event) => setTwoFactorEnabled(event.target.checked)}
                />
              </label>
            </section>

            <section className="panel settings-profile-card">
              <h3>Password</h3>
              <div className="detail-grid">
                {renderPasswordField({
                  id: 'profile',
                  label: 'New password',
                  name: 'profile-new-password',
                  autoComplete: 'new-password',
                  value: profileNewPassword,
                  onChange: setProfileNewPassword,
                })}
                {renderPasswordField({
                  id: 'profile-confirm',
                  label: 'Confirm new password',
                  name: 'profile-confirm-new-password',
                  autoComplete: 'new-password',
                  value: profileConfirmPassword,
                  onChange: setProfileConfirmPassword,
                })}
              </div>
              <div className="card-actions">
                <button
                  className="primary-button"
                  type="button"
                  onClick={() => void handleChangePasswordFromProfile()}
                  disabled={busyKey === 'profile-password'}
                >
                  Update password
                </button>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => void handleSendPasswordReset()}
                  disabled={busyKey === 'request-profile-reset'}
                >
                  Send reset email
                </button>
              </div>
            </section>
          </div>
        ) : null}
      </section>
    )
  }

  const renderWorkspaceSettingsPage = () => (
    <section className="panel settings-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">Workspace settings</p>
          <h2>Manage workspace access</h2>
        </div>
        <button className="secondary-button" type="button" onClick={() => setPageView('repositories')}>
          Back to repositories
        </button>
      </div>

      <div className="settings-sections">
        <section>
          <div className="section-head">
            <div>
              <p className="eyebrow">Workspace</p>
              <h3>Manage current workspace</h3>
            </div>
            <span className="meta-pill">
              {bundle.workspaces.length} workspace{bundle.workspaces.length === 1 ? '' : 's'}
            </span>
          </div>

          {bundle.workspaces.length > 0 ? (
            <label className="field">
              <span>Current workspace</span>
              <select value={currentWorkspace?.id ?? ''} onChange={(event) => setSelectedWorkspaceId(event.target.value)}>
                {bundle.workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="helper-text">Create your first workspace to start inviting people and linking repos.</p>
          )}

          <label className="field">
            <span>New workspace</span>
            <input
              ref={workspaceNameInputRef}
              type="text"
              value={workspaceName}
              placeholder="Ikons client reviews"
              onChange={(event) => setWorkspaceName(event.target.value)}
            />
          </label>

          <div className="card-actions">
            <button
              className="primary-button"
              type="button"
              onClick={() => void handleCreateWorkspace()}
              disabled={busyKey === 'create-workspace'}
            >
              Create workspace
            </button>
          </div>

          {userPendingInvitations.length > 0 ? (
            <div className="stack-list">
              <h3>Pending invites for you</h3>
              {userPendingInvitations.map((invitation) => (
                <button
                  className="secondary-button button-row"
                  type="button"
                  key={invitation.id}
                  onClick={() => void handleAcceptInvitation(invitation.id)}
                  disabled={busyKey === `accept-${invitation.id}`}
                >
                  Accept {invitation.role} invite to workspace
                </button>
              ))}
            </div>
          ) : null}
        </section>

        {currentWorkspace ? (
          <>
            <section>
              <div className="section-head">
                <div>
                  <p className="eyebrow">Members</p>
                  <h3>Invite teammates</h3>
                </div>
                <span className="meta-pill">{workspaceMembers.length}</span>
              </div>

              <label className="field">
                <span>Email</span>
                <input
                  type="email"
                  value={inviteEmail}
                  placeholder="someone@ikonsfreelance.io"
                  onChange={(event) => setInviteEmail(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Role</span>
                <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as MemberRole)}>
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
              </label>

              <button
                className="secondary-button"
                type="button"
                onClick={() => void handleInviteMember()}
                disabled={busyKey === 'invite-member'}
              >
                Invite member
              </button>

              <div className="stack-list">
                {workspaceMembers.map((member) => (
                  <div className="stack-row" key={member.id}>
                    <div>
                      <strong>{member.fullName}</strong>
                      <p>{member.email}</p>
                    </div>
                    <span className="meta-pill">{member.role}</span>
                  </div>
                ))}
                {workspaceInvitations.map((invitation) => (
                  <div className="stack-row" key={invitation.id}>
                    <div>
                      <strong>{invitation.email}</strong>
                      <p>Invited by {invitation.invitedByLabel}</p>
                    </div>
                    <span className="meta-pill">{invitation.status}</span>
                  </div>
                ))}
              </div>
            </section>

            <section>
              <div className="section-head">
                <div>
                  <p className="eyebrow">GitHub</p>
                  <h3>Repository sync</h3>
                </div>
                <span className={`meta-pill ${currentWorkspace.githubConnectedAt ? 'meta-pill--strong' : ''}`}>
                  {currentWorkspace.githubConnectedAt ? 'Connected' : 'Not connected'}
                </span>
              </div>

              <p className="helper-text">
                Connect the workspace to GitHub, then import synced repositories and start cloud previews for review.
              </p>

              <div className="card-actions">
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => void handleConnectGithub()}
                  disabled={busyKey === 'connect-github'}
                >
                  Connect GitHub
                </button>
                <button
                  className="primary-button"
                  type="button"
                  onClick={() => void handleImportRepos()}
                  disabled={busyKey === 'import-repos'}
                >
                  Import repos
                </button>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </section>
  )

  const renderRepositoriesPage = () => (
    <div className="workspace-page">
      <div className="workspace-page__header">
        <div>
          <h1>Repositories</h1>
          <p>
            {workspaceRepos.length} {workspaceRepos.length === 1 ? 'repository' : 'repositories'} in{' '}
            {currentWorkspace?.name ?? 'your workspace'}
          </p>
        </div>
        <div className="workspace-page__actions">
          <button
            className="workspace-cta"
            type="button"
            onClick={() =>
              void (currentWorkspace?.githubConnectedAt ? handleImportRepos() : handleConnectGithub())
            }
            disabled={
              currentWorkspace?.githubConnectedAt
                ? busyKey === 'import-repos'
                : busyKey === 'connect-github'
            }
          >
            {currentWorkspace?.githubConnectedAt ? 'Import repos' : 'Connect repo'}
          </button>
        </div>
      </div>

      <section className="workspace-searchbar panel">
        <input
          type="search"
          value={repoSearch}
          placeholder="Search repositories, branches, or pull requests..."
          onChange={(event) => setRepoSearch(event.target.value)}
        />
      </section>

      {filteredRepos.length === 0 ? (
        <section className="panel workspace-empty">
          <strong>{workspaceRepos.length === 0 ? 'No repositories yet' : 'No matching repositories'}</strong>
          <p>
            {workspaceRepos.length === 0
              ? 'Connect GitHub and import repositories to make them available for review.'
              : 'Try a different search term or clear the filter.'}
          </p>
        </section>
      ) : (
        <section className="repo-grid">
          {filteredRepos.map((repo) => {
            const mapping = repoMappings.find((entry) => entry.repoId === repo.id)
            const repoBranches = bundle.branches.filter((branch) => branch.repoId === repo.id)
            const repoBranchCount = repoBranches.length
            const repoPullRequestCount = bundle.pullRequests.filter(
              (pullRequest) => pullRequest.repoId === repo.id && pullRequest.state === 'open',
            ).length
            const repoRunningCount = bundle.sessions.filter(
              (session) => session.repoId === repo.id && session.status === 'running',
            ).length
            const reviewNeededCount = repoPullRequestCount + repoRunningCount
            const latestBranchChange = [
              ...repoBranches.map((branch) => branch.updatedAt),
              repo.repoUpdatedAt,
            ].sort((left, right) => right.localeCompare(left))[0]
            const repoLanguage = inferRepoLanguage(repo, mapping)

            return (
              <button
                className={`repo-overview-card ${repo.id === selectedRepo?.id ? 'is-selected' : ''}`}
                key={repo.id}
                type="button"
                onClick={() => {
                  setSelectedRepoId(repo.id)
                  setRepoDetailTab('branches')
                  setPageView('repo-detail')
                }}
              >
                <div className="repo-overview-card__header">
                  <div className="repo-overview-card__identity">
                    <span className="repo-overview-card__glyph-tile">
                      <BranchGlyph />
                    </span>
                    <div>
                      <strong>{repo.name}</strong>
                      <div className="repo-overview-card__subline">
                        <span className="repo-language-dot" aria-hidden="true" />
                        <span>{repoLanguage}</span>
                      </div>
                    </div>
                  </div>
                  {reviewNeededCount > 0 ? (
                    <span className="repo-alert-pill">
                      <EyeGlyph />
                      {reviewNeededCount} to review
                    </span>
                  ) : null}
                </div>

                <div className="repo-overview-card__meta">
                  <span className="repo-overview-card__meta-item">
                    <BranchGlyph />
                    {repoBranchCount} {repoBranchCount === 1 ? 'branch' : 'branches'}
                  </span>
                  <span className="repo-overview-card__meta-item">
                    <PullRequestGlyph />
                    {repoPullRequestCount} open {repoPullRequestCount === 1 ? 'PR' : 'PRs'}
                  </span>
                  <span className="repo-overview-card__meta-item">
                    <ClockGlyph />
                    {formatRelativeTime(latestBranchChange)}
                  </span>
                </div>
              </button>
            )
          })}
        </section>
      )}
    </div>
  )

  const renderRepositoryDetailPage = () => {
    if (!selectedRepo) {
      return (
        <div className="workspace-page">
          <section className="panel workspace-empty">
            <strong>Select a repository</strong>
            <p>Open a repository from the list to review branches and start previews.</p>
          </section>
        </div>
      )
    }

    const repoSyncedBranches = bundle.branches.filter((branch) => branch.repoId === selectedRepo.id)
    const repoPullRequests = bundle.pullRequests.filter((pullRequest) => pullRequest.repoId === selectedRepo.id)
    const repoChecks = bundle.checks.filter((check) => check.repoId === selectedRepo.id)
    const repoOpenPullRequests = repoPullRequests.filter((pullRequest) => pullRequest.state === 'open')
    const repoFailingChecks = repoChecks.filter((check) => check.conclusion === 'failure')
    const repoLanguage = inferRepoLanguage(selectedRepo, selectedMapping)
    const repoLatestChange = selectedRepo.repoUpdatedAt
    const repoReviewNeededCount =
      repoOpenPullRequests.length +
      repoFailingChecks.length +
      bundle.comments.filter((comment) => comment.repoId === selectedRepo.id).length
    const repoBranchRows = repoBranchOptions.map((branchName) => {
      const syncedBranch = repoSyncedBranches.find((branch) => branch.name === branchName)
      const pullRequests = repoOpenPullRequests.filter((pullRequest) => pullRequest.headBranch === branchName)
      const failingChecks = repoFailingChecks.filter((check) => check.branchName === branchName)
      const sessions = repoSessions.filter((session) => session.branch === branchName)
      const comments = bundle.comments.filter(
        (comment) => comment.repoId === selectedRepo.id && comment.branch === branchName,
      )
      const updatedAt = syncedBranch?.updatedAt ?? selectedRepo.repoUpdatedAt
      const leadPullRequest = pullRequests[0]
      const leadSession = sessions[0]
      const needsReview = pullRequests.length > 0 || failingChecks.length > 0 || comments.length > 0
      const detailParts = [
        leadPullRequest?.author ?? leadSession?.createdByLabel ?? 'Workspace',
        leadPullRequest?.title ??
          (failingChecks.length > 0
            ? `${failingChecks.length} failing ${failingChecks.length === 1 ? 'check' : 'checks'}`
            : selectedRepo.defaultBranch === branchName
              ? 'default branch'
              : 'synced branch'),
        formatRelativeTime(updatedAt),
      ]

      return {
        name: branchName,
        isDefault: selectedRepo.defaultBranch === branchName,
        needsReview,
        updatedAt,
        detail: detailParts.join(' · '),
      }
    })
    const branchRowsNeedingReview = repoBranchRows.filter((branch) => branch.needsReview)
    const branchRowsWithoutReview = repoBranchRows.filter((branch) => !branch.needsReview)

    const renderBranchRow = (branch: (typeof repoBranchRows)[number]) => {
      const isPreviewBranch = currentRepoPreview?.branch === branch.name
      const isStartingThisBranch = busyKey === `start-${selectedRepo.id}-${branch.name}`
      const isStoppingPreview = busyKey === `stop-${selectedRepo.id}`

      return (
        <article className={`repo-branch-row ${branch.needsReview ? 'is-review-needed' : ''}`} key={branch.name}>
          <span className={`repo-branch-row__icon ${branch.needsReview ? 'is-review-needed' : ''}`}>
            <BranchGlyph />
          </span>
          <div className="repo-branch-row__copy">
            <div className="repo-branch-row__title">
              <strong>{branch.name}</strong>
              {branch.isDefault ? <span className="repo-default-pill">default</span> : null}
              {branch.needsReview ? (
                <span className="repo-alert-pill repo-alert-pill--compact">
                  <EyeGlyph />
                  needs review
                </span>
              ) : null}
            </div>
            <p>{branch.detail}</p>
          </div>
          {isPreviewBranch && currentRepoPreview ? (
            <div className="repo-branch-row__actions">
              <button
                className="live-preview-link"
                type="button"
                onClick={() => void openExternalUrl(currentRepoPreview.url)}
              >
                localhost:{currentRepoPreview.port}
                <ExternalLinkGlyph />
              </button>
              <button
                className={`stop-preview-button ${isStoppingPreview ? 'is-loading' : ''}`}
                type="button"
                onClick={() => void handleStopReview()}
                disabled={isStoppingPreview}
                aria-label={isStoppingPreview ? 'Stopping preview' : 'Stop preview'}
                title={isStoppingPreview ? 'Stopping preview' : 'Stop preview'}
              >
                {isStoppingPreview ? <SpinnerGlyph /> : <CloseGlyph />}
              </button>
            </div>
          ) : (
            <button
              className={`start-preview-button ${isPreviewBranch ? 'is-live' : ''}`}
              type="button"
              onClick={() => void handleStartReview(branch.name)}
              disabled={isStartingThisBranch}
            >
              <PlayGlyph />
              {isStartingThisBranch ? 'Starting...' : 'Start Preview'}
            </button>
          )}
        </article>
      )
    }

    return (
      <div className="workspace-page repo-detail-page">
        <button className="repo-detail-back" type="button" onClick={() => setPageView('repositories')}>
          <span aria-hidden="true">←</span>
          Back to repositories
        </button>

        <section className="repo-detail-hero">
          <span className="repo-detail-hero__icon">
            <BranchGlyph />
          </span>
          <div>
            <h1>{selectedRepo.name}</h1>
          </div>
        </section>

        <div className="repo-detail-meta-strip">
          {repoLanguage ? (
            <span className="repo-detail-meta-strip__item">
              <span className="repo-language-dot" aria-hidden="true" />
              {repoLanguage}
            </span>
          ) : null}
          <span className="repo-detail-meta-strip__item">
            <ClockGlyph />
            Updated {repoLatestChange ? formatRelativeTime(repoLatestChange) : 'recently'}
          </span>
          {repoReviewNeededCount > 0 ? (
            <span className="repo-alert-pill">
              <EyeGlyph />
              {repoReviewNeededCount} {repoReviewNeededCount === 1 ? 'item' : 'items'} need review
            </span>
          ) : null}
        </div>

        <div className="repo-detail-tabs repo-detail-tabs--large">
          <button
            className={`repo-detail-tab ${repoDetailTab === 'branches' ? 'is-active' : ''}`}
            type="button"
            onClick={() => setRepoDetailTab('branches')}
          >
            <BranchGlyph />
            Branches
          </button>
          <button
            className={`repo-detail-tab ${repoDetailTab === 'pull-requests' ? 'is-active' : ''}`}
            type="button"
            onClick={() => setRepoDetailTab('pull-requests')}
          >
            <PullRequestGlyph />
            Pull Requests
            {repoOpenPullRequests.length > 0 ? <span>{repoOpenPullRequests.length}</span> : null}
          </button>
          <button className="secondary-button repo-env-trigger" type="button" onClick={() => setIsRepoEnvModalOpen(true)}>
            Env vars
          </button>
        </div>

        {repoDetailTab === 'branches' ? (
          <section className="repo-branch-sections">
            {branchRowsNeedingReview.length > 0 ? (
              <div className="repo-branch-section">
                <h2>
                  <EyeGlyph />
                  Needs Review
                </h2>
                <div className="repo-branch-list">{branchRowsNeedingReview.map(renderBranchRow)}</div>
              </div>
            ) : null}

            <div className="repo-branch-section">
              <h2>All Branches</h2>
              <div className="repo-branch-list">
                {branchRowsWithoutReview.length === 0 ? (
                  <div className="empty-state">
                    <strong>No other branches</strong>
                    <p>Branches needing review are listed above.</p>
                  </div>
                ) : (
                  branchRowsWithoutReview.map(renderBranchRow)
                )}
              </div>
            </div>

          </section>
        ) : null}

        {repoDetailTab === 'pull-requests' ? (
          <section className="repo-branch-section">
            <h2>Open Pull Requests</h2>
            {repoOpenPullRequests.length === 0 ? (
              <div className="empty-state">
                <strong>No open pull requests</strong>
                <p>When GitHub sync finds open PRs for this repo, they will appear here.</p>
              </div>
            ) : (
              <div className="repo-branch-list">
                {repoOpenPullRequests.map((pullRequest) => (
                  <a
                    className="repo-branch-row repo-branch-row--link"
                    href={pullRequest.url}
                    key={pullRequest.id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span className="repo-branch-row__icon is-review-needed">
                      <PullRequestGlyph />
                    </span>
                    <div className="repo-branch-row__copy">
                      <div className="repo-branch-row__title">
                        <strong>#{pullRequest.number} {pullRequest.title}</strong>
                        <span className="repo-alert-pill repo-alert-pill--compact">
                          <EyeGlyph />
                          needs review
                        </span>
                      </div>
                      <p>
                        {pullRequest.author} · {pullRequest.headBranch} into {pullRequest.baseBranch} ·{' '}
                        {formatRelativeTime(pullRequest.updatedAt)}
                      </p>
                    </div>
                  </a>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {isRepoEnvModalOpen ? (
          <div className="repo-env-modal__backdrop" onClick={() => setIsRepoEnvModalOpen(false)}>
            <section className="panel repo-env-modal" onClick={(event) => event.stopPropagation()}>
              <div className="section-head">
                <div>
                  <p className="eyebrow">Preview environment</p>
                  <h2>Repository env vars</h2>
                </div>
                <button className="icon-button" type="button" onClick={() => setIsRepoEnvModalOpen(false)} aria-label="Close env vars">
                  ×
                </button>
              </div>
              <label className="field">
                <span>`.env.local` content for this repo</span>
                <textarea
                  value={repoEnvDraft}
                  onChange={(event) => setRepoEnvDraft(event.target.value)}
                  placeholder="NEXT_PUBLIC_API_URL=https://...\nAPI_KEY=..."
                  rows={10}
                />
              </label>
              <div className="card-actions">
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setRepoEnvDraft(selectedMapping?.repoEnvVars ?? '')}
                  disabled={busyKey === `save-env-${selectedRepo.id}`}
                >
                  Reset
                </button>
                <button
                  className="primary-button"
                  type="button"
                  onClick={() => void handleSaveRepoEnvVars(selectedRepo.id)}
                  disabled={busyKey === `save-env-${selectedRepo.id}` || !selectedMapping}
                >
                  {busyKey === `save-env-${selectedRepo.id}` ? 'Saving...' : 'Save env vars'}
                </button>
              </div>
              {!selectedMapping ? (
                <p className="warning-text">Map or prepare a local repo first, then save env vars for this repo.</p>
              ) : null}
            </section>
          </div>
        ) : null}

      </div>
    )
  }

  const renderNeedsReviewPage = () => (
    <div className="workspace-page">
      <div className="workspace-page__header">
        <div>
          <h1>Needs Review</h1>
          <p>Branches and repositories that need attention first.</p>
        </div>
      </div>

      {reposNeedingReview.length === 0 ? (
        <section className="panel workspace-empty">
          <strong>Nothing needs attention right now</strong>
          <p>When pull requests, failing checks, live sessions, or comments show up, they will surface here.</p>
        </section>
      ) : (
        <section className="review-list">
          {reposNeedingReview.map((item) => (
            <article className="panel review-list-card" key={item.repo.id}>
              <div className="section-head">
                <div>
                  <p className="eyebrow">Repository</p>
                  <h2>{item.repo.fullName}</h2>
                </div>
                <span className="meta-pill meta-pill--strong">{item.score} priority</span>
              </div>

              <div className="repo-overview-card__meta">
                {item.failingChecks > 0 ? <span>{item.failingChecks} failing checks</span> : null}
                {item.openPullRequests > 0 ? <span>{item.openPullRequests} open PRs</span> : null}
                {item.liveSessions > 0 ? <span>{item.liveSessions} live sessions</span> : null}
                {item.commentCount > 0 ? <span>{item.commentCount} comments</span> : null}
              </div>

              <div className="review-list-card__footer">
                <span>Updated {formatRelativeTime(item.latestActivity)}</span>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => {
                    setSelectedRepoId(item.repo.id)
                    setRepoDetailTab('branches')
                    setPageView('repo-detail')
                  }}
                >
                  Open repository
                </button>
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  )

  const renderAllBranchesPage = () => {
    const query = allBranchesSearch.trim().toLowerCase()
    const filteredRows = allBranchesRows.filter((row) => {
      const passesReview = !allBranchesNeedsReviewOnly || row.openPrCount > 0 || row.liveSessionCount > 0
      if (!passesReview) {
        return false
      }
      if (!query) {
        return true
      }
      return `${row.repoName} ${row.repoFullName} ${row.branchName}`.toLowerCase().includes(query)
    })
    const grouped = new Map<string, typeof filteredRows>()
    for (const row of filteredRows) {
      const list = grouped.get(row.repoId) ?? []
      list.push(row)
      grouped.set(row.repoId, list)
    }

    return (
      <div className="workspace-page all-branches-page">
        <div className="workspace-page__header">
          <div>
            <h1>All Branches</h1>
            <p>
              {filteredRows.length} {filteredRows.length === 1 ? 'branch' : 'branches'} across {grouped.size}{' '}
              {grouped.size === 1 ? 'repository' : 'repositories'}
            </p>
          </div>
        </div>

        <section className="all-branches-toolbar">
          <input
            type="search"
            value={allBranchesSearch}
            placeholder="Search branches or repos..."
            onChange={(event) => setAllBranchesSearch(event.target.value)}
          />
          <button
            className={`secondary-button ${allBranchesNeedsReviewOnly ? 'is-active' : ''}`}
            type="button"
            onClick={() => setAllBranchesNeedsReviewOnly((current) => !current)}
          >
            Needs Review
          </button>
        </section>

        {filteredRows.length === 0 ? (
          <section className="panel workspace-empty">
            <strong>No branches found</strong>
            <p>Try adjusting the search or filter.</p>
          </section>
        ) : (
          <section className="all-branches-groups">
            {Array.from(grouped.entries()).map(([repoId, rows]) => {
              const repo = workspaceRepos.find((item) => item.id === repoId)
              return (
                <article className="all-branches-group" key={repoId}>
                  <h2>{repo?.name ?? rows[0]?.repoName ?? 'Repository'}</h2>
                  <div className="all-branches-group__list">
                    {rows.map((branch) => {
                      const isPreviewBranch =
                        activePreview?.repoId === branch.repoId && activePreview?.branch === branch.branchName
                      const isStartingThisBranch = busyKey === `start-${branch.repoId}-${branch.branchName}`
                      const isStoppingPreview = busyKey === `stop-${branch.repoId}`
                      const needsReview = branch.openPrCount > 0 || branch.liveSessionCount > 0

                      return (
                        <article
                          className={`all-branches-row ${needsReview ? 'is-review-needed' : ''}`}
                          key={`${branch.repoId}-${branch.branchName}`}
                        >
                          <div className="all-branches-row__main">
                            <div className="all-branches-row__title">
                              <strong>{branch.branchName}</strong>
                              {branch.isDefault ? <span className="repo-default-pill">default</span> : null}
                              {needsReview ? <span className="repo-alert-pill repo-alert-pill--compact">needs review</span> : null}
                            </div>
                            <p>
                              {branch.repoName} · {branch.lastCommitSha.slice(0, 7)} · {formatRelativeTime(branch.updatedAt)}
                            </p>
                          </div>
                          {isPreviewBranch && activePreview ? (
                            <div className="repo-branch-row__actions">
                              <button
                                className="live-preview-link"
                                type="button"
                                onClick={() => void openExternalUrl(activePreview.url)}
                              >
                                localhost:{activePreview.port}
                                <ExternalLinkGlyph />
                              </button>
                              <button
                                className={`stop-preview-button ${isStoppingPreview ? 'is-loading' : ''}`}
                                type="button"
                                onClick={() => void handleStopReview()}
                                disabled={isStoppingPreview}
                                aria-label={isStoppingPreview ? 'Stopping preview' : 'Stop preview'}
                                title={isStoppingPreview ? 'Stopping preview' : 'Stop preview'}
                              >
                                {isStoppingPreview ? <SpinnerGlyph /> : <CloseGlyph />}
                              </button>
                            </div>
                          ) : (
                            <button
                              className="start-preview-button"
                              type="button"
                              onClick={() => void handleStartReviewForRepo(branch.repoId, branch.branchName)}
                              disabled={isStartingThisBranch}
                            >
                              <PlayGlyph />
                              {isStartingThisBranch ? 'Starting...' : 'Start Preview'}
                            </button>
                          )}
                        </article>
                      )
                    })}
                  </div>
                </article>
              )
            })}
          </section>
        )}
      </div>
    )
  }

  const renderDashboardPage = () => (
    <div className="workspace-page dashboard-page">
      <div className="workspace-page__header dashboard-page__header">
        <div>
          <h1>{currentWorkspace?.name ?? 'Workspace'}</h1>
          <p>
            {dashboardTeamCount} {dashboardTeamCount === 1 ? 'member' : 'members'} · {workspaceRepos.length}{' '}
            {workspaceRepos.length === 1 ? 'repository' : 'repositories'}
          </p>
        </div>
      </div>

      <section className="dashboard-metric-grid">
        <article className="panel dashboard-metric-card">
          <strong>{workspaceRepos.length}</strong>
          <span>Repositories</span>
        </article>
        <article className="panel dashboard-metric-card">
          <strong>{dashboardOpenPrCount}</strong>
          <span>Open PRs</span>
        </article>
        <article className="panel dashboard-metric-card">
          <strong>{dashboardNeedsReviewCount}</strong>
          <span>Needs Review</span>
        </article>
        <article className="panel dashboard-metric-card">
          <strong>{dashboardTeamCount}</strong>
          <span>Team Members</span>
        </article>
      </section>

      <section className="dashboard-columns">
        <article className="panel dashboard-list-card">
          <div className="section-head">
            <h2>Needs Attention</h2>
            <button className="linkish-button" type="button" onClick={() => setPageView('needs-review')}>
              View all →
            </button>
          </div>
          {dashboardNeedsAttentionRows.length === 0 ? (
            <p className="helper-text">No urgent branch items right now.</p>
          ) : (
            <div className="dashboard-list">
              {dashboardNeedsAttentionRows.map((item) => (
                <button
                  className="dashboard-list-row"
                  key={`${item.repoId}-${item.branchName}-attention`}
                  type="button"
                  onClick={() => {
                    setSelectedRepoId(item.repoId)
                    setRepoDetailTab('branches')
                    setPageView('repo-detail')
                  }}
                >
                  <div>
                    <strong>{item.branchName}</strong>
                    <p>{item.repoName}</p>
                  </div>
                  <span className="repo-alert-pill repo-alert-pill--compact">
                    {item.openPrCount > 0 ? `${item.openPrCount} PR` : `${item.liveSessionCount} live`}
                  </span>
                </button>
              ))}
            </div>
          )}
        </article>

        <article className="panel dashboard-list-card">
          <div className="section-head">
            <h2>Recent Commits</h2>
            <button className="linkish-button" type="button" onClick={() => setPageView('all-branches')}>
              All branches →
            </button>
          </div>
          {dashboardRecentCommits.length === 0 ? (
            <p className="helper-text">No recent commits yet.</p>
          ) : (
            <div className="dashboard-list">
              {dashboardRecentCommits.map((item) => (
                <button
                  className="dashboard-list-row"
                  key={`${item.repoId}-${item.branchName}-recent`}
                  type="button"
                  onClick={() => {
                    setSelectedRepoId(item.repoId)
                    setRepoDetailTab('branches')
                    setPageView('repo-detail')
                  }}
                >
                  <div>
                    <strong>{item.lastCommitSha.slice(0, 7)} committed to {item.branchName}</strong>
                    <p>{item.lastCommitMessage ?? item.repoName}</p>
                  </div>
                  <span>{formatRelativeTime(item.updatedAt)}</span>
                </button>
              ))}
            </div>
          )}
        </article>
      </section>

      <section className="panel dashboard-repos-card">
        <div className="section-head">
          <h2>Repositories</h2>
          <button className="linkish-button" type="button" onClick={() => setPageView('repositories')}>
            View all →
          </button>
        </div>
        {workspaceRepos.length === 0 ? (
          <p className="helper-text">No repositories imported yet.</p>
        ) : (
          <div className="dashboard-repo-table">
            {workspaceRepos.map((repo) => {
              const repoBranchCount = bundle.branches.filter((branch) => branch.repoId === repo.id).length
              const repoPrCount = bundle.pullRequests.filter(
                (pullRequest) => pullRequest.repoId === repo.id && pullRequest.state === 'open',
              ).length
              return (
                <button
                  className="dashboard-repo-row"
                  key={repo.id}
                  type="button"
                  onClick={() => {
                    setSelectedRepoId(repo.id)
                    setRepoDetailTab('branches')
                    setPageView('repo-detail')
                  }}
                >
                  <div className="dashboard-repo-row__name">
                    <span className="repo-language-dot" aria-hidden="true" />
                    <div>
                      <strong>{repo.name}</strong>
                      <p>{repo.fullName}</p>
                    </div>
                  </div>
                  <div className="dashboard-repo-row__stats">
                    <span>{repoBranchCount} branches</span>
                    <span>{repoPrCount} PRs</span>
                    {repoPrCount > 0 ? <span className="repo-alert-pill repo-alert-pill--compact">{repoPrCount} review</span> : null}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )

  const renderWorkspaceContent = () => {
    if (pageView === 'profile-settings') {
      return renderProfileSettingsPage()
    }

    if (pageView === 'dashboard') {
      return renderDashboardPage()
    }

    if (pageView === 'workspace-settings') {
      return renderWorkspaceSettingsPage()
    }

    if (pageView === 'needs-review') {
      return renderNeedsReviewPage()
    }

    if (pageView === 'all-branches') {
      return renderAllBranchesPage()
    }

    if (pageView === 'repo-detail') {
      return renderRepositoryDetailPage()
    }

    return renderRepositoriesPage()
  }

  const navItems: Array<{ id: WorkspacePage; label: string; count?: number }> = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'repositories', label: 'Repositories', count: workspaceRepos.length },
    { id: 'needs-review', label: 'Needs Review', count: reposNeedingReview.length || undefined },
    { id: 'all-branches', label: 'All Branches', count: allBranchesRows.length || undefined },
  ]

  return (
    <main
      className={
        showAuthLanding
          ? 'min-h-svh overflow-hidden p-6 max-[860px]:overflow-auto max-[860px]:p-4'
          : 'workspace-shell'
      }
    >
      {showAuthLanding ? (
        renderAuthGate()
      ) : (
        <>
          <aside className="workspace-shell__sidebar" ref={topbarRef}>
            <div className="workspace-shell__sidebar-top">
              <div className="workspace-menu workspace-menu--sidebar">
                <button
                  className="sidebar-workspace-button"
                  type="button"
                  onClick={() => setTopbarMenu((current) => (current === 'workspace' ? null : 'workspace'))}
                >
                  <LumaLogo className="sidebar-workspace-button__mark" />
                  <span className="sidebar-workspace-button__copy">
                    <strong>{currentWorkspace?.name ?? 'No workspace yet'}</strong>
                    <span>
                      {workspaceMembers.length || 0} {workspaceMembers.length === 1 ? 'member' : 'members'}
                    </span>
                  </span>
                </button>

                {topbarMenu === 'workspace' ? (
                  <div className="workspace-popover workspace-popover--sidebar">
                    {bundle.workspaces.length > 0 ? (
                      <label className="field">
                        <span>Current workspace</span>
                        <select value={currentWorkspace?.id ?? ''} onChange={(event) => setSelectedWorkspaceId(event.target.value)}>
                          {bundle.workspaces.map((workspace) => (
                            <option key={workspace.id} value={workspace.id}>
                              {workspace.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    <button className="workspace-popover__action" type="button" onClick={() => handleOpenWorkspaceSettings(true)}>
                      Add new workspace
                    </button>
                    <button className="workspace-popover__action" type="button" onClick={() => handleOpenWorkspaceSettings(false)}>
                      Workspace settings
                    </button>
                  </div>
                ) : null}
              </div>

              <nav className="workspace-shell__nav" aria-label="Workspace sections">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    className={`workspace-shell__nav-item ${
                      pageView === item.id || (item.id === 'repositories' && pageView === 'repo-detail') ? 'is-active' : ''
                    }`}
                    type="button"
                    onClick={() => {
                      setTopbarMenu(null)
                      setPageView(item.id)
                    }}
                  >
                    <span className="workspace-shell__nav-icon" aria-hidden="true" />
                    <span>{item.label}</span>
                    {item.count ? <span className="workspace-shell__nav-count">{item.count}</span> : null}
                  </button>
                ))}
              </nav>
            </div>

            <div className="workspace-shell__sidebar-footer">
              <div className="sidebar-footer-panel">
                <div className="sidebar-team">
                  <span className="sidebar-team__label">Team</span>
                  <div className="sidebar-team__avatars">
                    {(workspaceMembers.length > 0 ? workspaceMembers : []).map((member) => (
                      <span className="sidebar-team__avatar" key={member.id} title={member.fullName}>
                        {member.avatarUrl ? (
                          <img className="workspace-avatar__image" src={member.avatarUrl} alt={`${member.fullName} avatar`} />
                        ) : (
                          getInitials(member.fullName)
                        )}
                      </span>
                    ))}
                  </div>
                </div>

                <button className="sidebar-user-row" type="button" onClick={() => setPageView('profile-settings')}>
                  <span className="sidebar-user-row__avatar">
                    {bundle.currentUser?.avatarUrl ? (
                      <img className="workspace-avatar__image" src={bundle.currentUser.avatarUrl} alt="Profile avatar" />
                    ) : (
                      currentUserInitials
                    )}
                  </span>
                  <span className="sidebar-user-row__meta">
                    <strong>{bundle.currentUser?.fullName ?? 'You'}</strong>
                    <span>{bundle.currentUser?.email ?? ''}</span>
                  </span>
                </button>
              </div>
            </div>
          </aside>

          <section className="workspace-shell__main">{renderWorkspaceContent()}</section>
        </>
      )}
    </main>
  )
}
