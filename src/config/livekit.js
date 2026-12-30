// LiveKit meeting room helpers.
// Tokens are ALWAYS minted server-side by the `livekit-token` Supabase Edge Function.
// Never store LIVEKIT_API_SECRET or generate tokens in frontend code.

export const roomName = (m) => `PromiseTrack-${m.roomCode || m.id}`;

export const meetingRoomPath = (role, m) => `/${role}/meetings/${encodeURIComponent(m.id)}/room`;

function basePrefix() {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

/** Full in-app meeting room URL respecting Vite/GitHub Pages BASE_URL. */
export const meetingRoomUrl = (role, m) =>
  `${window.location.origin}${basePrefix()}${encodeURIComponent(role)}/meetings/${encodeURIComponent(m.id)}/room`;

/** Role-agnostic in-app link that routes authorized users to their dashboard's meeting room. */
export const inviteLink = (m) =>
  `${window.location.origin}${basePrefix()}meetings/${encodeURIComponent(m.id)}/room`;
