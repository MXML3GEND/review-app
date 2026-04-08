import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { Buffer } from 'node:buffer'
import { createPrivateKey, createSign } from 'node:crypto'

type Env = {
  SUPABASE_URL: string
  SUPABASE_SERVICE_ROLE_KEY: string
  WORKSPACE_SCHEMA: string
  GITHUB_APP_ID: string
  GITHUB_APP_PRIVATE_KEY: string
}

type SyncRequest = {
  workspaceId?: string
}

type InstallationRow = {
  workspace_id: string
  installation_id: string
}

type GitHubRepo = {
  id: number
  name: string
  full_name: string
  default_branch: string
  language: string | null
  clone_url: string
  ssh_url: string
  pushed_at?: string | null
  updated_at?: string | null
  owner: {
    login: string
  }
}

type GitHubRepoPage = {
  repositories?: GitHubRepo[]
}

type GitHubBranch = {
  name: string
  commit?: {
    sha?: string
  }
}

type GitHubCommit = {
  commit?: {
    message?: string
    committer?: {
      date?: string
    }
    author?: {
      date?: string
    }
  }
}

type GitHubCommitDetails = {
  timestamp: string | null
  message: string | null
}

const DEFAULT_SCHEMA = 'review_workspace'
const GITHUB_API_BASE = 'https://api.github.com'
const GITHUB_API_VERSION = '2022-11-28'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const workspaceSchema = (supabase: SupabaseClient, schemaName: string) => supabase.schema(schemaName as never)

const safeEnvGet = (name: string) => {
  try {
    return Deno.env.get(name)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown env read failure.'
    throw new Error(`Failed to read env ${name}: ${message}`)
  }
}

const decodeBase64Secret = (value: string) => {
  let normalized = value.trim().replace(/\s+/g, '')

  if (
    (normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))
  ) {
    normalized = normalized.slice(1, -1)
  }

  return Buffer.from(normalized, 'base64').toString('utf8')
}

const getEnv = (): Env => {
  const SUPABASE_URL = safeEnvGet('SUPABASE_URL')
  const SUPABASE_SERVICE_ROLE_KEY = safeEnvGet('SUPABASE_SERVICE_ROLE_KEY')
  const WORKSPACE_SCHEMA = safeEnvGet('WORKSPACE_SCHEMA') ?? DEFAULT_SCHEMA
  const GITHUB_APP_ID = safeEnvGet('GITHUB_APP_ID')
  const GITHUB_APP_PRIVATE_KEY_BASE64 = safeEnvGet('GITHUB_APP_PRIVATE_KEY_BASE64')
  const GITHUB_APP_PRIVATE_KEY = GITHUB_APP_PRIVATE_KEY_BASE64
    ? decodeBase64Secret(GITHUB_APP_PRIVATE_KEY_BASE64)
    : safeEnvGet('GITHUB_APP_PRIVATE_KEY')

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing Supabase service role configuration.')
  }

  if (!GITHUB_APP_ID || !GITHUB_APP_PRIVATE_KEY) {
    throw new Error(
      'Missing GitHub App credentials. Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY_BASE64.',
    )
  }

  return {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    WORKSPACE_SCHEMA,
    GITHUB_APP_ID,
    GITHUB_APP_PRIVATE_KEY,
  }
}

const createJsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  })

const parsePem = (value: string) => {
  let normalized = value.trim().replace(/\r\n/g, '\n').replace(/\\n/g, '\n')

  if (
    (normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))
  ) {
    normalized = normalized.slice(1, -1)
  }

  return normalized.trim()
}

const describePem = (value: string) => {
  const trimmed = value.trim()
  const normalized = parsePem(value)

  return {
    rawLength: trimmed.length,
    normalizedLength: normalized.length,
    hasLiteralNewlines: normalized.includes('\n'),
    hasEscapedNewlines: trimmed.includes('\\n'),
    beginsWithPemHeader: normalized.startsWith('-----BEGIN '),
    hasRsaHeader: normalized.includes('-----BEGIN RSA PRIVATE KEY-----'),
    hasPkcs8Header: normalized.includes('-----BEGIN PRIVATE KEY-----'),
    endsWithPemFooter: normalized.includes('-----END'),
  }
}

