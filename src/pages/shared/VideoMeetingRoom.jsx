import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  VideoTrack,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
} from '@livekit/components-react';
import { ConnectionState, DisconnectReason, RoomEvent, Track } from 'livekit-client';
import {
  AlertTriangle,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  PhoneOff,
  Users,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { Button, Logo } from '../../components/ui';
import { useNavigate, useParams } from 'react-router-dom';
import { inviteLink, roomName as getRoomName } from '../../config/livekit';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { supabase } from '../../lib/supabase';
import { requestLiveKitToken } from '../../services/api';
import { canJoin } from '../../utils/meetings';

const STATUS_POLL_MS = 5000;
const CLOSE_CHECK_DELAY_MS = 300;
const FALLBACK_REDIRECT_MS = 1800;

const EXIT_COPY = {
  ended: {
    title: 'This meeting has ended',
    closing: 'Closing this tab…',
    blocked: 'Your browser did not allow this tab to close automatically. Returning to Meetings…',
  },
  cancelled: {
    title: 'This meeting was cancelled',
    closing: 'Closing this tab…',
    blocked: 'Your browser did not allow this tab to close automatically. Returning to Meetings…',
  },
  left: {
    title: 'You left the meeting',
    closing: 'Closing this tab…',
    blocked: 'Your browser did not allow this tab to close automatically. Returning to Meetings…',
  },
};

function disconnectMessageFor(reason) {
  if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
    return 'You were removed from the meeting.';
  }
  if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
    return 'You joined this meeting from another tab or device.';
  }
  if (reason === DisconnectReason.SERVER_SHUTDOWN) {
    return 'The meeting server restarted. Please try joining again.';
  }
  return 'You were disconnected from the meeting.';
}

function initialsOf(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';
}

function parseRole(metadata) {
  if (!metadata) return '';
  try {
    const parsed = JSON.parse(metadata);
    return typeof parsed?.role === 'string' ? parsed.role : '';
  } catch {
    return '';
  }
}

function formatDeviceError(failure, kind) {
  const label = kind === 'audioinput'
    ? 'microphone'
    : kind === 'videoinput'
      ? 'camera'
      : 'camera or microphone';
  if (failure === 'PermissionDenied') {
    return `Permission to use your ${label} was denied. Allow access in your browser settings to enable it.`;
  }
  if (failure === 'NotFound') {
    return `No ${label} device was detected on this device.`;
  }
  if (failure === 'DeviceInUse') {
    return `Your ${label} is currently being used by another application.`;
  }
  return `Unable to access your ${label}. Check your browser permissions and device settings.`;
}

function gridColsClass(count) {
  if (count <= 1) return 'grid-cols-1 max-w-4xl';
  if (count === 2) return 'grid-cols-1 md:grid-cols-2 max-w-6xl';
  if (count <= 4) return 'grid-cols-2 sm:grid-cols-2 max-w-6xl';
  if (count <= 6) return 'grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 max-w-7xl';
  return 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 max-w-7xl';
}

function compactStripGridClass(count) {
  if (count <= 1) return 'grid-cols-1 max-w-56 mx-auto sm:max-w-xs';
  if (count === 2) return 'grid-cols-2 sm:max-w-xl sm:mx-auto';
  if (count === 3) return 'grid-cols-2 sm:grid-cols-3';
  if (count === 4) return 'grid-cols-2 sm:grid-cols-4';
  return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4';
}

function sortCameraTracksStable(tracks) {
  return [...tracks].sort((a, b) => {
    const pA = a.participant;
    const pB = b.participant;
    if (pA.isLocal !== pB.isLocal) return pA.isLocal ? -1 : 1;
    const tA = pA.joinedAt instanceof Date ? pA.joinedAt.getTime() : 0;
    const tB = pB.joinedAt instanceof Date ? pB.joinedAt.getTime() : 0;
    if (tA !== tB) return tA - tB;
    return String(pA.identity || '').localeCompare(String(pB.identity || ''));
  });
}

