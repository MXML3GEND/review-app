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

create index if not exists github_install_requests_workspace_id_idx
on review_workspace.github_install_requests(workspace_id);

create index if not exists github_install_requests_installation_id_idx
on review_workspace.github_install_requests(installation_id);

drop trigger if exists set_github_install_requests_updated_at on review_workspace.github_install_requests;
create trigger set_github_install_requests_updated_at
before update on review_workspace.github_install_requests
for each row execute function review_workspace.set_updated_at();

drop trigger if exists set_github_installation_events_updated_at on review_workspace.github_installation_events;
create trigger set_github_installation_events_updated_at
before update on review_workspace.github_installation_events
for each row execute function review_workspace.set_updated_at();

alter table review_workspace.github_install_requests enable row level security;
alter table review_workspace.github_installation_events enable row level security;
