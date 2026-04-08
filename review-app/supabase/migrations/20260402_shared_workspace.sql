create extension if not exists pgcrypto;

create schema if not exists review_workspace;

grant usage on schema review_workspace to anon, authenticated, service_role;
grant all on all tables in schema review_workspace to service_role;
grant all on all sequences in schema review_workspace to service_role;
grant select, insert, update, delete on all tables in schema review_workspace to authenticated;

alter default privileges in schema review_workspace
grant all on tables to service_role;

alter default privileges in schema review_workspace
grant all on sequences to service_role;

alter default privileges in schema review_workspace
grant select, insert, update, delete on tables to authenticated;

create or replace function review_workspace.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create table if not exists review_workspace.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  owner_user_id uuid not null,
  github_connected_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists review_workspace.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  user_id uuid not null,
  email text not null,
  full_name text not null,
  role text not null check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (workspace_id, user_id)
);

create table if not exists review_workspace.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'admin', 'member')),
  invited_by_user_id uuid not null,
  invited_by_label text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists review_workspace.github_installations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  installation_id text not null,
  account_login text not null,
  account_type text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (workspace_id, installation_id)
);

create table if not exists review_workspace.github_install_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  created_by_user_id uuid not null,
  installation_id text,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists review_workspace.github_installation_events (
  id uuid primary key default gen_random_uuid(),
  installation_id text not null unique,
  account_login text not null,
  account_type text not null,
  sender_login text,
  event_name text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists review_workspace.workspace_repos (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  installation_id text,
  github_repo_id text,
  owner text not null,
  name text not null,
  full_name text not null,
  default_branch text not null,
  clone_url text not null,
  synced_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (workspace_id, full_name)
);

create table if not exists review_workspace.repo_branches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  repo_id uuid not null references review_workspace.workspace_repos(id) on delete cascade,
  name text not null,
  last_commit_sha text not null,
  updated_at timestamptz not null default timezone('utc', now()),
  unique (repo_id, name)
);

create table if not exists review_workspace.pull_request_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  repo_id uuid not null references review_workspace.workspace_repos(id) on delete cascade,
  number integer not null,
  title text not null,
  author text not null,
  state text not null check (state in ('open', 'closed', 'merged')),
  head_branch text not null,
  base_branch text not null,
  url text not null,
  updated_at timestamptz not null default timezone('utc', now()),
  unique (repo_id, number)
);

create table if not exists review_workspace.check_run_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  repo_id uuid not null references review_workspace.workspace_repos(id) on delete cascade,
  branch_name text not null,
  name text not null,
  status text not null check (status in ('queued', 'in_progress', 'completed')),
  conclusion text check (
    conclusion in ('success', 'failure', 'neutral', 'cancelled', 'timed_out', 'action_required', 'skipped')
  ),
  url text,
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists review_workspace.review_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  repo_id uuid not null references review_workspace.workspace_repos(id) on delete cascade,
  branch text not null,
  route_key text not null,
  url text not null,
  port integer not null,
  status text not null default 'running' check (status in ('starting', 'running', 'stopped', 'error')),
  created_by_user_id uuid not null,
  created_by_label text not null,
  machine_label text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists review_workspace.review_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references review_workspace.workspaces(id) on delete cascade,
  repo_id uuid not null references review_workspace.workspace_repos(id) on delete cascade,
  review_session_id uuid not null references review_workspace.review_sessions(id) on delete cascade,
  branch text not null,
  route_key text not null,
  x_percent numeric(5, 2) not null,
  y_percent numeric(5, 2) not null,
  body text not null,
  author_id uuid not null,
  author_label text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists workspace_members_workspace_id_idx on review_workspace.workspace_members(workspace_id);
