import { useState } from 'react';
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

export function Login() {
  const { user, authLoading, login } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { errors, bind, submit } = useForm({ email: '', password: '' }, (v) => {
    const e = {};
    if (!isEmail(v.email)) e.email = 'Enter a valid email.';
    if (!v.password) e.password = 'Enter your password.';
    return e;
  });
  if (!authLoading && user) return <Navigate to={`/${user.role}`} replace />;

  return (
    <AuthShell title="Log in">
      <form noValidate className="space-y-3" onSubmit={submit(async (v) => {
        setBusy(true);
        try {
          const found = await login(v.email, v.password);
          toast(`Welcome back, ${found.name}`);
        } catch (err) {
          toast(err.message || 'Incorrect email or password', 'error');
        } finally {
          setBusy(false);
        }
      })}>
        <Field label="Email" error={errors.email}><input type="email" autoComplete="email" {...bind('email')} /></Field>
        <Field label="Password" error={errors.password}><input type="password" autoComplete="current-password" {...bind('password')} /></Field>
        <div className="text-right text-sm"><Link to="/forgot-password" className={link}>Forgot password?</Link></div>
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Logging in…' : 'Log in'}</Button>
      </form>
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
          toast(err.message || 'Could not create workspace', 'error');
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
  const [sent, setSent] = useState(false);
  const form = useForm({ email: '' }, (v) => (isEmail(v.email) ? {} : { email: 'Enter a valid email.' }));

  return (
    <AuthShell title="Reset password">
      {sent ? (
        <p className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          If an account uses that email, a password reset link has been sent. Check your inbox.
        </p>
      ) : (
        <form noValidate className="space-y-3" onSubmit={form.submit(async (v) => {
          setBusy(true);
          try {
            await requestPasswordReset(v.email);
            setSent(true);
            toast('Reset link sent if the email is registered');
          } catch (err) {
            toast(err.message || 'Could not send reset email', 'error');
          } finally {
            setBusy(false);
          }
        })}>
          <Field label="Account email" error={form.errors.email}><input type="email" autoComplete="email" {...form.bind('email')} /></Field>
          <Button type="submit" disabled={busy} className="w-full">{busy ? 'Sending…' : 'Send reset link'}</Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link to="/login" className={link}>Back to login</Link></p>
    </AuthShell>
  );
}

function SetPasswordShell({ title, buttonLabel, markInvite }) {
  const { session, authLoading, completePasswordSetup } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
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

  if (!session) {
    return (
      <AuthShell title={title}>
        <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          This link is invalid or has expired. Ask your administrator for a new invite or request a password reset.
        </p>
        <p className="text-center text-sm"><Link to="/login" className={link}>Back to login</Link></p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={title}>
      <form noValidate className="space-y-3" onSubmit={form.submit(async (v) => {
        setBusy(true);
        try {
          const profile = await completePasswordSetup(v.password, { markInvite });
          toast('Password saved. Welcome to PromiseTrack.');
          navigate(profile ? `/${profile.role}` : '/login', { replace: true });
        } catch (err) {
          toast(err.message || 'Could not update password', 'error');
        } finally {
          setBusy(false);
        }
      })}>
        <Field label="New password" error={form.errors.password}><input type="password" autoComplete="new-password" {...form.bind('password')} /></Field>
        <Field label="Confirm password" error={form.errors.confirm}><input type="password" autoComplete="new-password" {...form.bind('confirm')} /></Field>
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Saving…' : buttonLabel}</Button>
      </form>
    </AuthShell>
  );
}

export const AcceptInvite = () => <SetPasswordShell title="Accept invitation & set password" buttonLabel="Set password & continue" markInvite />;
export const ResetPassword = () => <SetPasswordShell title="Choose a new password" buttonLabel="Update password" />;
