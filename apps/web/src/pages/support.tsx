import { useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { AltchaField } from '../components/altcha-field.tsx';
import { Loading, PageTitle } from '../components/layout.tsx';
import { problemText } from '../components/room-link.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSite } from '../lib/site.tsx';

export default function Support() {
  const site = useSite();
  const { account } = useAuth();
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [includeAccount, setIncludeAccount] = useState(false);
  const [altcha, setAltcha] = useState<string | null>(null);
  const [widget, setWidget] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ reference: string; reply: boolean } | null>(null);

  if (!site.loaded) return <Loading />;
  if (!site.support || !window.isSecureContext) {
    return (
      <>
        <PageTitle>Support</PageTitle>
        <p className="panel max-w-xl p-6">
          {site.support
            ? 'This form needs a secure page. Use Tor Browser or the https address.'
            : `Contact: ${site.operator.contact ?? 'not set up on this server'}.`}
        </p>
      </>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!altcha || !message.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { reference } = await api<{ reference: string }>('/api/support', {
        method: 'POST',
        body: {
          altcha,
          message,
          ...(email.trim() ? { email: email.trim() } : {}),
          includeAccount: includeAccount && account !== null,
        },
      });
      setSent({ reference, reply: email.trim() !== '' });
      setMessage('');
      setEmail('');
    } catch (err) {
      setError(problemText(err));
    } finally {
      // Each check works once.
      setAltcha(null);
      setWidget((n) => n + 1);
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <>
        <PageTitle>Message sent</PageTitle>
        <div className="panel grid max-w-xl gap-4 p-5 sm:p-6" role="status">
          <p>
            Reference: <strong className="figures font-mono">{sent.reference}</strong>
          </p>
          <p>
            {sent.reply
              ? 'We’ll reply to your email address.'
              : 'You left no email address, so we can’t reply.'}{' '}
            Writing again? Mention the reference.
          </p>
          <button type="button" className="btn btn-quiet justify-self-start" onClick={() => setSent(null)}>
            Send another
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <PageTitle lead="No account needed.">Support</PageTitle>
      <form className="grid max-w-xl gap-5" onSubmit={(e) => void submit(e)}>
        <label className="grid gap-1.5">
          <span className="font-semibold">Message</span>
          <textarea
            className="field min-h-40 resize-y leading-relaxed"
            required
            maxLength={5000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            aria-describedby="message-hint"
          />
          <span id="message-hint" className="text-sm text-muted">
            Never send your passphrase. We’ll never ask for it.
          </span>
        </label>
        <label className="grid gap-1.5">
          <span className="font-semibold">Email for a reply (optional)</span>
          <input
            type="email"
            className="field"
            maxLength={254}
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-describedby="email-hint"
          />
          <span id="email-hint" className="text-sm text-muted">
            Use an alias to stay anonymous. Without one, we can’t reply.
          </span>
        </label>
        {account ? (
          <label className="flex gap-3">
            <input
              type="checkbox"
              className="mt-1.5 shrink-0"
              checked={includeAccount}
              onChange={(e) => setIncludeAccount(e.target.checked)}
            />
            <span>
              Include my account reference. Needed for a missing payment. It ties this message, and your email
              if you give one, to your account.
            </span>
          </label>
        ) : null}
        <div className="max-w-sm">
          <AltchaField key={widget} onChange={setAltcha} />
        </div>
        {error ? (
          <p className="text-alarm" role="alert">
            {error}
          </p>
        ) : null}
        <div>
          <button type="submit" className="btn btn-primary" disabled={!altcha || !message.trim() || busy}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
        <p className="text-sm text-muted">
          Sent to us by email{site.support === 'encrypted' ? ', encrypted so only we can read it' : ''}. Not
          kept on this server. <Link href="/privacy">Privacy</Link>
        </p>
      </form>
    </>
  );
}
