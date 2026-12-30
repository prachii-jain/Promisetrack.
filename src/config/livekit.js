// LiveKit meeting room helpers.
// Tokens are ALWAYS minted server-side by the `livekit-token` Supabase Edge Function.
// Never store LIVEKIT_API_SECRET or generate tokens in frontend code.

export const roomName = (m) => `PromiseTrack-${m.roomCode || m.id}`;

export const meetingRoomPath = (role, m) => `/${role}/meetings/${m.id}/room`;

/** Role-agnostic in-app link that routes authorized users to their dashboard's meeting room. */
export function inviteLink(m) {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${window.location.origin}${normalizedBase}meetings/${encodeURIComponent(m.id)}/room`;
}
