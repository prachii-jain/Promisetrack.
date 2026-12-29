import { useNavigate, useParams } from 'react-router-dom';
import { Button, PageHeader } from '../../components/ui';
import { ButtonLink, JoinMeetingButton } from '../../components/meetings/bits';
import { inviteLink } from '../../config/jitsi';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { canJoin } from '../../utils/meetings';

export default function VideoMeetingRoom() {
  const { meetingId } = useParams();
  const { user, scope } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const m = scope.meetings.find((x) => x.id === meetingId);
  const back = () => navigate(`/${user.role}/meetings`);

  if (!m || !canJoin(m)) {
    return (
      <div className="card">
        <p className="mb-3">You can join only an ongoing meeting you have access to.</p>
        <Button onClick={back}>Back to meetings</Button>
      </div>
    );
  }

  const url = inviteLink(m);
  const copy = () => navigator.clipboard.writeText(url).then(
    () => toast('Link copied'),
    () => toast('Select the link and copy it', 'error'),
  );

  return (
    <>
      <PageHeader title={m.title} subtitle="Meetings open in a new browser tab">
        <ButtonLink to={`/${user.role}/meetings/${m.id}`} secondary>View details</ButtonLink>
        <Button variant="secondary" onClick={back}>Back to meetings</Button>
      </PageHeader>
      <div className="card max-w-xl space-y-3 text-sm">
        <p className="text-slate-600">
          Click below to open this Jitsi meeting in a new browser tab. This PromiseTrack tab will stay open.
        </p>
        <input className="input" readOnly aria-label="Invitation link" value={url} />
        <div className="flex flex-wrap gap-2">
          <JoinMeetingButton meeting={m} />
          <Button variant="secondary" onClick={copy}>Copy link</Button>
        </div>
      </div>
    </>
  );
}
