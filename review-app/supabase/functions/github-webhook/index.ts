import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

type Env = {
  SUPABASE_URL: string
  SUPABASE_SERVICE_ROLE_KEY: string
  WORKSPACE_SCHEMA: string
  GITHUB_WEBHOOK_SECRET?: string
}

type GithubAccount = {
  login?: string
  type?: string
}

type GithubRepository = {
  id?: number | string
  full_name?: string
  owner?: {
    login?: string
  }
  name?: string
  default_branch?: string
  clone_url?: string
  ssh_url?: string
  pushed_at?: string
  updated_at?: string
}

const DEFAULT_SCHEMA = 'review_workspace'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const getEnv = (): Env => {
  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const WORKSPACE_SCHEMA = Deno.env.get('WORKSPACE_SCHEMA') ?? DEFAULT_SCHEMA
  const GITHUB_WEBHOOK_SECRET = Deno.env.get('GITHUB_WEBHOOK_SECRET') ?? undefined

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing Supabase environment variables.')
  }

  return {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    WORKSPACE_SCHEMA,
    GITHUB_WEBHOOK_SECRET,
  }
}

const workspaceSchema = (supabase: SupabaseClient, schemaName: string) => supabase.schema(schemaName as never)

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')

const verifyWebhookSignature = async (rawBody: string, signature: string, secret: string) => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )

  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody))
  return `sha256=${toHex(new Uint8Array(digest))}` === signature
}

const getInstallationId = (payload: Record<string, unknown>) => {
  const installation = payload.installation as { id?: number | string; account?: GithubAccount } | undefined
  if (installation?.id !== undefined && installation.id !== null) {
    return installation.id.toString()
  }

  return null
}

const getInstallationAccount = (payload: Record<string, unknown>): GithubAccount => {
  const installation = payload.installation as { account?: GithubAccount } | undefined
  const account = payload.account as GithubAccount | undefined
  const organization = payload.organization as GithubAccount | undefined
  const repository = payload.repository as GithubRepository | undefined

  return installation?.account ?? account ?? organization ?? repository?.owner ?? {}
}

const getRepositoryCandidates = (payload: Record<string, unknown>) => {
  const candidates = [
    payload.repository,
    ...(Array.isArray(payload.repositories) ? payload.repositories : []),
    ...(Array.isArray(payload.repositories_added) ? payload.repositories_added : []),
  ]

  const seen = new Set<string>()
  const repositories: GithubRepository[] = []

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') {
      continue
    }

    const repository = candidate as GithubRepository
    const fullName = repository.full_name
    if (!fullName || seen.has(fullName)) {
      continue
    }

    seen.add(fullName)
    repositories.push(repository)
  }

  return repositories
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

const clearDisconnectedWorkspaces = async (
  supabase: SupabaseClient,
  schemaName: string,
  workspaceIds: string[],
) => {
  for (const workspaceId of workspaceIds) {
    const { count, error: countError } = await workspaceSchema(supabase, schemaName)
      .from('github_installations')
      .select('id', { head: true, count: 'exact' })
      .eq('workspace_id', workspaceId)

    if (countError) {
      throw countError
    }

    if ((count ?? 0) === 0) {
      const { error: workspaceError } = await workspaceSchema(supabase, schemaName)
        .from('workspaces')
        .update({ github_connected_at: null })
        .eq('id', workspaceId)

      if (workspaceError) {
        throw workspaceError
      }
    }
  }
}

const syncRepositoriesForInstallation = async (
  supabase: SupabaseClient,
  schemaName: string,
  installationId: string,
  repositories: GithubRepository[],
) => {
  if (repositories.length === 0) {
    return
  }

  const { data: linkedInstallations, error: installationError } = await workspaceSchema(supabase, schemaName)
    .from('github_installations')
    .select('workspace_id')
    .eq('installation_id', installationId)

  if (installationError) {
    throw installationError
  }

  const workspaceIds = (linkedInstallations ?? []).map(
    (row: { workspace_id: string }) => row.workspace_id as string,
  )
  if (workspaceIds.length === 0) {
    return
  }

  const rows = workspaceIds.flatMap((workspaceId: string) =>
    repositories
      .filter((repository) => repository.full_name && repository.default_branch)
      .map((repository) => {
        const [owner, name] = (repository.full_name as string).split('/')
        return {
          workspace_id: workspaceId,
          installation_id: installationId,
          github_repo_id:
            repository.id !== undefined && repository.id !== null ? repository.id.toString() : null,
          owner,
          name: name ?? repository.name ?? owner,
          full_name: repository.full_name as string,
          default_branch: repository.default_branch as string,
          clone_url: repository.clone_url ?? repository.ssh_url ?? '',
          synced_at: new Date().toISOString(),
          repo_updated_at: repository.pushed_at ?? repository.updated_at ?? new Date().toISOString(),
        }
      }),
  )

  if (rows.length === 0) {
    return
  }

  const { error: repoError } = await workspaceSchema(supabase, schemaName)
    .from('workspace_repos')
    .upsert(rows, { onConflict: 'workspace_id,full_name' })

  if (repoError) {
    throw repoError
  }
}

