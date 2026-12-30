import { supabase } from '../lib/supabase';
import { uid } from '../utils/helpers';

const pad = (n) => String(n).padStart(2, '0');

export function toLocalDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toLocalTime(iso) {
  if (!iso) return '09:00';
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function toStartsAt(date, time) {
  return new Date(`${date}T${time}`).toISOString();
}

export function appUrl(path = '') {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  return `${window.location.origin}${normalizedBase}${cleanPath}`;
}

const mapProfile = (r) => ({
  id: r.id,
  workspaceId: r.workspace_id,
  name: r.name,
  email: r.email ?? '',
  title: r.title ?? '',
  role: r.role,
  teamId: r.team_id ?? null,
  inviteStatus: r.invite_status ?? 'active',
});

const mapTeam = (r) => ({
  id: r.id,
  name: r.name,
  managerId: r.manager_id,
  description: r.description ?? '',
});

const mapMeeting = (r, attendeeIds) => ({
  id: r.id,
  roomCode: r.room_code,
  title: r.title,
  description: r.description ?? '',
  agenda: r.agenda ?? '',
  location: r.location ?? 'Online',
  date: toLocalDate(r.starts_at),
  time: toLocalTime(r.starts_at),
  duration: r.duration_minutes ?? 30,
  teamId: r.team_id,
  organizerId: r.organizer_id,
  status: r.status ?? undefined,
  attendeeIds: attendeeIds ?? [],
});

const mapCommitment = (r, dependsOn, notes) => ({
  id: r.id,
  title: r.title,
  description: r.description ?? '',
  ownerId: r.owner_id,
  teamId: r.team_id,
  meetingId: r.meeting_id ?? null,
  due: r.due_date,
  priority: r.priority,
  status: r.status,
  progress: r.progress,
  completedAt: r.completed_at ?? null,
  createdAt: toLocalDate(r.created_at),
  dependsOn: dependsOn ?? [],
  notes: notes ?? [],
});

const mapExtension = (r) => ({
  id: r.id,
  commitmentId: r.commitment_id,
  employeeId: r.employee_id,
  newDue: r.new_due_date,
  reason: r.reason,
  status: r.status,
  createdAt: toLocalDate(r.created_at),
});

const mapNotification = (r) => ({
  id: r.id,
  userId: r.user_id,
  type: r.type,
  message: r.message,
  date: toLocalDate(r.created_at),
  createdAt: r.created_at,
  read: r.is_read,
});

const mapChainNode = (r) => ({
  id: r.id,
  title: r.title,
  ownerId: r.owner_id,
  ownerName: r.owner_name,
  teamId: r.team_id,
  teamName: r.team_name,
  due: r.due_date,
  status: r.status,
  dependsOn: r.depends_on ?? [],
  canViewDetails: Boolean(r.can_view_details),
});

function must(error, fallback = 'Request failed') {
  if (error) throw new Error(error.message || fallback);
}

export async function invokeManageUsers(body) {
  const { data, error } = await supabase.functions.invoke('manage-users', { body });
  if (error) {
    let message = error.message || 'User management request failed';
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === 'function') {
        const parsed = await ctx.json();
        if (parsed?.error) message = parsed.error;
      }
    } catch {
      // keep default error message
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function fetchWorkspaceData(userId) {
  // Fetch own profile first
  const { data: profileRow, error: profErr } = await supabase
    .from('profiles')
    .select('id, workspace_id, name, email, title, role, team_id, invite_status')
    .eq('id', userId)
    .maybeSingle();

  must(profErr, 'Could not load profile');
  if (!profileRow) return { profile: null, data: null, chainNodes: [], directory: [], teamNames: [] };

  const profile = mapProfile(profileRow);

  // Trigger idempotent deadline alerts check on load (best effort)
  supabase.rpc('refresh_my_deadline_alerts').then(() => {}, () => {});

  const [
    wsRes,
    profilesRes,
    teamsRes,
    meetingsRes,
    attendeesRes,
    commitmentsRes,
    depsRes,
    notesRes,
    extRes,
    notifRes,
    chainRes,
    dirRes,
    teamNamesRes,
  ] = await Promise.all([
    supabase.from('workspaces').select('id, name').eq('id', profile.workspaceId).single(),
    supabase.from('profiles').select('id, workspace_id, name, email, title, role, team_id, invite_status').order('name'),
    supabase.from('teams').select('id, name, manager_id, description').order('name'),
    supabase.from('meetings').select('id, room_code, title, description, agenda, location, starts_at, duration_minutes, team_id, organizer_id, status').order('starts_at', { ascending: false }),
    supabase.from('meeting_attendees').select('meeting_id, user_id'),
    supabase.from('commitments').select('id, title, description, owner_id, team_id, meeting_id, due_date, priority, status, progress, completed_at, created_at').order('created_at', { ascending: false }),
    supabase.from('commitment_dependencies').select('commitment_id, depends_on_id'),
    supabase.from('commitment_notes').select('id, commitment_id, author_id, body, created_at').order('created_at', { ascending: true }),
    supabase.from('extension_requests').select('id, commitment_id, employee_id, new_due_date, reason, status, created_at').order('created_at', { ascending: false }),
    supabase.from('notifications').select('id, user_id, type, message, is_read, created_at').order('created_at', { ascending: false }),
    supabase.rpc('get_promise_chain'),
    supabase.rpc('get_workspace_directory'),
    supabase.rpc('get_workspace_team_names'),
  ]);

  must(wsRes.error, 'Could not load workspace');
  must(profilesRes.error, 'Could not load users');
  must(teamsRes.error, 'Could not load teams');
  must(meetingsRes.error, 'Could not load meetings');
  must(attendeesRes.error, 'Could not load meeting attendees');
  must(commitmentsRes.error, 'Could not load commitments');
  must(depsRes.error, 'Could not load commitment dependencies');
  must(notesRes.error, 'Could not load commitment notes');
  must(extRes.error, 'Could not load extension requests');
  must(notifRes.error, 'Could not load notifications');
  must(chainRes.error, 'Could not load promise chain');
  must(dirRes.error, 'Could not load directory');
  must(teamNamesRes.error, 'Could not load team names');

  const attendeesByMeeting = new Map();
  (attendeesRes.data ?? []).forEach((row) => {
    const list = attendeesByMeeting.get(row.meeting_id) ?? [];
    list.push(row.user_id);
    attendeesByMeeting.set(row.meeting_id, list);
  });

  const depsByCommitment = new Map();
  (depsRes.data ?? []).forEach((row) => {
    const list = depsByCommitment.get(row.commitment_id) ?? [];
    list.push(row.depends_on_id);
    depsByCommitment.set(row.commitment_id, list);
  });

  const notesByCommitment = new Map();
  (notesRes.data ?? []).forEach((row) => {
    const list = notesByCommitment.get(row.commitment_id) ?? [];
    list.push({ id: row.id, by: row.author_id, date: toLocalDate(row.created_at), text: row.body });
    notesByCommitment.set(row.commitment_id, list);
  });

  return {
    profile,
    data: {
      company: wsRes.data.name,
      workspaceId: wsRes.data.id,
      users: (profilesRes.data ?? []).map(mapProfile),
      teams: (teamsRes.data ?? []).map(mapTeam),
      meetings: (meetingsRes.data ?? []).map((m) => mapMeeting(m, attendeesByMeeting.get(m.id))),
      commitments: (commitmentsRes.data ?? []).map((c) => mapCommitment(c, depsByCommitment.get(c.id), notesByCommitment.get(c.id))),
      extensions: (extRes.data ?? []).map(mapExtension),
      notifications: (notifRes.data ?? []).map(mapNotification),
    },
    chainNodes: (chainRes.data ?? []).map(mapChainNode),
    directory: dirRes.data ?? [],
    teamNames: teamNamesRes.data ?? [],
  };
}

export async function renameWorkspace(workspaceId, name) {
  const { error } = await supabase.from('workspaces').update({ name }).eq('id', workspaceId);
  must(error, 'Could not rename company');
}

export async function updateOwnProfile({ id, name, title, email, password }) {
  const { error: profErr } = await supabase.from('profiles').update({ name, title }).eq('id', id);
  must(profErr, 'Could not update profile');

  let emailChangePending = false;
  if (email || password) {
    const updatePayload = {};
    if (email) updatePayload.email = email;
    if (password) updatePayload.password = password;
    const { error: authErr } = await supabase.auth.updateUser(updatePayload);
    must(authErr, 'Could not update account credentials');
    if (email) emailChangePending = true;
  }
  return { emailChangePending };
}

export async function upsertTeam(workspaceId, values) {
  const payload = {
    name: values.name,
    manager_id: values.managerId,
    description: values.description ?? '',
  };
  if (values.id) {
    const { error } = await supabase.from('teams').update(payload).eq('id', values.id);
    must(error, 'Could not update team');
  } else {
    const { error } = await supabase.from('teams').insert({ ...payload, workspace_id: workspaceId });
    must(error, 'Could not create team');
  }
}

export async function removeTeam(id) {
  const { error } = await supabase.from('teams').delete().eq('id', id);
  must(error, 'Could not delete team');
}

export async function upsertCommitment(workspaceId, values) {
  const payload = {
    title: values.title,
    description: values.description ?? '',
    owner_id: values.ownerId,
    team_id: values.teamId,
    due_date: values.due,
    priority: values.priority,
    meeting_id: values.meetingId || null,
  };

  let commitmentId = values.id;
  if (commitmentId) {
    const { error } = await supabase.from('commitments').update(payload).eq('id', commitmentId);
    must(error, 'Could not update commitment');
  } else {
    const { data, error } = await supabase
      .from('commitments')
      .insert({ ...payload, workspace_id: workspaceId, status: 'Pending', progress: 0 })
      .select('id')
      .single();
    must(error, 'Could not create commitment');
    commitmentId = data.id;
  }

  // Sync dependencies cleanly
  const desired = [...new Set(values.dependsOn ?? [])];
  const { data: existingRows, error: exErr } = await supabase
    .from('commitment_dependencies')
    .select('depends_on_id')
    .eq('commitment_id', commitmentId);
  must(exErr, 'Could not load existing dependencies');

  const existing = new Set((existingRows ?? []).map((r) => r.depends_on_id));
  const desiredSet = new Set(desired);
  const toAdd = desired.filter((d) => !existing.has(d));
  const toRemove = [...existing].filter((d) => !desiredSet.has(d));

  if (toRemove.length) {
    const { error } = await supabase
      .from('commitment_dependencies')
      .delete()
      .eq('commitment_id', commitmentId)
      .in('depends_on_id', toRemove);
    must(error, 'Could not remove dependency');
  }
  if (toAdd.length) {
    const { error } = await supabase
      .from('commitment_dependencies')
      .insert(toAdd.map((depends_on_id) => ({ commitment_id: commitmentId, depends_on_id })));
    must(error, 'Could not save dependency');
  }

  return commitmentId;
}

export async function removeCommitment(id) {
  const { error } = await supabase.from('commitments').delete().eq('id', id);
  must(error, 'Could not delete commitment');
}

export async function saveCommitmentProgress(id, progress, noteText) {
  const { error } = await supabase.rpc('update_commitment_progress', {
    p_commitment_id: id,
    p_progress: progress,
    p_note: noteText || null,
  });
  must(error, 'Could not update progress');
}

export async function createExtensionRequest(workspaceId, employeeId, commitmentId, newDue, reason) {
  const { error } = await supabase.from('extension_requests').insert({
    workspace_id: workspaceId,
    commitment_id: commitmentId,
    employee_id: employeeId,
    new_due_date: newDue,
    reason,
  });
  must(error, 'Could not submit extension request');
}

export async function decideExtensionRequest(id, approve) {
  const { error } = await supabase.rpc('decide_extension', {
    p_request_id: id,
    p_approve: approve,
  });
  must(error, 'Could not update extension request');
}

export async function upsertMeeting(workspaceId, userId, values) {
  const payload = {
    title: values.title,
    description: values.description ?? '',
    agenda: values.agenda ?? '',
    location: values.location ?? 'Online',
    starts_at: toStartsAt(values.date, values.time),
    duration_minutes: Number(values.duration ?? 30),
    team_id: values.teamId,
    status: values.status === 'Completed' || values.status === 'Cancelled' ? values.status : null,
  };

  let meetingRow;
  if (values.id) {
    const { data, error } = await supabase
      .from('meetings')
      .update(payload)
      .eq('id', values.id)
      .select('id, room_code, title, description, agenda, location, starts_at, duration_minutes, team_id, organizer_id, status')
      .single();
    must(error, 'Could not update meeting');
    meetingRow = data;
  } else {
    const roomCode = values.roomCode || `${uid('room')}${uid('k')}`;
    const { data, error } = await supabase
      .from('meetings')
      .insert({
        ...payload,
        workspace_id: workspaceId,
        organizer_id: values.organizerId || userId,
        room_code: roomCode,
      })
      .select('id, room_code, title, description, agenda, location, starts_at, duration_minutes, team_id, organizer_id, status')
      .single();
    must(error, 'Could not create meeting');
    meetingRow = data;
  }

  // Sync attendees
  const desired = [...new Set(values.attendeeIds ?? [])];
  const { data: existingRows, error: exErr } = await supabase
    .from('meeting_attendees')
    .select('user_id')
    .eq('meeting_id', meetingRow.id);
  must(exErr, 'Could not load meeting attendees');

  const existing = new Set((existingRows ?? []).map((r) => r.user_id));
  const desiredSet = new Set(desired);
  const toAdd = desired.filter((u) => !existing.has(u));
  const toRemove = [...existing].filter((u) => !desiredSet.has(u));

  if (toRemove.length) {
    const { error } = await supabase
      .from('meeting_attendees')
      .delete()
      .eq('meeting_id', meetingRow.id)
      .in('user_id', toRemove);
    must(error, 'Could not remove attendees');
  }
  if (toAdd.length) {
    const { error } = await supabase
      .from('meeting_attendees')
      .insert(toAdd.map((user_id) => ({ meeting_id: meetingRow.id, user_id })));
    must(error, 'Could not add attendees');
  }

  return mapMeeting(meetingRow, desired);
}

export async function removeMeeting(id) {
  const { error } = await supabase.from('meetings').delete().eq('id', id);
  must(error, 'Could not delete meeting');
}

export async function setNotificationRead(id, read) {
  const { error } = await supabase.from('notifications').update({ is_read: read }).eq('id', id);
  must(error, 'Could not update notification');
}

export async function markAllNotificationsReadRpc() {
  const { error } = await supabase.rpc('mark_all_notifications_read');
  must(error, 'Could not mark notifications read');
}

export async function requestLiveKitToken(meetingId) {
  const { data, error } = await supabase.functions.invoke('livekit-token', {
    body: { meetingId },
  });
  if (error) {
    let message = error.message || 'Could not authorize meeting connection.';
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === 'function') {
        const parsed = await ctx.json();
        if (parsed?.error) message = parsed.error;
      }
    } catch {
      // keep default error message
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  if (!data?.token || !data?.url) {
    throw new Error('Meeting server returned an incomplete connection response.');
  }
  return data;
}
