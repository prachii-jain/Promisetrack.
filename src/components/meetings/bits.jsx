import { useState } from 'react';
import { MoreVertical } from 'lucide-react';
import { Link } from 'react-router-dom';
import { inviteLink, openMeetingTab } from '../../config/jitsi';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { canJoin } from '../../utils/meetings';
import { Button, Modal } from '../ui';

export const Avatar = ({ name }) => (
  <span title={name} className="inline-flex size-7 items-center justify-center rounded-full border-2 border-white bg-navy-100 text-[11px] font-bold text-navy-700">
    {name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
  </span>
);

export const ButtonLink = ({ to, secondary, children }) => (
  <Link to={to} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${secondary ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50' : 'bg-navy-700 text-white hover:bg-navy-800'}`}>{children}</Link>
);

export function JoinMeetingButton({ meeting, children = 'Join meeting' }) {
  const toast = useToast();
  if (!meeting || !canJoin(meeting)) return null;
  const handleJoin = () => {
    openMeetingTab(meeting, () => {
      toast('Pop-up blocked. Please allow pop-ups for this site or copy the invite link to open it in a new tab.', 'error');
    });
  };
  return (
    <Button onClick={handleJoin} data-meeting-url={inviteLink(meeting)}>
      {children}
    </Button>
  );
}

export function ActionMenu({ label, items }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={(e) => { e.currentTarget.focus(); setOpen(!open); }} className="rounded-lg p-1 hover:bg-slate-100">
        <MoreVertical size={18} />
      </button>
      {open && (
        <div className="absolute right-0 z-10 w-40 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {items.map(([text, action]) => (
            <button key={text} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-100" onClick={() => { setOpen(false); action(); }}>{text}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CancelDialog({ meeting, onClose }) {
  const { saveMeeting } = useApp();
  const toast = useToast();
  return (
    <Modal title="Cancel this meeting?" onClose={onClose}>
      <p className="mb-4 text-sm text-slate-600">“{meeting.title}” will move to Cancelled.</p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Keep meeting</Button>
        <Button variant="danger" onClick={async () => {
          try {
            await saveMeeting({ ...meeting, status: 'Cancelled' });
            toast('Meeting cancelled');
            onClose();
          } catch (err) {
            toast(err.message || 'Could not cancel meeting', 'error');
          }
        }}>Cancel meeting</Button>
      </div>
    </Modal>
  );
}