create index if not exists workspace_invitations_workspace_id_idx on review_workspace.workspace_invitations(workspace_id);
create index if not exists workspace_invitations_email_idx on review_workspace.workspace_invitations(lower(email));
create index if not exists workspace_repos_workspace_id_idx on review_workspace.workspace_repos(workspace_id);
create index if not exists github_install_requests_workspace_id_idx on review_workspace.github_install_requests(workspace_id);
create index if not exists github_install_requests_installation_id_idx on review_workspace.github_install_requests(installation_id);
create index if not exists repo_branches_workspace_id_idx on review_workspace.repo_branches(workspace_id);
create index if not exists pull_request_snapshots_workspace_id_idx on review_workspace.pull_request_snapshots(workspace_id);
create index if not exists check_run_snapshots_workspace_id_idx on review_workspace.check_run_snapshots(workspace_id);
create index if not exists review_sessions_workspace_id_idx on review_workspace.review_sessions(workspace_id);
create index if not exists review_comments_workspace_id_idx on review_workspace.review_comments(workspace_id);
create index if not exists review_comments_review_session_id_idx on review_workspace.review_comments(review_session_id);

drop trigger if exists set_workspaces_updated_at on review_workspace.workspaces;
create trigger set_workspaces_updated_at
before update on review_workspace.workspaces
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_workspace_members_updated_at on review_workspace.workspace_members;
create trigger set_workspace_members_updated_at
before update on review_workspace.workspace_members
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_workspace_invitations_updated_at on review_workspace.workspace_invitations;
create trigger set_workspace_invitations_updated_at
before update on review_workspace.workspace_invitations
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_github_installations_updated_at on review_workspace.github_installations;
create trigger set_github_installations_updated_at
before update on review_workspace.github_installations
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_github_install_requests_updated_at on review_workspace.github_install_requests;
create trigger set_github_install_requests_updated_at
before update on review_workspace.github_install_requests
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_github_installation_events_updated_at on review_workspace.github_installation_events;
create trigger set_github_installation_events_updated_at
before update on review_workspace.github_installation_events
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_workspace_repos_updated_at on review_workspace.workspace_repos;
create trigger set_workspace_repos_updated_at
before update on review_workspace.workspace_repos
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_review_sessions_updated_at on review_workspace.review_sessions;
create trigger set_review_sessions_updated_at
before update on review_workspace.review_sessions
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_review_comments_updated_at on review_workspace.review_comments;
create trigger set_review_comments_updated_at
before update on review_workspace.review_comments
for each row execute function review_workspace.set_updated_at();