function ParticipantTile({
  trackRef,
  isScreenShare = false,
  compact = false,
  fullSpanMobile = false,
  centerHalfMobile = false,
}) {
  const participant = trackRef.participant;
  const displayName = participant.name || participant.identity || 'Participant';
  const role = parseRole(participant.metadata);
  const isLocal = participant.isLocal;
  const isSpeaking = participant.isSpeaking && !isScreenShare;
  const hasVideo = Boolean(
    trackRef.publication
    && !trackRef.publication.isMuted
    && trackRef.publication.track,
  );
  const micEnabled = participant.isMicrophoneEnabled;
  const layoutClass = centerHalfMobile
    ? 'col-span-2 w-[calc(50%-0.25rem)] justify-self-center sm:col-span-1 sm:w-full'
    : fullSpanMobile
      ? 'col-span-2 w-full sm:col-span-1'
      : 'w-full';
  const sizeClass = compact
    ? 'aspect-[4/3] sm:aspect-video lg:shrink-0'
    : isScreenShare
      ? 'h-full min-h-[240px]'
      : fullSpanMobile
        ? 'aspect-video sm:min-h-[160px]'
        : 'aspect-[4/3] sm:aspect-video sm:min-h-[160px]';

  return (
    <div
      className={`relative flex min-w-0 overflow-hidden rounded-2xl border bg-navy-800 shadow-sm transition ${layoutClass} ${
        isSpeaking ? 'border-emerald-400 ring-2 ring-emerald-400/40' : 'border-white/10'
      } ${sizeClass}`}
    >
      {hasVideo ? (
        <VideoTrack
          trackRef={trackRef}
          className={`h-full w-full ${
            isScreenShare ? 'bg-slate-950 object-contain' : 'bg-navy-900 object-contain sm:bg-transparent sm:object-cover'
          } ${isLocal && !isScreenShare ? '-scale-x-100' : ''}`}
        />
      ) : (
        <div
          className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-navy-800 to-navy-900 ${
            compact ? 'gap-1 p-2' : 'gap-1.5 p-2.5 sm:gap-2 sm:p-4'
          }`}
        >
          <span
            className={`flex items-center justify-center rounded-full bg-navy-600 font-bold text-white shadow-inner ring-2 ring-white/15 ${
              compact ? 'size-9 text-xs sm:size-10 sm:text-sm' : 'size-12 text-base sm:size-20 sm:text-2xl'
            }`}
          >
            {initialsOf(displayName)}
          </span>
          {!compact && <span className="truncate text-[11px] text-slate-300 sm:text-xs">Camera off</span>}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1.5 bg-gradient-to-t from-navy-900/90 via-navy-900/40 to-transparent px-2 py-1.5 sm:gap-2 sm:px-3 sm:py-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-white sm:text-xs">
          <span className="truncate">
            {isScreenShare ? `${displayName} · Screen` : `${displayName}${isLocal ? ' (You)' : ''}`}
          </span>
          {!isScreenShare && role && (
            <span className="hidden rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold capitalize text-sky-200 sm:inline">
              {role}
            </span>
          )}
        </span>
        {!isScreenShare && (
          <span
            aria-label={micEnabled ? 'Microphone on' : 'Microphone muted'}
            className={`flex size-5 shrink-0 items-center justify-center rounded-full sm:size-6 ${
              micEnabled ? 'bg-emerald-500/80 text-white' : 'bg-red-600/90 text-white'
            }`}
          >
            {micEnabled ? <Mic size={12} /> : <MicOff size={12} />}
          </span>
        )}
      </div>
    </div>
  );
}

function ConnectionBadge({ state }) {
  const styles = {
    [ConnectionState.Connected]: ['bg-emerald-500/20 text-emerald-200', 'bg-emerald-400', 'Connected'],
    [ConnectionState.Connecting]: ['bg-amber-500/20 text-amber-200', 'bg-amber-400 animate-pulse', 'Connecting'],
    [ConnectionState.Reconnecting]: ['bg-amber-500/20 text-amber-200', 'bg-amber-400 animate-pulse', 'Reconnecting'],
    [ConnectionState.Disconnected]: ['bg-red-500/20 text-red-200', 'bg-red-400', 'Disconnected'],
  };
  const [wrap, dot, label] = styles[state] ?? ['bg-white/10 text-slate-200', 'bg-slate-400', 'Connecting'];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${wrap}`}>
      <span className={`size-2 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

const UNSUPPORTED_SHARE_MSG =
  "Screen sharing isn't supported on Android browsers. You can view shared screens, but use a laptop or desktop to share your screen.";

function shareKeyOf(trackRef) {
  return trackRef.publication?.trackSid ?? `${trackRef.participant.identity}-${trackRef.source}`;
}

function ActiveMeetingUI({ meeting, onLeave, onCopyLink, onNotify, deviceError, onClearDeviceError, onDeviceError }) {
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const participants = useParticipants();
  const {
    localParticipant,
    isMicrophoneEnabled,
    isCameraEnabled,
    isScreenShareEnabled,
  } = useLocalParticipant();

  const [toggling, setToggling] = useState({ mic: false, cam: false, screen: false });
  const [selectedShareKey, setSelectedShareKey] = useState(null);
  const [hideSelfPreview, setHideSelfPreview] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const stageRef = useRef(null);
  const unmountingRef = useRef(false);
  const localLeaveRef = useRef(false);

  const canScreenShare = useMemo(
    () => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function',
    [],
  );
  const canFullscreen = useMemo(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenEnabled),
    [],
  );

  const screenTracks = useTracks(
    [{ source: Track.Source.ScreenShare, withPlaceholder: false }],
    { onlySubscribed: false },
  );
  const rawCameraTracks = useTracks(
    [{ source: Track.Source.Camera, withPlaceholder: true }],
    { onlySubscribed: false },
  );
  const cameraTracks = useMemo(
    () => sortCameraTracksStable(rawCameraTracks),
    [rawCameraTracks],
  );

  const activeScreenShare = useMemo(() => {
    if (!screenTracks.length) return null;
    if (selectedShareKey) {
      const match = screenTracks.find((t) => shareKeyOf(t) === selectedShareKey);
      if (match) return match;
    }
    return screenTracks.find((t) => !t.participant.isLocal) ?? screenTracks[0];
  }, [screenTracks, selectedShareKey]);

  const isViewingOwnShare = Boolean(activeScreenShare?.participant?.isLocal);

  useEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
    };
  }, []);

  // Keep local fullscreen button synced with native Escape / browser fullscreen exit.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(stageRef.current && document.fullscreenElement === stageRef.current));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  // Synchronize UI state when the user clicks the browser's native "Stop sharing" button.
  useEffect(() => {
    if (!room) return undefined;
    const onLocalTrackUnpublished = (publication) => {
      if (publication?.source !== Track.Source.ScreenShare) return;
      setHideSelfPreview(false);
      setSelectedShareKey((prev) => (prev && prev === publication.trackSid ? null : prev));
      if (typeof document !== 'undefined' && stageRef.current && document.fullscreenElement === stageRef.current) {
        document.exitFullscreen?.().catch(() => {});
      }
      if (!unmountingRef.current) {
        onNotify?.('Screen sharing stopped');
      }
    };
    room.on(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished);
    return () => {
      room.off(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished);
    };
  }, [room, onNotify]);

  // Exit fullscreen gracefully if all screen shares end while fullscreen is active.
  useEffect(() => {
    if (!activeScreenShare && typeof document !== 'undefined' && stageRef.current && document.fullscreenElement === stageRef.current) {
      document.exitFullscreen?.().catch(() => {});
    }
  }, [activeScreenShare]);

  const toggleFullscreen = useCallback(async () => {
    if (!canFullscreen || !stageRef.current) return;
    try {
      if (document.fullscreenElement === stageRef.current) {
        await document.exitFullscreen();
      } else {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      onDeviceError('Unable to toggle fullscreen mode in this browser.');
    }
  }, [canFullscreen, onDeviceError]);

  const toggleMic = useCallback(async () => {
    setToggling((s) => ({ ...s, mic: true }));
    onClearDeviceError();
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch (err) {
      onDeviceError(err?.name === 'NotAllowedError'
        ? formatDeviceError('PermissionDenied', 'audioinput')
        : err?.message || 'Could not toggle microphone.');
    } finally {
      setToggling((s) => ({ ...s, mic: false }));
    }
  }, [localParticipant, isMicrophoneEnabled, onClearDeviceError, onDeviceError]);

  const toggleCamera = useCallback(async () => {
    setToggling((s) => ({ ...s, cam: true }));
    onClearDeviceError();
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled);
    } catch (err) {
      onDeviceError(err?.name === 'NotAllowedError'
        ? formatDeviceError('PermissionDenied', 'videoinput')
        : err?.message || 'Could not toggle camera.');
    } finally {
      setToggling((s) => ({ ...s, cam: false }));
    }
  }, [localParticipant, isCameraEnabled, onClearDeviceError, onDeviceError]);

  const toggleScreenShare = useCallback(async () => {
    if (!canScreenShare) {
      onDeviceError(UNSUPPORTED_SHARE_MSG);
      return;
    }
    setToggling((s) => ({ ...s, screen: true }));
    onClearDeviceError();
    try {
      if (isScreenShareEnabled) {
        await localParticipant.setScreenShareEnabled(false);
        return;
      }
      try {
        await localParticipant.setScreenShareEnabled(true, {
          audio: true,
          selfBrowserSurface: 'exclude',
        });
      } catch (firstErr) {
        // Retry with minimal options only when browser rejects audio/surface capture options.
        if (firstErr?.name === 'TypeError' || firstErr?.name === 'OverconstrainedError') {
          await localParticipant.setScreenShareEnabled(true);
        } else {
          throw firstErr;
        }
      }
      setHideSelfPreview(false);
      onNotify?.('Screen sharing started');
    } catch (err) {
      if (err?.name === 'AbortError') {
        // User dismissed the browser's share picker cleanly — no error banner needed.
      } else if (err?.name === 'NotAllowedError') {
        onDeviceError('Screen sharing was cancelled or permission was denied. Allow screen recording permission in your browser settings and try again.');
      } else if (err?.name === 'NotSupportedError') {
        onDeviceError(UNSUPPORTED_SHARE_MSG);
      } else if (err?.name === 'InvalidStateError') {
        onDeviceError('Screen sharing is not available right now. Please try again.');
      } else {
        onDeviceError(err?.message || 'Could not toggle screen sharing.');
      }
    } finally {
      setToggling((s) => ({ ...s, screen: false }));
    }
  }, [canScreenShare, localParticipant, isScreenShareEnabled, onClearDeviceError, onDeviceError, onNotify]);

  const handleLeave = useCallback(() => {
    if (localLeaveRef.current) return;
    localLeaveRef.current = true;
    unmountingRef.current = true;
    room.disconnect().catch(() => {});
    onLeave();
  }, [room, onLeave]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-navy-900 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden sm:block"><Logo light /></div>
          <div className="min-w-0 border-white/15 sm:border-l sm:pl-3">
            <h1 className="truncate text-sm font-bold text-white sm:text-base">{meeting.title}</h1>
            <p className="truncate text-xs text-slate-300">Room: {getRoomName(meeting)}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ConnectionBadge state={connectionState} />
          <span
            className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-white"
            aria-label={`${participants.length} participant${participants.length === 1 ? '' : 's'}`}
          >
            <Users size={13} />
            {participants.length}
          </span>
          <button
            type="button"
            onClick={onCopyLink}
            title="Copy meeting link"
            aria-label="Copy meeting link"
            className="hidden items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/10 sm:inline-flex"
          >
            <Copy size={14} /> Copy link
          </button>
        </div>
      </header>

      {/* Banners */}
      <div className="px-4 pt-2 empty:hidden">
        <StartAudio
          label="Click to enable meeting audio"
          className="mb-2 flex w-full items-center justify-center gap-2 rounded-lg bg-navy-600 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-500"
        />
        {isScreenShareEnabled && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-400/40 bg-emerald-600/20 px-3 py-2 text-xs text-emerald-100">
            <span className="flex items-center gap-2 font-semibold">
              <span className="size-2 animate-pulse rounded-full bg-emerald-400" />
              You are sharing your screen
            </span>
            <div className="flex items-center gap-2">
              {isViewingOwnShare && (
                <button
                  type="button"
                  onClick={() => setHideSelfPreview((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-white/10 px-2.5 py-1 font-semibold text-white hover:bg-white/20"
                >
                  {hideSelfPreview ? <><Eye size={12} /> Show preview</> : <><EyeOff size={12} /> Hide preview</>}
                </button>
              )}
              <button
                type="button"
                disabled={toggling.screen}
                onClick={toggleScreenShare}
                className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700"
              >
                <MonitorOff size={12} /> Stop sharing
              </button>
            </div>
          </div>
        )}
        {deviceError && (
          <div
            role="alert"
            className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-100"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              {deviceError}
            </span>
            <button type="button" onClick={onClearDeviceError} className="shrink-0 underline">
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Stage / Participant Grid */}
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden p-3 sm:p-4">
        {connectionState === ConnectionState.Connecting || connectionState === ConnectionState.Disconnected ? (
          <div className="m-auto flex flex-col items-center gap-3 text-slate-200">
            <Loader2 size={32} className="animate-spin text-sky-300" />
            <p className="text-sm font-medium">Connecting to meeting…</p>
          </div>
        ) : activeScreenShare ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
            <div className="flex min-h-[260px] min-w-0 flex-1 flex-col gap-2">
              {screenTracks.length > 1 && (
                <div role="tablist" aria-label="Shared screens" className="flex flex-wrap gap-1.5">
                  {screenTracks.map((trackRef) => {
                    const key = shareKeyOf(trackRef);
                    const active = key === shareKeyOf(activeScreenShare);
                    const label = trackRef.participant.isLocal
                      ? 'Your screen'
                      : `${trackRef.participant.name || trackRef.participant.identity}'s screen`;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedShareKey(key)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white/10 text-slate-200 hover:bg-white/20'
                        }`}
                      >
                        <Monitor size={12} />
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div
                ref={stageRef}
                className="relative flex min-h-[240px] flex-1 overflow-hidden rounded-2xl bg-slate-950"
              >
                {isViewingOwnShare && hideSelfPreview ? (
                  <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-6 text-center">
                    <span className="flex size-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300">
                      <Monitor size={28} />
                    </span>
                    <p className="text-sm font-semibold text-white">Your screen is visible to other participants.</p>
                    <p className="text-xs text-slate-400">Preview is hidden to avoid mirror clutter.</p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setHideSelfPreview(false)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
                      >
                        <Eye size={14} /> Show preview
                      </button>
                      <button
                        type="button"
                        disabled={toggling.screen}
                        onClick={toggleScreenShare}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        <MonitorOff size={14} /> Stop sharing
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <ParticipantTile trackRef={activeScreenShare} isScreenShare />
                    {canFullscreen && (
                      <button
                        type="button"
                        onClick={toggleFullscreen}
                        aria-label={isFullscreen ? 'Exit fullscreen' : 'View screen share in fullscreen'}
                        title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                        className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-lg bg-navy-900/80 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-navy-800"
                      >
                        {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                        <span className="hidden sm:inline">{isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div
              className={`grid w-full gap-2 ${compactStripGridClass(cameraTracks.length)} lg:mx-0 lg:flex lg:w-60 lg:max-w-none lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden`}
            >
              {cameraTracks.map((trackRef, idx) => {
                const count = cameraTracks.length;
                const centerHalfMobile = count > 2 && count % 2 === 1 && idx === count - 1;
                return (
                  <ParticipantTile
                    key={shareKeyOf(trackRef)}
                    trackRef={trackRef}
                    compact
                    centerHalfMobile={centerHalfMobile}
                  />
                );
              })}
            </div>
          </div>
        ) : (
          <div className={`mx-auto my-auto grid w-full gap-2 sm:gap-3 ${gridColsClass(cameraTracks.length)}`}>
            {cameraTracks.map((trackRef, idx) => {
              const count = cameraTracks.length;
              const isLastOdd = count > 2 && count % 2 === 1 && idx === count - 1;
              return (
                <ParticipantTile
                  key={shareKeyOf(trackRef)}
                  trackRef={trackRef}
                  fullSpanMobile={count === 3 && isLastOdd}
                  centerHalfMobile={count > 3 && isLastOdd}
                />
              );
            })}
          </div>
        )}
      </main>

      {/* Bottom Controls */}
      <footer className="flex flex-wrap items-center justify-center gap-2 border-t border-white/10 bg-navy-900 px-4 py-3 sm:gap-3">
        <button
          type="button"
          onClick={toggleMic}
          disabled={toggling.mic}
          aria-pressed={!isMicrophoneEnabled}
          aria-label={isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
            isMicrophoneEnabled
              ? 'bg-white/10 text-white hover:bg-white/20'
              : 'bg-red-600 text-white hover:bg-red-700'
          }`}
        >
          {isMicrophoneEnabled ? <Mic size={18} /> : <MicOff size={18} />}
          <span className="hidden sm:inline">{isMicrophoneEnabled ? 'Mute' : 'Unmute'}</span>
        </button>

        <button
          type="button"
          onClick={toggleCamera}
          disabled={toggling.cam}
          aria-pressed={!isCameraEnabled}
          aria-label={isCameraEnabled ? 'Turn camera off' : 'Turn camera on'}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
            isCameraEnabled
              ? 'bg-white/10 text-white hover:bg-white/20'
              : 'bg-red-600 text-white hover:bg-red-700'
          }`}
        >
          {isCameraEnabled ? <Video size={18} /> : <VideoOff size={18} />}
          <span className="hidden sm:inline">{isCameraEnabled ? 'Stop video' : 'Start video'}</span>
        </button>

        <button
          type="button"
          onClick={toggleScreenShare}
          disabled={toggling.screen}
          aria-disabled={!canScreenShare}
          aria-pressed={isScreenShareEnabled}
          aria-label={isScreenShareEnabled ? 'Stop sharing screen' : 'Share screen'}
          title={
            canScreenShare
              ? (isScreenShareEnabled ? 'Stop sharing screen' : 'Share screen')
              : 'Screen sharing is not supported in this mobile browser (you can still view shared screens)'
          }
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
            isScreenShareEnabled
              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
              : !canScreenShare
                ? 'bg-white/10 text-slate-300 opacity-60 hover:bg-white/15'
                : 'bg-white/10 text-white hover:bg-white/20'
          }`}
        >
          {toggling.screen ? (
            <Loader2 size={18} className="animate-spin" />
          ) : isScreenShareEnabled ? (
            <MonitorOff size={18} />
          ) : (
            <Monitor size={18} />
          )}
          <span className="hidden sm:inline">{isScreenShareEnabled ? 'Stop sharing' : 'Share screen'}</span>
          {isScreenShareEnabled && <span className="size-2 animate-pulse rounded-full bg-white" aria-hidden="true" />}
        </button>

        <span className="hidden items-center gap-1 px-1 text-xs text-slate-400 md:inline-flex">
          <Volume2 size={14} /> LiveKit
        </span>

        <Button variant="danger" onClick={handleLeave} className="!rounded-xl !px-5 !py-2.5">
          <PhoneOff size={18} /> Leave meeting
        </Button>
      </footer>

      <RoomAudioRenderer />
    </div>
  );
}

