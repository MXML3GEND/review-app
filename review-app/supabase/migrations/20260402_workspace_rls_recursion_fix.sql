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
