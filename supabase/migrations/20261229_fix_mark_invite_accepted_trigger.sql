-- Hardened fix: allow public.mark_invite_accepted() to transition ONLY the caller's
-- own profile from invite_status = 'invited' to 'active' (after email confirmation),
-- while keeping direct client-side changes to id, workspace_id, role, team_id, and
-- invite_status strictly blocked.
--
-- Does NOT modify tables, RLS policies, existing users, passwords, roles, workspaces,
-- invitations, or the existing invite_status CHECK constraint.

CREATE OR REPLACE FUNCTION private.protect_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Allow service_role / postgres internal updates when no JWT user is present (auth.uid() IS NULL)
  IF (SELECT auth.uid()) IS NOT NULL THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
       OR NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Cannot modify id, workspace_id, or role directly';
    END IF;

    IF NOT private.is_admin() THEN
      IF NEW.team_id IS DISTINCT FROM OLD.team_id THEN
        RAISE EXCEPTION 'Only administrators can change team assignment';
      END IF;

      IF NEW.invite_status IS DISTINCT FROM OLD.invite_status THEN
        IF NOT (
          OLD.invite_status = 'invited'
          AND NEW.invite_status = 'active'
          AND NEW.id = (SELECT auth.uid())
          AND current_user = 'postgres'
          AND COALESCE(current_setting('app.allow_invite_accept', true), '') = 'true'
        ) THEN
          RAISE EXCEPTION 'Only administrators can change team assignment or invite status';
        END IF;
      END IF;
    END IF;
  END IF;

  IF NEW.team_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.teams WHERE id = NEW.team_id AND workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'Team must belong to the same workspace';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_invite_accepted()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Require confirmed email before allowing an invite to be marked accepted
  IF NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = v_uid AND email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Email must be confirmed before accepting an invitation';
  END IF;

  PERFORM set_config('app.allow_invite_accept', 'true', true);
  BEGIN
    UPDATE public.profiles
    SET invite_status = 'active'
    WHERE id = v_uid AND invite_status = 'invited';
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.allow_invite_accept', 'false', true);
    RAISE;
  END;
  PERFORM set_config('app.allow_invite_accept', 'false', true);
END;
$$;

REVOKE ALL ON FUNCTION public.mark_invite_accepted() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_invite_accepted() TO authenticated;
