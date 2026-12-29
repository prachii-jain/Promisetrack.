// Public Jitsi Meet room helpers.
// For production reliability, consider JaaS (backend JWT) or a self-hosted Jitsi server.
export const JITSI_DOMAIN = 'meet.jit.si';
export const roomName = (m) => `PromiseTrack-${m.roomCode || m.id}`;
export const inviteLink = (m) => `https://${JITSI_DOMAIN}/${encodeURIComponent(roomName(m))}`;

/** Opens a Jitsi meeting in a new browser tab and reports popup blocking without reverse-tabnabbing. */
export function openMeetingTab(m, onBlocked) {
  const url = inviteLink(m);
  const popup = window.open(url, '_blank');
  if (!popup) {
    onBlocked?.(url);
    return false;
  }
  try {
    popup.opener = null;
  } catch {
    // ignore cross-origin restriction
  }
  return true;
}
