import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { Buffer } from 'node:buffer'
import { createPrivateKey, createSign } from 'node:crypto'

type Env = {
  SUPABASE_URL: string
  SUPABASE_SERVICE_ROLE_KEY: string
  WORKSPACE_SCHEMA: string
  GITHUB_APP_ID?: string
  GITHUB_APP_PRIVATE_KEY?: string
}

type ConnectStartRequest = {
  workspaceId?: string
}

type GitHubInstallation = {
  id: number
  account?: {
    login?: string
    type?: string
  }
}

const DEFAULT_SCHEMA = 'review_workspace'
const GITHUB_API_BASE = 'https://api.github.com'
const GITHUB_API_VERSION = '2022-11-28'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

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
  const GITHUB_APP_ID = safeEnvGet('GITHUB_APP_ID') ?? undefined
  const GITHUB_APP_PRIVATE_KEY_BASE64 = safeEnvGet('GITHUB_APP_PRIVATE_KEY_BASE64') ?? undefined
  const GITHUB_APP_PRIVATE_KEY = GITHUB_APP_PRIVATE_KEY_BASE64
    ? decodeBase64Secret(GITHUB_APP_PRIVATE_KEY_BASE64)
    : safeEnvGet('GITHUB_APP_PRIVATE_KEY') ?? undefined

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing Supabase environment variables.')
  }

  return {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    WORKSPACE_SCHEMA,
    GITHUB_APP_ID,
    GITHUB_APP_PRIVATE_KEY,
  }
}

const createHtmlResponse = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
    },
  })

const createJsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  })

const workspaceSchema = (supabase: SupabaseClient, schemaName: string) => supabase.schema(schemaName as never)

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
  'User-Agent': 'review-app-connect',
})

const listAppInstallations = async (appId: string, privateKeyPem: string) => {
  const appJwt = await createAppJwt(appId, privateKeyPem)
  const response = await fetch(`${GITHUB_API_BASE}/app/installations?per_page=100`, {
    headers: githubHeaders(appJwt),
  })

  if (!response.ok) {
    throw new Error(`GitHub installation lookup failed with ${response.status}.`)
  }

  return (await response.json()) as GitHubInstallation[]
}