export default function VideoMeetingRoom() {
  const { meetingId } = useParams();
  const { user, scope } = useApp();
  const navigate = useNavigate();
  const toast = useToast();

  const m = scope.meetings.find((x) => x.id === meetingId);
  const [allowed] = useState(() => Boolean(m && canJoin(m)));
  const [stage, setStage] = useState('prejoin'); // prejoin | loading | live | error | closing
  const [camEnabled, setCamEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [conn, setConn] = useState(null); // { token, url, roomName }
  const [errorMsg, setErrorMsg] = useState('');
  const [deviceError, setDeviceError] = useState('');
  const [exitReason, setExitReason] = useState('left'); // left | ended | cancelled
  const [closeBlocked, setCloseBlocked] = useState(false);

  const mountedRef = useRef(false);
  const leavingRef = useRef(false);
  const exitTriggeredRef = useRef(false);
  const navigatedRef = useRef(false);
  const closeCheckTimerRef = useRef(null);
  const redirectTimerRef = useRef(null);

  const clearExitTimers = useCallback(() => {
    if (closeCheckTimerRef.current) {
      clearTimeout(closeCheckTimerRef.current);
      closeCheckTimerRef.current = null;
    }
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
  }, []);

  const navigateToMeetings = useCallback(() => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;
    leavingRef.current = true;
    clearExitTimers();
    navigate(`/${user.role}/meetings`, { replace: true });
  }, [clearExitTimers, navigate, user.role]);

  const exitMeeting = useCallback((reason = 'left') => {
    if (exitTriggeredRef.current) return;
    exitTriggeredRef.current = true;
    leavingRef.current = true;
    clearExitTimers();
    setExitReason(reason);
    setCloseBlocked(false);
    setConn(null);
    setStage('closing');

    // Attempt to close synchronously so click-initiated leaves keep the user gesture.
    try {
      window.close();
    } catch {
      // Browser blocked closing — fall through to same-tab message + redirect.
    }

    closeCheckTimerRef.current = setTimeout(() => {
      closeCheckTimerRef.current = null;
      if (!mountedRef.current || window.closed) return;
      setCloseBlocked(true);
      redirectTimerRef.current = setTimeout(() => {
        redirectTimerRef.current = null;
        if (!mountedRef.current || window.closed) return;
        navigateToMeetings();
      }, FALLBACK_REDIRECT_MS);
    }, CLOSE_CHECK_DELAY_MS);
  }, [clearExitTimers, navigateToMeetings]);

  const back = useCallback(() => {
    navigateToMeetings();
  }, [navigateToMeetings]);

  useEffect(() => {
    mountedRef.current = true;
    const onPageHide = () => clearExitTimers();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', onPageHide);
      clearExitTimers();
    };
  }, [clearExitTimers]);

  // React immediately if meeting status updates in app state (e.g. same-tab/context refresh).
  useEffect(() => {
    if (!allowed || !m || stage === 'closing') return;
    if (m.status === 'Completed') {
      exitMeeting('ended');
    } else if (m.status === 'Cancelled') {
      exitMeeting('cancelled');
    }
  }, [allowed, m, stage, exitMeeting]);

  // Poll the meeting row while active so host-ended/cancelled/expired meetings exit all participants.
  useEffect(() => {
    if (!allowed || !meetingId || stage === 'closing') return undefined;
    let cancelled = false;
    let checking = false;

    const checkMeetingStatus = async () => {
      if (cancelled || checking || exitTriggeredRef.current) return;
      checking = true;
      try {
        const { data: row, error } = await supabase
          .from('meetings')
          .select('id, status, starts_at, duration_minutes')
          .eq('id', meetingId)
          .maybeSingle();
        if (cancelled || exitTriggeredRef.current || error) return;
        if (!row || row.status === 'Completed') {
          exitMeeting('ended');
          return;
        }
        if (row.status === 'Cancelled') {
          exitMeeting('cancelled');
          return;
        }
        const startMs = new Date(row.starts_at).getTime();
        const endMs = startMs + (row.duration_minutes > 0 ? row.duration_minutes : 30) * 60_000;
        if (!Number.isNaN(endMs) && Date.now() >= endMs) {
          exitMeeting('ended');
        }
      } catch {
        // Ignore transient network errors while polling; LiveKit handles connectivity drops.
      } finally {
        checking = false;
      }
    };

    const intervalId = setInterval(checkMeetingStatus, STATUS_POLL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkMeetingStatus();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [allowed, meetingId, stage, exitMeeting]);

  const copyLink = useCallback(() => {
    if (!m) return;
    navigator.clipboard.writeText(inviteLink(m)).then(
      () => toast('Meeting link copied'),
      () => toast('Select the link and copy it', 'error'),
    );
  }, [m, toast]);

  const join = useCallback(async () => {
    if (!m || exitTriggeredRef.current) return;
    if (!navigator.onLine) {
      setErrorMsg('You appear to be offline. Check your internet connection and try again.');
      setStage('error');
      return;
    }
    leavingRef.current = false;
    setErrorMsg('');
    setDeviceError('');
    setStage('loading');
    try {
      const data = await requestLiveKitToken(m.id);
      if (!mountedRef.current || exitTriggeredRef.current) return;
      setConn(data);
      setStage('live');
    } catch (err) {
      if (!mountedRef.current || exitTriggeredRef.current) return;
      setErrorMsg(err?.message || 'Unable to join the meeting right now.');
      setStage('error');
    }
  }, [m]);

  const handleRoomError = useCallback((err) => {
    if (leavingRef.current || exitTriggeredRef.current) return;
    setErrorMsg(err?.message || 'Connection to the video server failed. Please try again.');
    setConn(null);
    setStage('error');
  }, []);

  const handleDisconnected = useCallback((reason) => {
    if (leavingRef.current || exitTriggeredRef.current) return;
    if (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED) {
      exitMeeting('ended');
      return;
    }
    if (reason === DisconnectReason.CLIENT_INITIATED) {
      exitMeeting('left');
      return;
    }
    setConn(null);
    setErrorMsg(disconnectMessageFor(reason));
    setStage('error');
  }, [exitMeeting]);

  const handleMediaFailure = useCallback((failure, kind) => {
    const msg = formatDeviceError(failure, kind);
    setDeviceError(msg);
    toast(msg, 'error');
  }, [toast]);

  const handleLeaveClick = useCallback(() => {
    exitMeeting('left');
  }, [exitMeeting]);

  if (stage === 'closing') {
    const copy = EXIT_COPY[exitReason] ?? EXIT_COPY.left;
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-navy-900 p-6 text-center text-white">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-navy-800 p-6 shadow-xl">
          <div className="flex justify-center"><Logo light /></div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-white">{copy.title}</h1>
            <p className="text-sm text-slate-300" role="status">
              {closeBlocked ? copy.blocked : copy.closing}
            </p>
          </div>
          {!closeBlocked ? (
            <div className="flex justify-center pt-1">
              <Loader2 size={24} className="animate-spin text-sky-300" />
            </div>
          ) : (
            <Button className="w-full" onClick={navigateToMeetings}>
              Go to Meetings
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (!m || !allowed) {
    return (
      <div className="card">
        <p className="mb-3">You can join only an ongoing meeting you have access to.</p>
        <Button onClick={back}>Back to meetings</Button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-navy-900 text-white">
      {stage === 'live' && conn ? (
        <LiveKitRoom
          token={conn.token}
          serverUrl={conn.url}
          connect
          audio={micEnabled}
          video={camEnabled}
          options={{
            adaptiveStream: true,
            dynacast: true,
          }}
          onError={handleRoomError}
          onDisconnected={handleDisconnected}
          onMediaDeviceFailure={handleMediaFailure}
          className="flex min-h-0 flex-1 flex-col"
        >
          <ActiveMeetingUI
            meeting={m}
            onLeave={handleLeaveClick}
            onCopyLink={copyLink}
            onNotify={toast}
            deviceError={deviceError}
            onClearDeviceError={() => setDeviceError('')}
            onDeviceError={setDeviceError}
          />
        </LiveKitRoom>
      ) : (
        <>
          <header className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="hidden sm:block"><Logo light /></div>
              <h1 className="truncate font-bold">{m.title}</h1>
            </div>
            <Button variant="secondary" onClick={back} className="!border-white/20 !bg-white/10 !text-white hover:!bg-white/20">
              Back to meetings
            </Button>
          </header>

          <main className="m-auto w-full max-w-md space-y-4 p-4">
            <div className="rounded-2xl border border-white/10 bg-navy-800 p-6 shadow-xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">Ready to join</p>
              <h2 className="mt-1 text-xl font-bold text-white">{m.title}</h2>
              <p className="mt-1 text-xs text-slate-300">Joining as {user.name} · Room {getRoomName(m)}</p>

              {stage === 'error' && errorMsg && (
                <p role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-red-400/40 bg-red-600/20 p-3 text-sm text-red-100">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <span>{errorMsg}</span>
                </p>
              )}

              <div className="mt-5 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setMicEnabled((v) => !v)}
                  aria-pressed={!micEnabled}
                  className={`flex flex-1 flex-col items-center gap-1.5 rounded-xl border p-3 text-xs font-semibold transition ${
                    micEnabled
                      ? 'border-white/15 bg-white/10 text-white hover:bg-white/15'
                      : 'border-red-500/60 bg-red-600/20 text-red-100'
                  }`}
                >
                  {micEnabled ? <Mic size={20} /> : <MicOff size={20} />}
                  {micEnabled ? 'Mic on' : 'Mic muted'}
                </button>
                <button
                  type="button"
                  onClick={() => setCamEnabled((v) => !v)}
                  aria-pressed={!camEnabled}
                  className={`flex flex-1 flex-col items-center gap-1.5 rounded-xl border p-3 text-xs font-semibold transition ${
                    camEnabled
                      ? 'border-white/15 bg-white/10 text-white hover:bg-white/15'
                      : 'border-red-500/60 bg-red-600/20 text-red-100'
                  }`}
                >
                  {camEnabled ? <Video size={20} /> : <VideoOff size={20} />}
                  {camEnabled ? 'Camera on' : 'Camera off'}
                </button>
              </div>

              <div className="mt-5 space-y-2">
                <Button className="w-full" disabled={stage === 'loading'} onClick={join}>
                  {stage === 'loading' ? (
                    <>
                      <Loader2 size={16} className="animate-spin" /> Joining meeting…
                    </>
                  ) : stage === 'error' ? 'Try again' : 'Join call'}
                </Button>
                <button
                  type="button"
                  onClick={copyLink}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <Copy size={15} /> Copy invite link
                </button>
              </div>
            </div>
          </main>
        </>
      )}
    </div>
  );
}
