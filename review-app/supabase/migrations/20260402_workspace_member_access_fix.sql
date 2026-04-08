drop policy if exists "workspace_members can view workspaces" on review_workspace.workspaces;
create policy "workspace_members can view workspaces"
on review_workspace.workspaces for select
using (
  review_workspace.is_workspace_member(id)
  or owner_user_id = auth.uid()
);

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
