import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Button, Field, Logo, useForm } from '../../components/ui';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { isEmail } from '../../utils/helpers';

function AuthShell({ title, children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-navy-900 to-navy-700 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl sm:p-8">
        <Link to="/"><Logo /></Link>
        <h1 className="mb-5 mt-4 text-2xl font-bold text-navy-900">{title}</h1>
        {children}
      </div>
    </div>
  );
}

const link = 'font-semibold text-navy-600 hover:underline';

function formatAuthError(err, fallback) {
  const code = String(err?.code ?? '').toLowerCase();
  const status = err?.status;
  const msg = String(err?.message ?? '');
  const lower = msg.toLowerCase();

  if (code === 'over_email_send_rate_limit' || status === 429 || lower.includes('rate limit')) {
    return 'Too many email requests right now. Please wait before trying again.';
  }
  if (code === 'email_not_confirmed' || lower.includes('email not confirmed')) {
    return 'Your email address is not confirmed yet. Open the confirmation link in your inbox first.';
  }
  if (code === 'invalid_credentials' || lower.includes('invalid login credentials')) {
    return 'Incorrect email or password.';
  }
  if (code === 'otp_expired' || lower.includes('expired') || lower.includes('invalid or has expired')) {
    return 'This link has expired or was already used. Please request a new link.';
  }
  if (code === 'same_password' || lower.includes('different from the old password')) {
    return 'Please choose a password that is different from your current password.';
  }
  if (code === 'weak_password' || lower.includes('weak password')) {
    return 'Please choose a stronger password (at least 6 characters).';
  }
  return msg || fallback;
}

function readLinkError() {
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const hashParams = new URLSearchParams(hash);
  const searchParams = new URLSearchParams(window.location.search);
  const code = hashParams.get('error_code') || searchParams.get('error_code') || '';
  const error = hashParams.get('error') || searchParams.get('error') || '';
  const description = hashParams.get('error_description') || searchParams.get('error_description') || '';
  if (!error && !code) return null;
  return formatAuthError({ code, message: description.replaceAll('+', ' ') }, 'This link is invalid or has expired.');
}

export function Login() {
  const { user, authLoading, login, resendConfirmation } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState('');
  const [resendBusy, setResendBusy] = useState(false);
  const { errors, bind, submit } = useForm({ email: '', password: '' }, (v) => {
    const e = {};
    if (!isEmail(v.email)) e.email = 'Enter a valid email.';
    if (!v.password) e.password = 'Enter your password.';
    return e;
  });
  if (!authLoading && user) return <Navigate to={`/${user.role}`} replace />;

  const handleResend = async () => {
    if (!unconfirmedEmail) return;
    setResendBusy(true);
    try {
      await resendConfirmation(unconfirmedEmail);
      toast('Confirmation email sent. Check your inbox.');
    } catch (err) {
      toast(formatAuthError(err, 'Could not resend confirmation email.'), 'error');
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <AuthShell title="Log in">
      <form noValidate className="space-y-3" onSubmit={submit(async (v) => {
        setBusy(true);
        setUnconfirmedEmail('');
        try {
          const found = await login(v.email, v.password);
          toast(`Welcome back, ${found.name}`);
        } catch (err) {
          const code = String(err?.code ?? '').toLowerCase();
          if (code === 'email_not_confirmed' || String(err?.message ?? '').toLowerCase().includes('email not confirmed')) {
            setUnconfirmedEmail(v.email.trim());
          }
          toast(formatAuthError(err, 'Incorrect email or password.'), 'error');
        } finally {
          setBusy(false);
        }
      })}>
        <Field label="Email" error={errors.email}><input type="email" autoComplete="email" {...bind('email')} /></Field>
        <Field label="Password" error={errors.password}><input type="password" autoComplete="current-password" {...bind('password')} /></Field>
        <div className="text-right text-sm"><Link to="/forgot-password" className={link}>Forgot password?</Link></div>
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Logging in…' : 'Log in'}</Button>
      </form>
      {unconfirmedEmail && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          Your email address isn’t confirmed yet.{' '}
          <button type="button" disabled={resendBusy} onClick={handleResend} className="font-semibold underline">
            {resendBusy ? 'Sending…' : 'Resend confirmation email'}
          </button>
        </p>
      )}
      <p className="mt-4 text-center text-sm">New here? <Link to="/register" className={link}>Register your company</Link></p>
    </AuthShell>
  );
}

