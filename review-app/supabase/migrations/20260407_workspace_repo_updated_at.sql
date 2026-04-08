alter table review_workspace.workspace_repos
  add column if not exists repo_updated_at timestamptz;

update review_workspace.workspace_repos
set repo_updated_at = coalesce(repo_updated_at, synced_at)
where repo_updated_at is null;
