# Review Workspace Desktop App

Electron + React desktop app for shared review workspaces.

The app now has two operating modes:

- `demo` mode: runs fully locally without Supabase credentials. Useful for UX iteration and local development.
- `supabase` mode: uses Supabase auth and tables for shared workspaces, members, repo snapshots, review sessions, and comments.

## What Changed

- Workspace-first flow instead of local A/B branch comparison
- Email sign-in entry point
- Shared workspaces with members and invitations
- GitHub repo import surface
- Machine-local repo mapping for each workspace repo
- Single local preview session per selected repo
- Shared review sessions and shared comments
- Repo PR and check-run visibility

## Local Development

```bash
npm install
npm run dev
```

Without environment variables, the app starts in local demo mode.

## Supabase Configuration

Create a `.env.local` file from `.env.example`:

```bash
cp .env.example .env.local
```

Required for shared mode:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_SUPABASE_SCHEMA` defaults to `review_workspace`

Optional:

- `VITE_AUTH_REDIRECT_TO` defaults to `review-app://auth/callback` for true desktop sign-in
- `VITE_GITHUB_APP_INSTALL_URL`

Apply the database schema in:

- [`supabase/migrations/20260402_shared_workspace.sql`](/Users/kobe_dm/Documents/websites/review-app/review-app/supabase/migrations/20260402_shared_workspace.sql)
- [`supabase/migrations/20260402_github_install_handshake.sql`](/Users/kobe_dm/Documents/websites/review-app/review-app/supabase/migrations/20260402_github_install_handshake.sql)
- [`supabase/migrations/20260402_workspace_member_access_fix.sql`](/Users/kobe_dm/Documents/websites/review-app/review-app/supabase/migrations/20260402_workspace_member_access_fix.sql)
- [`supabase/migrations/20260402_workspace_rls_recursion_fix.sql`](/Users/kobe_dm/Documents/websites/review-app/review-app/supabase/migrations/20260402_workspace_rls_recursion_fix.sql)

Important Supabase setup:

- expose the `review_workspace` schema in your Supabase API settings, otherwise PostgREST will not serve it
- set `WORKSPACE_SCHEMA=review_workspace` for the Edge Functions if you deploy them separately
- keep your personal tables in `public`; this app only touches `review_workspace`
- add `review-app://auth/callback` to Supabase Auth redirect URLs
- deploy the `github-connect`, `github-webhook`, and `github-sync` Edge Functions
- set `GITHUB_WEBHOOK_SECRET` on the Edge Functions and use the same value in the GitHub App webhook settings

GitHub App settings for the new install handshake:

- Install URL: `https://github.com/apps/<your-app-slug>/installations/new`
- Setup URL: `https://<your-project-ref>.supabase.co/functions/v1/github-connect`
- Webhook URL: `https://<your-project-ref>.supabase.co/functions/v1/github-webhook`
- Webhook secret: must match the deployed `GITHUB_WEBHOOK_SECRET`

Functions involved in GitHub installation and sync live in:

- [`supabase/functions/github-connect/index.ts`](/Users/kobe_dm/Documents/websites/review-app/review-app/supabase/functions/github-connect/index.ts)
- [`supabase/functions/github-webhook/index.ts`](/Users/kobe_dm/Documents/websites/review-app/review-app/supabase/functions/github-webhook/index.ts)
- [`supabase/functions/github-sync/index.ts`](/Users/kobe_dm/Documents/websites/review-app/review-app/supabase/functions/github-sync/index.ts)

## Current Boundaries

- Local previews still run on each teammate’s machine through Electron.
- GitHub integration in the desktop app is read-only.
- Demo mode seeds sample repos/checks/PRs so the full UI remains usable before backend setup is finished.