create or replace function review_workspace.is_workspace_member(target_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = review_workspace, public
as $$
  select exists (
    select 1
    from review_workspace.workspace_members
    where workspace_id = target_workspace_id
      and user_id = auth.uid()
  );
$$;

create or replace function review_workspace.is_workspace_admin(target_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = review_workspace, public
as $$
  select exists (
    select 1
    from review_workspace.workspace_members
    where workspace_id = target_workspace_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

grant execute on function review_workspace.is_workspace_member(uuid) to anon, authenticated, service_role;
grant execute on function review_workspace.is_workspace_admin(uuid) to anon, authenticated, service_role;

alter table review_workspace.workspaces enable row level security;
alter table review_workspace.workspace_members enable row level security;
alter table review_workspace.workspace_invitations enable row level security;
alter table review_workspace.github_installations enable row level security;
alter table review_workspace.github_install_requests enable row level security;
alter table review_workspace.github_installation_events enable row level security;
alter table review_workspace.workspace_repos enable row level security;
alter table review_workspace.repo_branches enable row level security;
alter table review_workspace.pull_request_snapshots enable row level security;
alter table review_workspace.check_run_snapshots enable row level security;
alter table review_workspace.review_sessions enable row level security;
alter table review_workspace.review_comments enable row level security;

drop policy if exists "workspace_members can view workspaces" on review_workspace.workspaces;
create policy "workspace_members can view workspaces"
on review_workspace.workspaces for select
using (
  review_workspace.is_workspace_member(id)
  or owner_user_id = auth.uid()
);

drop policy if exists "authenticated users can create workspaces" on review_workspace.workspaces;
create policy "authenticated users can create workspaces"
on review_workspace.workspaces for insert
to authenticated
with check (owner_user_id = auth.uid());

drop policy if exists "workspace_admins can update workspaces" on review_workspace.workspaces;
create policy "workspace_admins can update workspaces"
on review_workspace.workspaces for update
using (
  review_workspace.is_workspace_admin(id)
  or owner_user_id = auth.uid()
)
with check (
  review_workspace.is_workspace_admin(id)
  or owner_user_id = auth.uid()
);

drop policy if exists "workspace_owners can delete workspaces" on review_workspace.workspaces;
create policy "workspace_owners can delete workspaces"
on review_workspace.workspaces for delete
using (owner_user_id = auth.uid());

drop policy if exists "workspace_members can view members" on review_workspace.workspace_members;
create policy "workspace_members can view members"
on review_workspace.workspace_members for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_admins can manage members" on review_workspace.workspace_members;
create policy "workspace_admins can manage members"
on review_workspace.workspace_members for all
using (review_workspace.is_workspace_admin(workspace_id))
with check (review_workspace.is_workspace_admin(workspace_id));

drop policy if exists "workspace_owners can add themselves as first member" on review_workspace.workspace_members;
create policy "workspace_owners can add themselves as first member"
on review_workspace.workspace_members for insert
to authenticated
with check (
  user_id = auth.uid()
  and role = 'owner'
  and exists (
    select 1
    from review_workspace.workspaces
    where id = workspace_id
      and owner_user_id = auth.uid()
  )
);

drop policy if exists "invited_users can join workspace" on review_workspace.workspace_members;
create policy "invited_users can join workspace"
on review_workspace.workspace_members for insert
to authenticated
with check (
  user_id = auth.uid()
  and lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
  and exists (
    select 1
    from review_workspace.workspace_invitations
    where workspace_id = review_workspace.workspace_members.workspace_id
      and status = 'pending'
      and lower(review_workspace.workspace_invitations.email) = lower(coalesce(auth.jwt()->>'email', ''))
  )
);

drop policy if exists "workspace_members can view invitations" on review_workspace.workspace_invitations;
create policy "workspace_members can view invitations"
on review_workspace.workspace_invitations for select
using (
  review_workspace.is_workspace_member(workspace_id)
  or lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
);

drop policy if exists "workspace_admins can insert invitations" on review_workspace.workspace_invitations;
create policy "workspace_admins can insert invitations"
on review_workspace.workspace_invitations for insert
to authenticated
with check (review_workspace.is_workspace_admin(workspace_id));

drop policy if exists "workspace_admins can update invitations" on review_workspace.workspace_invitations;
create policy "workspace_admins can update invitations"
on review_workspace.workspace_invitations for update
using (
  review_workspace.is_workspace_admin(workspace_id)
  or lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
)
with check (
  review_workspace.is_workspace_admin(workspace_id)
  or lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
);

drop policy if exists "workspace_members can view github installations" on review_workspace.github_installations;
create policy "workspace_members can view github installations"
on review_workspace.github_installations for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can view repos" on review_workspace.workspace_repos;
create policy "workspace_members can view repos"
on review_workspace.workspace_repos for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can view branches" on review_workspace.repo_branches;
create policy "workspace_members can view branches"
on review_workspace.repo_branches for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can view pull requests" on review_workspace.pull_request_snapshots;
create policy "workspace_members can view pull requests"
on review_workspace.pull_request_snapshots for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can view checks" on review_workspace.check_run_snapshots;
create policy "workspace_members can view checks"
on review_workspace.check_run_snapshots for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can view sessions" on review_workspace.review_sessions;
create policy "workspace_members can view sessions"
on review_workspace.review_sessions for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can create sessions" on review_workspace.review_sessions;
create policy "workspace_members can create sessions"
on review_workspace.review_sessions for insert
to authenticated
with check (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can update sessions" on review_workspace.review_sessions;
create policy "workspace_members can update sessions"
on review_workspace.review_sessions for update
using (review_workspace.is_workspace_member(workspace_id))
with check (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can view comments" on review_workspace.review_comments;
create policy "workspace_members can view comments"
on review_workspace.review_comments for select
using (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can create comments" on review_workspace.review_comments;
create policy "workspace_members can create comments"
on review_workspace.review_comments for insert
to authenticated
with check (review_workspace.is_workspace_member(workspace_id));

drop policy if exists "workspace_members can delete comments" on review_workspace.review_comments;
create policy "workspace_members can delete comments"
on review_workspace.review_comments for delete
using (review_workspace.is_workspace_member(workspace_id));
