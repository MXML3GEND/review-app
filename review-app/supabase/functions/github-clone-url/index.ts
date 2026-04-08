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

type CloneUrlRequest = {
  workspaceId?: string
  repoId?: string
}

type WorkspaceRepoRow = {
  id: string
  workspace_id: string
  full_name: string
  clone_url: string
  installation_id: string | null
}

type InstallationRow = {
  installation_id: string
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
  const signer = createSign('RSA-SHA256')
  signer.update(signingInput)
  signer.end()
  const signature = new Uint8Array(signer.sign(createPrivateKey(parsePem(privateKeyPem))))

  return `${signingInput}.${base64UrlEncode(signature)}`
}

const githubHeaders = (token: string) => ({
  Accept: 'application/vnd.github+json',
  Authorization: `Bearer ${token}`,
  'X-GitHub-Api-Version': GITHUB_API_VERSION,
  'User-Agent': 'review-app-clone-url',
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

const ensureWorkspaceMember = async (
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
    .maybeSingle()

  if (error) {
    throw error
  }

  if (!data) {
    throw new Error('You must be a workspace member to start previews.')
  }
}

const withTokenizedCloneUrl = (cloneUrl: string, token: string) => {
  const url = new URL(cloneUrl)
  url.username = 'x-access-token'
  url.password = token
  return url.toString()
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    if (request.method !== 'POST') {
      return createJsonResponse({ ok: false, error: 'Method not allowed.' }, 405)
    }

    const authHeader = request.headers.get('authorization')
    if (!authHeader) {
      return createJsonResponse({ ok: false, error: 'Missing authorization header.' }, 401)
    }

    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, WORKSPACE_SCHEMA, GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY } =
      getEnv()
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(jwt)

    if (authError || !user) {
      return createJsonResponse({ ok: false, error: 'Could not authenticate workspace member.' }, 401)
    }

    const { workspaceId, repoId } = (await request.json()) as CloneUrlRequest
    if (!workspaceId || !repoId) {
      return createJsonResponse({ ok: false, error: 'workspaceId and repoId are required.' }, 400)
    }

    await ensureWorkspaceMember(supabase, WORKSPACE_SCHEMA, workspaceId, user.id)

    const { data: repo, error: repoError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
      .from('workspace_repos')
      .select('id, workspace_id, full_name, clone_url, installation_id')
      .eq('id', repoId)
      .eq('workspace_id', workspaceId)
      .maybeSingle()

    if (repoError) {
      throw repoError
    }

    if (!repo) {
      return createJsonResponse({ ok: false, error: 'Repository was not found in this workspace.' }, 404)
    }

    const repoRow = repo as WorkspaceRepoRow
    let installationId = repoRow.installation_id
    if (!installationId) {
      const { data: installationRow, error: installationError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('github_installations')
        .select('installation_id')
        .eq('workspace_id', workspaceId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (installationError) {
        throw installationError
      }

      installationId = (installationRow as InstallationRow | null)?.installation_id ?? null
    }

    if (!installationId) {
      return createJsonResponse({ ok: false, error: 'GitHub installation is not connected for this workspace.' }, 400)
    }

    const appJwt = await createAppJwt(GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY)
    const installationToken = await createInstallationAccessToken(appJwt, installationId)

    return createJsonResponse({
      ok: true,
      cloneUrl: withTokenizedCloneUrl(repoRow.clone_url, installationToken),
      repoFullName: repoRow.full_name,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create authenticated clone URL.'
    return createJsonResponse({ ok: false, error: message }, 500)
  }
})
