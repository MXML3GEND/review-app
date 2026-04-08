alter table review_workspace.repo_branches
  add column if not exists last_commit_message text;