export function Register() {
  const { user, authLoading, register } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const { errors, bind, submit } = useForm({ company: '', name: '', email: '', password: '', confirm: '' }, (v) => {
    const e = {};
    if (v.company.trim().length < 2) e.company = 'Enter your company name.';
    if (v.name.trim().length < 2) e.name = 'Enter your name.';
    if (!isEmail(v.email)) e.email = 'Enter a valid email.';
    if (v.password.length < 6) e.password = 'Use at least 6 characters.';
    if (v.confirm !== v.password) e.confirm = 'Passwords do not match.';
    return e;
  });
  if (!authLoading && user && !sentTo) return <Navigate to={`/${user.role}`} replace />;

  if (sentTo) {
    return (
      <AuthShell title="Confirm your email">
        <p className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          We sent a confirmation link to <b>{sentTo}</b>. Open the link to verify your email and activate your workspace.
        </p>
        <p className="text-center text-sm"><Link to="/login" className={link}>Back to login</Link></p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Register your company">
      <form noValidate className="space-y-3" onSubmit={submit(async (v) => {
        setBusy(true);
        try {
          const res = await register({ ...v, company: v.company.trim(), name: v.name.trim() });
          if (res.needsConfirmation) {
            setSentTo(v.email.trim());
            toast('Confirmation email sent');
          } else {
            toast('Workspace created. Add a manager, a team, then employees.');
          }
        } catch (err) {
          toast(formatAuthError(err, 'Could not create workspace.'), 'error');
        } finally {
          setBusy(false);
        }
      })}>
        <Field label="Company name" error={errors.company}><input {...bind('company')} /></Field>
        <Field label="Your name" error={errors.name}><input {...bind('name')} /></Field>
        <Field label="Work email" error={errors.email}><input type="email" {...bind('email')} /></Field>
        <Field label="Password" error={errors.password}><input type="password" autoComplete="new-password" {...bind('password')} /></Field>
        <Field label="Confirm password" error={errors.confirm}><input type="password" autoComplete="new-password" {...bind('confirm')} /></Field>
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Creating workspace…' : 'Create workspace'}</Button>
      </form>
      <p className="mt-4 text-center text-sm">Already registered? <Link to="/login" className={link}>Log in</Link></p>
    </AuthShell>
  );
}

export function ForgotPassword() {
  const { requestPasswordReset } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const form = useForm({ email: '' }, (v) => (isEmail(v.email) ? {} : { email: 'Enter a valid email.' }));

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendReset = async (email) => {
    setBusy(true);
    setErrorMsg('');
    try {
      await requestPasswordReset(email);
      setSentTo(email.trim());
      setCooldown(60);
      toast('Reset link sent if the email is registered');
    } catch (err) {
      const friendly = formatAuthError(err, 'Could not send reset email.');
      setErrorMsg(friendly);
      toast(friendly, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Reset password">
      {sentTo ? (
        <div className="space-y-3">
          <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
            If a confirmed account uses <b>{sentTo}</b>, a password reset link has been sent. Check your inbox and spam folder.
          </p>
          <p className="text-xs text-slate-500">
            Make sure you open the most recent reset email. Links expire automatically after a short time.
          </p>
          <Button
            variant="secondary"
            disabled={busy || cooldown > 0}
            className="w-full"
            onClick={() => sendReset(sentTo)}
          >
            {busy ? 'Sending…' : cooldown > 0 ? `Resend link in ${cooldown}s` : 'Resend reset link'}
          </Button>
        </div>
      ) : (
        <form noValidate className="space-y-3" onSubmit={form.submit((v) => sendReset(v.email))}>
          {errorMsg && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">{errorMsg}</p>}
          <Field label="Account email" error={form.errors.email}><input type="email" autoComplete="email" {...form.bind('email')} /></Field>
          <Button type="submit" disabled={busy || cooldown > 0} className="w-full">
            {busy ? 'Sending…' : cooldown > 0 ? `Wait ${cooldown}s` : 'Send reset link'}
          </Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link to="/login" className={link}>Back to login</Link></p>
    </AuthShell>
  );
}

function SetPasswordShell({ title, buttonLabel, markInvite, signOutAfter }) {
  const { session, authLoading, completePasswordSetup } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [linkError] = useState(() => readLinkError());
  const form = useForm({ password: '', confirm: '' }, (v) => {
    const e = {};
    if (v.password.length < 6) e.password = 'Use at least 6 characters.';
    if (v.confirm !== v.password) e.confirm = 'Passwords do not match.';
    return e;
  });

  if (authLoading) {
    return (
      <AuthShell title={title}>
        <p className="text-sm text-slate-500">Verifying your link…</p>
      </AuthShell>
    );
  }

  if (!session || linkError) {
    return (
      <AuthShell title={title}>
        <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          {linkError || 'This link is invalid or has expired. Ask your administrator for a new invite or request a password reset.'}
        </p>
        <p className="text-center text-sm">
          <Link to={markInvite ? '/login' : '/forgot-password'} className={link}>
            {markInvite ? 'Back to login' : 'Request a new reset link'}
          </Link>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={title}>
      <form noValidate className="space-y-3" onSubmit={form.submit(async (v) => {
        setBusy(true);
        setErrorMsg('');
        try {
          const profile = await completePasswordSetup(v.password, { markInvite, signOutAfter });
          if (signOutAfter) {
            toast('Password updated. Please log in with your new password.');
            navigate('/login', { replace: true });
          } else {
            toast('Password saved. Welcome to PromiseTrack.');
            navigate(profile ? `/${profile.role}` : '/login', { replace: true });
          }
        } catch (err) {
          const friendly = formatAuthError(err, 'Could not update password.');
          setErrorMsg(friendly);
          toast(friendly, 'error');
        } finally {
          setBusy(false);
        }
      })}>
        {errorMsg && <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{errorMsg}</p>}
        <Field label="New password" error={form.errors.password}><input type="password" autoComplete="new-password" {...form.bind('password')} /></Field>
        <Field label="Confirm password" error={form.errors.confirm}><input type="password" autoComplete="new-password" {...form.bind('confirm')} /></Field>
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Saving…' : buttonLabel}</Button>
      </form>
    </AuthShell>
  );
}

export const AcceptInvite = () => <SetPasswordShell title="Accept invitation & set password" buttonLabel="Set password & continue" markInvite />;
export const ResetPassword = () => <SetPasswordShell title="Choose a new password" buttonLabel="Update password" signOutAfter />;