const base64UrlEncode = (input: Uint8Array | string) => {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

const createAppJwt = async (appId: string, privateKeyPem: string) => {
  const now = Math.floor(Date.now() / 1000)
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: now - 60,
      exp: now + 9 * 60,
      iss: appId,
    }),
  )
  const signingInput = `${header}.${payload}`
  let signature: Uint8Array

  try {
    const signer = createSign('RSA-SHA256')
    signer.update(signingInput)
    signer.end()
    signature = new Uint8Array(signer.sign(createPrivateKey(parsePem(privateKeyPem))))
  } catch (error) {
    const diagnostics = describePem(privateKeyPem)
    const message = error instanceof Error ? error.message : 'Unknown PEM parse error.'
    throw new Error(
      `GitHub private key parse failed: ${message}. Diagnostics: ${JSON.stringify(diagnostics)}`,
    )
  }

  return `${signingInput}.${base64UrlEncode(signature)}`
}

const githubHeaders = (token: string) => ({
  Accept: 'application/vnd.github+json',
  Authorization: `Bearer ${token}`,
  'X-GitHub-Api-Version': GITHUB_API_VERSION,
  'User-Agent': 'review-app-sync',
})

const createInstallationAccessToken = async (
  appJwt: string,
  installationId: string,
) => {
  const response = await fetch(
    `${GITHUB_API_BASE}/app/installations/${installationId}/access_tokens`,
    {
      method: 'POST',
      headers: githubHeaders(appJwt),
    },
  )

  if (!response.ok) {
    throw new Error(`GitHub installation token request failed with ${response.status}.`)
  }

  const payload = (await response.json()) as { token?: string }
  if (!payload.token) {
    throw new Error('GitHub did not return an installation token.')
  }

  return payload.token
}

const listInstallationRepositories = async (installationToken: string) => {
  const repositories: GitHubRepo[] = []

  for (let page = 1; page <= 10; page += 1) {
    const response = await fetch(
      `${GITHUB_API_BASE}/installation/repositories?per_page=100&page=${page}`,
      {
        headers: githubHeaders(installationToken),
      },
    )

    if (!response.ok) {
      throw new Error(`GitHub repository sync failed with ${response.status}.`)
    }

    const payload = (await response.json()) as GitHubRepoPage
    const pageRepos = payload.repositories ?? []
    repositories.push(...pageRepos)

    if (pageRepos.length < 100) {
      break
    }
  }

  return repositories
}

const listRepositoryBranches = async (installationToken: string, fullName: string) => {
  const branches: GitHubBranch[] = []
  const [owner, repo] = fullName.split('/')
  if (!owner || !repo) {
    return branches
  }

  for (let page = 1; page <= 10; page += 1) {
    const response = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100&page=${page}`,
      {
        headers: githubHeaders(installationToken),
      },
    )

    if (!response.ok) {
      throw new Error(`GitHub branch sync failed for ${fullName} with ${response.status}.`)
    }

    const payload = (await response.json()) as GitHubBranch[]
    const pageBranches = Array.isArray(payload) ? payload : []
    branches.push(...pageBranches)

    if (pageBranches.length < 100) {
      break
    }
  }

  return branches
}

const fetchCommitDetails = async (
  installationToken: string,
  fullName: string,
  sha: string,
): Promise<GitHubCommitDetails> => {
  const [owner, repo] = fullName.split('/')
  if (!owner || !repo || !sha) {
    return { timestamp: null, message: null }
  }

  const response = await fetch(
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`,
    {
      headers: githubHeaders(installationToken),
    },
  )

  if (!response.ok) {
    return { timestamp: null, message: null }
  }

  const payload = (await response.json()) as GitHubCommit
  const timestamp = payload.commit?.committer?.date ?? payload.commit?.author?.date ?? null
  const firstLineMessage = payload.commit?.message?.split('\n')[0]?.trim() ?? null
  return { timestamp, message: firstLineMessage || null }
}