const renderSetupPage = (title: string, message: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      body {
        margin: 0;
        font-family: system-ui, sans-serif;
        background: #f6f7f9;
        color: #111827;
      }
      main {
        max-width: 560px;
        margin: 10vh auto;
        padding: 32px;
        border-radius: 20px;
        background: white;
        box-shadow: 0 20px 60px rgba(15, 23, 42, 0.12);
      }
      h1 {
        margin: 0 0 12px;
        font-size: 28px;
      }
      p {
        margin: 0;
        line-height: 1.6;
        color: #475569;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${title}</h1>
      <p>${message}</p>
    </main>
  </body>
</html>`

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
    throw new Error('You must be a workspace admin to connect GitHub.')
  }
}

const finalizeInstallation = async (
  supabase: SupabaseClient,
  schemaName: string,
  input: {
    requestId: string
    workspaceId: string
    installationId: string
    accountLogin: string
    accountType: string
  },
) => {
  const now = new Date().toISOString()

  const { error: installationError } = await workspaceSchema(supabase, schemaName)
    .from('github_installations')
    .upsert(
      {
        workspace_id: input.workspaceId,
        installation_id: input.installationId,
        account_login: input.accountLogin,
        account_type: input.accountType,
        updated_at: now,
      },
      { onConflict: 'workspace_id,installation_id' },
    )

  if (installationError) {
    throw installationError
  }

  const { error: workspaceError } = await workspaceSchema(supabase, schemaName)
    .from('workspaces')
    .update({ github_connected_at: now })
    .eq('id', input.workspaceId)

  if (workspaceError) {
    throw workspaceError
  }

  const { error: requestError } = await workspaceSchema(supabase, schemaName)
    .from('github_install_requests')
    .update({
      installation_id: input.installationId,
      completed_at: now,
      updated_at: now,
    })
    .eq('id', input.requestId)

  if (requestError) {
    throw requestError
  }
}

const tryLinkExistingInstallation = async (
  supabase: SupabaseClient,
  schemaName: string,
  workspaceId: string,
  createdByUserId: string,
  githubAppId?: string,
  githubAppPrivateKey?: string,
) => {
  const { data: existingLink, error: existingLinkError } = await workspaceSchema(supabase, schemaName)
    .from('github_installations')
    .select('installation_id')
    .eq('workspace_id', workspaceId)
    .maybeSingle()

  if (existingLinkError) {
    throw existingLinkError
  }

  if (existingLink) {
    return {
      linked: true as const,
      alreadyConnected: true,
      message: 'GitHub is already linked to this workspace.',
    }
  }

  const { data: installationEvents, error: eventError } = await workspaceSchema(supabase, schemaName)
    .from('github_installation_events')
    .select('installation_id, account_login, account_type')
    .order('updated_at', { ascending: false })

  if (eventError) {
    throw eventError
  }

  const uniqueEvents = new Map<
    string,
    {
      installation_id: string
      account_login: string
      account_type: string
    }
  >()

  for (const row of installationEvents ?? []) {
    const installationId = row.installation_id as string
    if (!uniqueEvents.has(installationId)) {
      uniqueEvents.set(installationId, {
        installation_id: installationId,
        account_login: row.account_login as string,
        account_type: row.account_type as string,
      })
    }
  }

  const storedInstallationCount = uniqueEvents.size
  let liveInstallationCount = 0
  let liveLookupError: string | null = null

  if (uniqueEvents.size === 0 && githubAppId && githubAppPrivateKey) {
    try {
      const liveInstallations = await listAppInstallations(githubAppId, githubAppPrivateKey)
      liveInstallationCount = liveInstallations.length

      for (const installation of liveInstallations) {
        const installationId = installation.id.toString()
        if (!uniqueEvents.has(installationId)) {
          uniqueEvents.set(installationId, {
            installation_id: installationId,
            account_login: installation.account?.login ?? 'unknown-account',
            account_type: installation.account?.type ?? 'User',
          })
        }
      }
    } catch (error) {
      liveLookupError = error instanceof Error ? error.message : 'Unknown GitHub installation lookup error.'
    }
  }

  if (uniqueEvents.size !== 1) {
    return {
      linked: false as const,
      reason:
        uniqueEvents.size === 0
          ? liveLookupError
            ? `No linked installation found. Stored install events: ${storedInstallationCount}. Live GitHub lookup failed: ${liveLookupError}`
            : `No linked installation found. Stored install events: ${storedInstallationCount}. Live GitHub installations found: ${liveInstallationCount}.`
          : `Multiple GitHub installations exist for this app, so the workspace cannot be auto-linked safely. Stored/live candidates: ${uniqueEvents.size}.`,
    }
  }

  const candidate = Array.from(uniqueEvents.values())[0]
  const { data: requestRow, error: requestError } = await workspaceSchema(supabase, schemaName)
    .from('github_install_requests')
    .insert({
      workspace_id: workspaceId,
      created_by_user_id: createdByUserId,
      installation_id: candidate.installation_id,
    })
    .select('id')
    .single()

  if (requestError) {
    throw requestError
  }

  await finalizeInstallation(supabase, schemaName, {
    requestId: requestRow.id as string,
    workspaceId,
    installationId: candidate.installation_id,
    accountLogin: candidate.account_login,
    accountType: candidate.account_type,
  })

  return {
    linked: true as const,
    alreadyConnected: false,
    message: `Existing GitHub installation linked to this workspace (${candidate.account_login}).`,
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, WORKSPACE_SCHEMA, GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY } = getEnv()
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    if (request.method === 'POST') {
      const authHeader = request.headers.get('authorization')
      if (!authHeader) {
        return createJsonResponse({ ok: false, error: 'Missing authorization header.' }, 401)
      }

      const jwt = authHeader.replace(/^Bearer\s+/i, '').trim()
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser(jwt)

      if (authError || !user) {
        return createJsonResponse({ ok: false, error: 'Could not authenticate workspace member.' }, 401)
      }

      const { workspaceId } = (await request.json()) as ConnectStartRequest
      if (!workspaceId) {
        return createJsonResponse({ ok: false, error: 'workspaceId is required.' }, 400)
      }

      await ensureWorkspaceAdmin(supabase, WORKSPACE_SCHEMA, workspaceId, user.id)

      const repairedLink = await tryLinkExistingInstallation(
        supabase,
        WORKSPACE_SCHEMA,
        workspaceId,
        user.id,
        GITHUB_APP_ID,
        GITHUB_APP_PRIVATE_KEY,
      )

      if (repairedLink.linked) {
        return createJsonResponse({
          ok: true,
          connected: true,
          requestId: null,
          message: repairedLink.message,
        })
      }

      const { data, error } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('github_install_requests')
        .insert({
          workspace_id: workspaceId,
          created_by_user_id: user.id,
        })
        .select('id')
        .single()

      if (error) {
        throw error
      }

      return createJsonResponse({
        ok: true,
        requestId: data.id,
        connected: false,
        message: repairedLink.reason,
      })
    }

    if (request.method !== 'GET') {
      return createJsonResponse({ ok: false, error: 'Method not allowed.' }, 405)
    }

    const url = new URL(request.url)
    const requestId = url.searchParams.get('state')
    const installationId = url.searchParams.get('installation_id')

    if (!requestId || !installationId) {
      return createHtmlResponse(
        renderSetupPage(
          'GitHub setup is incomplete',
          'The install callback is missing the GitHub installation details. Return to the desktop app and try again.',
        ),
        400,
      )
    }

    const { data: installRequest, error: requestError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
      .from('github_install_requests')
      .select('id, workspace_id')
      .eq('id', requestId)
      .maybeSingle()

    if (requestError) {
      throw requestError
    }

    if (!installRequest) {
      return createHtmlResponse(
        renderSetupPage(
          'GitHub setup request expired',
          'This connection request is no longer valid. Return to the desktop app and start the GitHub connect flow again.',
        ),
        404,
      )
    }

    const now = new Date().toISOString()
    const { error: pendingUpdateError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
      .from('github_install_requests')
      .update({
        installation_id: installationId,
        updated_at: now,
      })
      .eq('id', requestId)

    if (pendingUpdateError) {
      throw pendingUpdateError
    }

    const { data: eventRow, error: eventError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
      .from('github_installation_events')
      .select('account_login, account_type')
      .eq('installation_id', installationId)
      .maybeSingle()

    if (eventError) {
      throw eventError
    }

    if (eventRow) {
      await finalizeInstallation(supabase, WORKSPACE_SCHEMA, {
        requestId,
        workspaceId: installRequest.workspace_id as string,
        installationId,
        accountLogin: eventRow.account_login,
        accountType: eventRow.account_type,
      })

      return createHtmlResponse(
        renderSetupPage(
          'GitHub is connected',
          'The installation is confirmed. Return to the desktop app and import your repositories.',
        ),
      )
    }

    return createHtmlResponse(
      renderSetupPage(
        'GitHub installation received',
        'The install callback arrived before the GitHub webhook finished. Return to the desktop app and it will refresh the connection automatically in a moment.',
      ),
    )
  } catch (error) {
    return createJsonResponse(
      {
        ok: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    )
  }
})
