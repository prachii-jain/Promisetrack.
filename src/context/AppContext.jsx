import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  appUrl,
  createExtensionRequest,
  decideExtensionRequest,
  fetchWorkspaceData,
  invokeManageUsers,
  markAllNotificationsReadRpc,
  removeCommitment,
  removeMeeting,
  removeTeam,
  renameWorkspace,
  saveCommitmentProgress,
  setNotificationRead,
  updateOwnProfile,
  upsertCommitment,
  upsertMeeting,
  upsertTeam,
} from '../services/api';

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

const EMPTY_DATA = {
  company: '',
  workspaceId: null,
  users: [],
  teams: [],
  commitments: [],
  meetings: [],
  notifications: [],
  extensions: [],
};

export function AppProvider({ children }) {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [user, setUser] = useState(null);
  const [data, setData] = useState(EMPTY_DATA);
  const [chainNodes, setChainNodes] = useState([]);
  const [directory, setDirectory] = useState([]);
  const [teamNames, setTeamNames] = useState([]);
  const [authError, setAuthError] = useState('');
  const activeUserIdRef = useRef(null);

  const clearState = useCallback(() => {
    setUser(null);
    setData(EMPTY_DATA);
    setChainNodes([]);
    setDirectory([]);
    setTeamNames([]);
  }, []);

  const loadForUser = useCallback(async (authUser, { silent = false } = {}) => {
    if (!authUser) {
      clearState();
      setAuthLoading(false);
      setDataLoading(false);
      return null;
    }

    if (!silent) setDataLoading(true);
    setAuthError('');
    try {
      let result = await fetchWorkspaceData(authUser.id);

      // Finish company self-registration after email confirmation
      if (!result.profile && authUser.email_confirmed_at && authUser.user_metadata?.company_name) {
        const { error: setupErr } = await supabase.rpc('complete_company_signup', {
          p_company_name: authUser.user_metadata.company_name,
          p_user_name: authUser.user_metadata.full_name || authUser.email?.split('@')[0] || 'Admin',
        });
        if (setupErr) throw new Error(setupErr.message);
        result = await fetchWorkspaceData(authUser.id);
      }

      if (!result.profile) {
        setUser(null);
        setData(EMPTY_DATA);
        setAuthError('Your account is verified, but no workspace profile is linked yet.');
        return null;
      }

      if (activeUserIdRef.current && activeUserIdRef.current !== authUser.id) {
        return null;
      }

      setUser(result.profile);
      setData(result.data);
      setChainNodes(result.chainNodes);
      setDirectory(result.directory);
      setTeamNames(result.teamNames);
      return result.profile;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not load workspace data.');
      return null;
    } finally {
      setAuthLoading(false);
      setDataLoading(false);
    }
  }, [clearState]);

  const refresh = useCallback(async ({ silent = true } = {}) => {
    if (!session?.user) return null;
    return loadForUser(session.user, { silent });
  }, [session, loadForUser]);

  // Initial session hydration + auth listener
  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data: { session: initial } }) => {
      if (!mounted) return;
      setSession(initial);
      activeUserIdRef.current = initial?.user?.id ?? null;
      if (initial?.user) {
        loadForUser(initial.user);
      } else {
        setAuthLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      const nextId = nextSession?.user?.id ?? null;
      const changed = nextId !== activeUserIdRef.current;
      activeUserIdRef.current = nextId;

      if (event === 'SIGNED_OUT' || !nextSession?.user) {
        clearState();
        setAuthLoading(false);
        setDataLoading(false);
      } else if (changed || event === 'USER_UPDATED' || event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY') {
        loadForUser(nextSession.user, { silent: !changed });
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadForUser, clearState]);

  // Realtime notification updates for the signed-in user
  useEffect(() => {
    if (!user?.id) return undefined;
    const channel = supabase
      .channel(`notifications:${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        () => {
          loadForUser(session?.user, { silent: true });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, session?.user, loadForUser]);

  // Auth actions (throw original Supabase error so callers can inspect error.code / error.status)
  const login = async (email, password) => {
    const { data: res, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw error;
    activeUserIdRef.current = res.user.id;
    const profile = await loadForUser(res.user);
    if (!profile) {
      throw new Error('Account profile could not be loaded.');
    }
    return profile;
  };

  const register = async ({ company, name, email, password }) => {
    const { data: res, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: appUrl('login'),
        data: {
          company_name: company.trim(),
          full_name: name.trim(),
        },
      },
    });
    if (error) throw error;
    // If email confirmation is disabled on the project, session may exist immediately.
    if (res.session?.user) {
      activeUserIdRef.current = res.session.user.id;
      await loadForUser(res.session.user);
      return { needsConfirmation: false };
    }
    return { needsConfirmation: true };
  };

  const resendConfirmation = async (email) => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        emailRedirectTo: appUrl('login'),
      },
    });
    if (error) throw error;
  };

  const requestPasswordReset = async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: appUrl('reset-password'),
    });
    if (error) throw error;
  };

  const completePasswordSetup = async (password, { markInvite = false, signOutAfter = false } = {}) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      // If a first-time invitee already saved this exact password on an earlier attempt
      // where mark_invite_accepted failed, proceed to finalize invite acceptance instead
      // of trapping them on the invite screen with a "same password" error.
      const isSamePassword = String(error.code ?? '').toLowerCase() === 'same_password'
        || String(error.message ?? '').toLowerCase().includes('different from the old password');
      if (!(markInvite && isSamePassword)) throw error;
    }
    if (markInvite) {
      const { error: inviteErr } = await supabase.rpc('mark_invite_accepted');
      if (inviteErr) throw inviteErr;
    }
    if (signOutAfter) {
      await supabase.auth.signOut({ scope: 'global' });
      activeUserIdRef.current = null;
      clearState();
      return null;
    }
    const { data: { user: authUser } } = await supabase.auth.getUser();
    if (authUser) {
      activeUserIdRef.current = authUser.id;
      return await loadForUser(authUser);
    }
    return null;
  };

  const logout = async () => {
    await supabase.auth.signOut();
    clearState();
  };

  // Domain actions
  const renameCompany = async (company) => {
    await renameWorkspace(data.workspaceId, company);
    await refresh();
  };

  const inviteUser = async ({ role, name, email, title, teamId }) => {
    await invokeManageUsers({
      action: 'invite',
      role,
      name,
      email,
      title,
      teamId: role === 'employee' ? teamId : null,
      redirectTo: appUrl('accept-invite'),
    });
    await refresh();
  };

  const resendInvite = async (userId) => {
    await invokeManageUsers({
      action: 'resend',
      userId,
      redirectTo: appUrl('accept-invite'),
    });
  };

  const saveUser = async (values) => {
    if (values.id === user?.id) {
      const emailChanged = values.email && values.email.trim().toLowerCase() !== user.email.toLowerCase();
      const res = await updateOwnProfile({
        id: user.id,
        name: values.name.trim(),
        title: values.title.trim(),
        email: emailChanged ? values.email.trim() : null,
        password: values.password || null,
      });
      await refresh();
      return res;
    }
    await invokeManageUsers({
      action: 'update',
      userId: values.id,
      name: values.name.trim(),
      email: values.email.trim(),
      title: values.title.trim(),
      teamId: values.role === 'employee' ? values.teamId : null,
    });
    await refresh();
    return { emailChangePending: false };
  };

  const deleteUser = async (id) => {
    await invokeManageUsers({ action: 'delete', userId: id });
    await refresh();
  };

  const saveTeam = async (values) => {
    await upsertTeam(data.workspaceId, values);
    await refresh();
  };

  const deleteTeam = async (id) => {
    await removeTeam(id);
    await refresh();
  };

  const saveCommitment = async (values) => {
    const id = await upsertCommitment(data.workspaceId, values);
    await refresh();
    return id;
  };

  const deleteCommitment = async (id) => {
    await removeCommitment(id);
    await refresh();
  };

  const setProgress = async (id, progress, noteText) => {
    await saveCommitmentProgress(id, progress, noteText);
    await refresh();
  };

  const requestExtension = async (commitmentId, newDue, reason) => {
    await createExtensionRequest(data.workspaceId, user.id, commitmentId, newDue, reason);
    await refresh();
  };

  const decideExtension = async (id, approve) => {
    await decideExtensionRequest(id, approve);
    await refresh();
  };

  const saveMeeting = async (values) => {
    const meeting = await upsertMeeting(data.workspaceId, user.id, values);
    await refresh();
    return meeting;
  };

  const deleteMeeting = async (id) => {
    await removeMeeting(id);
    await refresh();
  };

  const markRead = async (id, read = true) => {
    await setNotificationRead(id, read);
    setData((d) => ({
      ...d,
      notifications: d.notifications.map((n) => (n.id === id ? { ...n, read } : n)),
    }));
  };

  const markAllRead = async () => {
    await markAllNotificationsReadRpc();
    setData((d) => ({
      ...d,
      notifications: d.notifications.map((n) => ({ ...n, read: true })),
    }));
  };

  // Visibility scope (mirrors RLS strictly on client)
  const scope = useMemo(() => {
    if (!user) return null;
    const teams = user.role === 'admin'
      ? data.teams
      : user.role === 'manager'
        ? data.teams.filter((t) => t.managerId === user.id)
        : data.teams.filter((t) => t.id === user.teamId);
    const teamIds = new Set(teams.map((t) => t.id));
    const members = data.users.filter((u) => u.role === 'employee' && teamIds.has(u.teamId));
    const commitments = user.role === 'admin'
      ? data.commitments
      : user.role === 'manager'
        ? data.commitments.filter((c) => c.ownerId === user.id || teamIds.has(c.teamId))
        : data.commitments.filter((c) => c.ownerId === user.id);
    const meetings = data.meetings.filter((m) =>
      user.role === 'admin'
      || m.attendeeIds.includes(user.id)
      || (user.role === 'manager' && (m.organizerId === user.id || teamIds.has(m.teamId))));
    const ids = new Set(commitments.map((c) => c.id));
    return {
      teams,
      members,
      commitments,
      meetings,
      extensions: data.extensions.filter((e) => ids.has(e.commitmentId)),
      notifications: data.notifications.filter((n) => n.userId === user.id),
    };
  }, [data, user]);

  const directoryById = useMemo(() => {
    const map = new Map();
    directory.forEach((p) => map.set(p.id, p));
    data.users.forEach((p) => map.set(p.id, p));
    chainNodes.forEach((c) => {
      if (!map.has(c.ownerId) && c.ownerName) map.set(c.ownerId, { id: c.ownerId, name: c.ownerName });
    });
    return map;
  }, [directory, data.users, chainNodes]);

  const teamNameById = useMemo(() => {
    const map = new Map();
    teamNames.forEach((t) => map.set(t.id, t.name));
    data.teams.forEach((t) => map.set(t.id, t.name));
    chainNodes.forEach((c) => {
      if (c.teamId && c.teamName) map.set(c.teamId, c.teamName);
    });
    return map;
  }, [teamNames, data.teams, chainNodes]);

  const nameOf = (id) => directoryById.get(id)?.name ?? 'Unassigned';
  const teamName = (id) => teamNameById.get(id) ?? 'No team';

  const emailTaken = (email, exceptId) =>
    data.users.some((u) => u.id !== exceptId && u.email.toLowerCase() === email.trim().toLowerCase());

  const value = {
    session,
    authLoading,
    dataLoading,
    authError,
    data,
    user,
    scope,
    chainNodes,
    nameOf,
    teamName,
    refresh,
    login,
    register,
    resendConfirmation,
    requestPasswordReset,
    completePasswordSetup,
    emailTaken,
    logout,
    renameCompany,
    inviteUser,
    resendInvite,
    saveUser,
    deleteUser,
    saveTeam,
    deleteTeam,
    saveCommitment,
    deleteCommitment,
    setProgress,
    requestExtension,
    decideExtension,
    saveMeeting,
    deleteMeeting,
    markRead,
    markAllRead,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