const ensureWorkspaceAdmin = async (
  supabase: SupabaseClient,
  schemaName: string,
  workspaceId: string,
  userId: string,
) => {
  const { data, error } = await workspaceSchema(supabase, schemaName)
    .from('workspace_members')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .in('role', ['owner', 'admin'])
    .maybeSingle()

  if (error) {
    throw error
  }

  if (!data) {
    throw new Error('You must be a workspace admin to sync GitHub repos.')
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  let step = 'init'

  try {
    step = 'check-method'
    if (request.method !== 'POST') {
      return createJsonResponse({ ok: false, error: 'Method not allowed.' }, 405)
    }

    step = 'read-auth-header'
    const authHeader = request.headers.get('authorization')
    if (!authHeader) {
      return createJsonResponse({ ok: false, error: 'Missing authorization header.' }, 401)
    }

    step = 'load-env'
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, WORKSPACE_SCHEMA, GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY } =
      getEnv()
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    step = 'auth-user'
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(jwt)

    if (authError || !user) {
      return createJsonResponse({ ok: false, error: 'Could not authenticate workspace member.' }, 401)
    }

    step = 'read-body'
    const { workspaceId } = (await request.json()) as SyncRequest
    if (!workspaceId) {
      return createJsonResponse({ ok: false, error: 'workspaceId is required.' }, 400)
    }

    step = 'ensure-admin'
    await ensureWorkspaceAdmin(supabase, WORKSPACE_SCHEMA, workspaceId, user.id)

    step = 'load-installations'
    const { data: installations, error: installationError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
      .from('github_installations')
      .select('workspace_id, installation_id')
      .eq('workspace_id', workspaceId)

    if (installationError) {
      throw installationError
    }

    const linkedInstallations = (installations ?? []) as InstallationRow[]
    if (linkedInstallations.length === 0) {
      return createJsonResponse({
        ok: true,
        workspaceId,
        syncedRepoCount: 0,
        repos: [],
        message: 'GitHub is not connected for this workspace yet.',
      })
    }

    step = 'create-app-jwt'
    const appJwt = await createAppJwt(GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY)
    const reposByInstallationId = new Map<string, GitHubRepo[]>()
    const commitDetailsByRepoAndSha = new Map<string, GitHubCommitDetails>()
    const syncedRows: Array<{
      workspace_id: string
      installation_id: string
      github_repo_id: string
      owner: string
      name: string
      full_name: string
      default_branch: string
      clone_url: string
      primary_language: string | null
      synced_at: string
      repo_updated_at: string
    }> = []

    for (const installation of linkedInstallations) {
      step = `create-installation-token:${installation.installation_id}`
      const installationToken = await createInstallationAccessToken(appJwt, installation.installation_id)
      step = `list-installation-repositories:${installation.installation_id}`
      const repositories = await listInstallationRepositories(installationToken)
      reposByInstallationId.set(installation.installation_id, repositories)
      const syncedAt = new Date().toISOString()

      for (const repo of repositories) {
        syncedRows.push({
          workspace_id: installation.workspace_id,
          installation_id: installation.installation_id,
          github_repo_id: repo.id.toString(),
          owner: repo.owner.login,
          name: repo.name,
          full_name: repo.full_name,
          default_branch: repo.default_branch,
          clone_url: repo.clone_url || repo.ssh_url,
          primary_language: repo.language,
          synced_at: syncedAt,
          repo_updated_at: repo.pushed_at ?? repo.updated_at ?? syncedAt,
        })
      }
    }

    if (syncedRows.length > 0) {
      step = 'upsert-workspace-repos'
      const { error: upsertError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('workspace_repos')
        .upsert(syncedRows, { onConflict: 'workspace_id,full_name' })

      if (upsertError) {
        throw upsertError
      }
    }

    step = 'load-repo-ids-for-branch-sync'
    const { data: syncedRepoRows, error: syncedRepoRowsError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
      .from('workspace_repos')
      .select('id, installation_id, github_repo_id')
      .eq('workspace_id', workspaceId)

    if (syncedRepoRowsError) {
      throw syncedRepoRowsError
    }

    const repoIdByInstallationAndGithubId = new Map<string, string>()
    for (const row of syncedRepoRows ?? []) {
      const installationId = (row.installation_id as string | null) ?? ''
      const githubRepoId = (row.github_repo_id as string | null) ?? ''
      const repoId = row.id as string
      if (installationId && githubRepoId && repoId) {
        repoIdByInstallationAndGithubId.set(`${installationId}:${githubRepoId}`, repoId)
      }
    }

    const branchRows: Array<{
      workspace_id: string
      repo_id: string
      name: string
      last_commit_sha: string
      updated_at: string
    }> = []

    for (const installation of linkedInstallations) {
      step = `create-installation-token-for-branches:${installation.installation_id}`
      const installationToken = await createInstallationAccessToken(appJwt, installation.installation_id)
      const repositories = reposByInstallationId.get(installation.installation_id) ?? []

      for (const repository of repositories) {
        const repoId = repoIdByInstallationAndGithubId.get(
          `${installation.installation_id}:${repository.id.toString()}`,
        )
        if (!repoId) {
          continue
        }

        step = `list-repo-branches:${repository.full_name}`
        const branches = await listRepositoryBranches(installationToken, repository.full_name)

        for (const branch of branches) {
          const branchName = branch.name?.trim()
          const lastCommitSha = branch.commit?.sha?.trim()
          if (!branchName || !lastCommitSha) {
            continue
          }
          const commitKey = `${repository.full_name}:${lastCommitSha}`
          let commitDetails = commitDetailsByRepoAndSha.get(commitKey)
          if (commitDetails === undefined) {
            commitDetails = await fetchCommitDetails(installationToken, repository.full_name, lastCommitSha)
            commitDetailsByRepoAndSha.set(commitKey, commitDetails)
          }
          const updatedAt = commitDetails.timestamp ?? repository.pushed_at ?? repository.updated_at ?? new Date().toISOString()

          branchRows.push({
            workspace_id: workspaceId,
            repo_id: repoId,
            name: branchName,
            last_commit_sha: lastCommitSha,
            last_commit_message: commitDetails.message,
            updated_at: updatedAt,
          })
        }
      }
    }

    const repoIdsToRefresh = Array.from(new Set(branchRows.map((row) => row.repo_id)))
    if (repoIdsToRefresh.length > 0) {
      step = 'clear-old-branch-snapshots'
      const { error: clearBranchesError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('repo_branches')
        .delete()
        .eq('workspace_id', workspaceId)
        .in('repo_id', repoIdsToRefresh)

      if (clearBranchesError) {
        throw clearBranchesError
      }

      step = 'upsert-branch-snapshots'
      const { error: upsertBranchesError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('repo_branches')
        .upsert(branchRows, { onConflict: 'repo_id,name' })

      if (upsertBranchesError) {
        throw upsertBranchesError
      }
    }

    step = 'load-synced-repos'
    const { data: repos, error: repoError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
      .from('workspace_repos')
      .select('id, full_name')
      .eq('workspace_id', workspaceId)
      .order('full_name', { ascending: true })

    if (repoError) {
      throw repoError
    }

    return createJsonResponse({
      ok: true,
      workspaceId,
      syncedRepoCount: repos?.length ?? 0,
      repos: repos ?? [],
      message: `Synced ${repos?.length ?? 0} repo${(repos?.length ?? 0) === 1 ? '' : 's'} from GitHub.`,
    })
  } catch (error) {
    return createJsonResponse(
      {
        ok: false,
        error: `${step}: ${error instanceof Error ? error.message : 'Unknown error'}`,
      },
      500,
    )
  }
})