const removeRepositoriesForInstallation = async (
  supabase: SupabaseClient,
  schemaName: string,
  installationId: string,
  repositories: GithubRepository[],
) => {
  const fullNames = repositories
    .map((repository) => repository.full_name)
    .filter((value): value is string => Boolean(value))

  if (fullNames.length === 0) {
    return
  }

  const { error } = await workspaceSchema(supabase, schemaName)
    .from('workspace_repos')
    .delete()
    .eq('installation_id', installationId)
    .in('full_name', fullNames)

  if (error) {
    throw error
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const rawBody = await request.text()
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, WORKSPACE_SCHEMA, GITHUB_WEBHOOK_SECRET } = getEnv()

    if (GITHUB_WEBHOOK_SECRET) {
      const signature = request.headers.get('x-hub-signature-256')
      if (!signature || !(await verifyWebhookSignature(rawBody, signature, GITHUB_WEBHOOK_SECRET))) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: 'Invalid GitHub webhook signature.',
          }),
          {
            headers: {
              ...corsHeaders,
              'Content-Type': 'application/json',
            },
            status: 401,
          },
        )
      }
    }

    const eventName = request.headers.get('x-github-event') ?? 'unknown'
    const payload = JSON.parse(rawBody) as Record<string, unknown>
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    const installationId = getInstallationId(payload)
    const account = getInstallationAccount(payload)
    const accountLogin = account.login ?? 'unknown-account'
    const accountType = account.type ?? 'User'
    const senderLogin =
      (payload.sender as { login?: string } | undefined)?.login ?? null

    if (installationId) {
      const { error: eventError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('github_installation_events')
        .upsert(
          {
            installation_id: installationId,
            account_login: accountLogin,
            account_type: accountType,
            sender_login: senderLogin,
            event_name: eventName,
            payload,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'installation_id' },
        )

      if (eventError) {
        throw eventError
      }
    }

    if (eventName === 'installation' && payload.action === 'deleted' && installationId) {
      const { data: linkedInstallations, error: linkedError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('github_installations')
        .select('workspace_id')
        .eq('installation_id', installationId)

      if (linkedError) {
        throw linkedError
      }

      const workspaceIds = (linkedInstallations ?? []).map(
        (row: { workspace_id: string }) => row.workspace_id as string,
      )

      const { error: repoDeleteError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('workspace_repos')
        .delete()
        .eq('installation_id', installationId)

      if (repoDeleteError) {
        throw repoDeleteError
      }

      const { error: installationDeleteError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('github_installations')
        .delete()
        .eq('installation_id', installationId)

      if (installationDeleteError) {
        throw installationDeleteError
      }

      await clearDisconnectedWorkspaces(supabase, WORKSPACE_SCHEMA, workspaceIds)
    }

    if (installationId) {
      const { data: pendingRequests, error: requestError } = await workspaceSchema(supabase, WORKSPACE_SCHEMA)
        .from('github_install_requests')
        .select('id, workspace_id')
        .eq('installation_id', installationId)
        .is('completed_at', null)

      if (requestError) {
        throw requestError
      }

      for (const pendingRequest of pendingRequests ?? []) {
        await finalizeInstallation(supabase, WORKSPACE_SCHEMA, {
          requestId: pendingRequest.id as string,
          workspaceId: pendingRequest.workspace_id as string,
          installationId,
          accountLogin,
          accountType,
        })
      }
    }

    if (installationId) {
      await syncRepositoriesForInstallation(
        supabase,
        WORKSPACE_SCHEMA,
        installationId,
        getRepositoryCandidates(payload),
      )

      if (eventName === 'installation_repositories') {
        await removeRepositoriesForInstallation(
          supabase,
          WORKSPACE_SCHEMA,
          installationId,
          Array.isArray(payload.repositories_removed) ? (payload.repositories_removed as GithubRepository[]) : [],
        )
      }
    }

    return new Response(JSON.stringify({ ok: true, eventName }), {
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
      },
      status: 202,
    })
  } catch (error) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      }),
      {
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
        status: 500,
      },
    )
  }
})
