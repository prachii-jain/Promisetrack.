import { useState } from 'react';
import { Button, Field, PageHeader, useForm } from '../../components/ui';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { isEmail, stats } from '../../utils/helpers';

/** Profile for managers and employees; doubles as Settings for the admin. */
export default function Profile() {
  const { data, user, scope, teamName, saveUser, emailTaken, renameCompany } = useApp();
  const toast = useToast();
  const [company, setCompany] = useState(data.company);
  const isAdmin = user.role === 'admin';
  const s = stats(scope.commitments.filter((c) => isAdmin || c.ownerId === user.id));

  const form = useForm({ name: user.name, email: user.email, title: user.title, password: '' }, (v) => {
    const e = {};
    if (v.name.trim().length < 2) e.name = 'Enter your name.';
    if (!isEmail(v.email)) e.email = 'Enter a valid email.';
    else if (emailTaken(v.email, user.id)) e.email = 'This email is already in use.';
    if (v.password && v.password.length < 6) e.password = 'Use at least 6 characters.';
    return e;
  });

  const save = async (v) => {
    try {
      const res = await saveUser({ ...user, ...v, password: v.password });
      form.setValues({ ...v, password: '' });
      toast(res?.emailChangePending ? 'Profile saved. Confirm your new email from your inbox.' : 'Profile saved');
    } catch (err) {
      toast(err.message || 'Could not save profile', 'error');
    }
  };

  return (
    <>
      <PageHeader title={isAdmin ? 'Settings' : 'My Profile'} subtitle={`${user.role} · ${isAdmin ? data.company : teamName(user.teamId ?? scope.teams[0]?.id)}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={form.submit(save)} noValidate className="card space-y-3">
          <h2 className="font-bold">Account details</h2>
          <Field label="Full name" error={form.errors.name}><input {...form.bind('name')} /></Field>
          <Field label="Email" error={form.errors.email}><input type="email" {...form.bind('email')} /></Field>
          <Field label="Job title"><input {...form.bind('title')} /></Field>
          <Field label="New password (optional)" error={form.errors.password}><input type="password" autoComplete="new-password" {...form.bind('password')} /></Field>
          <Button type="submit">Save profile</Button>
        </form>
        <div className="space-y-4">
          {isAdmin ? (
            <>
              <form className="card space-y-3" onSubmit={async (e) => {
                e.preventDefault();
                if (company.trim().length < 2) return toast('Enter a company name', 'error');
                try {
                  await renameCompany(company.trim());
                  toast('Company updated');
                } catch (err) {
                  toast(err.message || 'Could not update company', 'error');
                }
              }}>
                <h2 className="font-bold">Company</h2>
                <Field label="Company name"><input className="input" value={company} onChange={(e) => setCompany(e.target.value)} /></Field>
                <Button type="submit">Save company</Button>
              </form>
            </>
          ) : (
            <div className="card">
              <h2 className="mb-3 font-bold">My track record</h2>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {[['Commitments', s.total], ['Completed', s.completed], ['Overdue', s.overdue], ['On-time rate', `${s.onTime}%`]].map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-500">{k}</dt><dd className="text-xl font-bold">{v}</dd></div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
