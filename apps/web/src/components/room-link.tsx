import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { fragment, newSecret, parseFragment, unlock, type Access } from '../lib/talk.ts';
import { CheckIcon, CopyIcon } from './icons.tsx';

const ID = /^[A-Za-z0-9_-]{22}$/;
export const validRoomId = (id: string): boolean => ID.test(id);

export const problemText = (err: unknown): string =>
  err instanceof ApiError ? err.message : 'Something went wrong. Please try again.';

// Set when this browser made the link: the click that made it also joins.
let madeHere: { id: string; access: Access } | null = null;

/** Makes a link and opens it. Takes an account; joining a link doesn't. */
export function CreateLink() {
  const [, navigate] = useLocation();
  const { account, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const secret = newSecret();
      const locked = password.trim() !== '';
      const access: Access = locked ? await unlock(secret, password) : { key: secret };
      const { id } = await api<{ id: string }>('/api/talk', {
        method: 'POST',
        body: { proof: access.proof },
      });
      madeHere = { id, access };
      navigate(`/talk/${id}${fragment(secret, locked)}`);
    } catch (err) {
      setError(problemText(err));
      setBusy(false);
    }
  };

  if (!loading && !account) {
    return (
      <>
        <p>
          You need an account to make a link. It’s free: 12 words, no email. The person you send it to doesn’t
          need one.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/signup" className="btn btn-primary">
            Create account
          </Link>
          <Link href="/login?next=/talk" className="btn btn-quiet">
            Log in
          </Link>
        </div>
      </>
    );
  }
  return (
    <form className="grid gap-5" onSubmit={(e) => void create(e)}>
      <label className="grid gap-1.5">
        <span className="font-semibold">Password (optional)</span>
        <input
          className="field"
          maxLength={100}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby="link-password-hint"
        />
        <span id="link-password-hint" className="text-sm text-muted">
          They need it to join. Tell them by voice or in another app, not next to the link.
        </span>
      </label>
      <button type="submit" className="btn btn-primary justify-self-start" disabled={!account || busy}>
        {busy ? 'Creating…' : 'Create a link'}
      </button>
      {error ? (
        <p className="text-alarm" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export interface Entry extends Access {
  /** Made here, or its password was just typed: join without another click. */
  auto: boolean;
  /** Back to the password, with what was wrong. */
  denied: (message: string) => void;
}

export const isDenied = (err: unknown): err is ApiError =>
  err instanceof ApiError && err.code === 'wrong_password';

/** Reads the link, and asks for its password if it has one. */
export function RoomGate({ id, children }: { id: string; children: (entry: Entry) => ReactNode }) {
  const [link] = useState(() => parseFragment(window.location.hash));
  const [entry, setEntry] = useState<(Access & { auto: boolean }) | null>(() => {
    if (!link || !validRoomId(id)) return null;
    if (madeHere?.id === id) return { ...madeHere.access, auto: true };
    return link.locked ? null : { key: link.secret, auto: false };
  });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!link || !validRoomId(id)) {
    return (
      <p className="panel max-w-xl p-6">
        This link is incomplete. Ask for the whole link, including everything after the #.
      </p>
    );
  }
  if (entry) {
    const denied = (message: string) => {
      setError(message);
      setEntry(null);
    };
    return children({ ...entry, denied });
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const access = await unlock(link.secret, password);
    setBusy(false);
    setEntry({ ...access, auto: true });
  };
  return (
    <form className="panel grid max-w-lg gap-5 p-6" onSubmit={(e) => void submit(e)}>
      <label className="grid gap-1.5">
        <span className="font-semibold">This link has a password</span>
        <input
          type="password"
          className="field"
          maxLength={100}
          autoComplete="off"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <span className="text-sm text-muted">Ask the person who sent it. We never see it.</span>
      </label>
      {error ? (
        <p className="text-alarm" role="alert">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        className="btn btn-primary justify-self-start"
        disabled={!password.trim() || busy}
      >
        {busy ? 'Checking…' : 'Join call'}
      </button>
    </form>
  );
}

export function LinkBox({
  note = 'Anyone with the link can join. It works for 24 hours.',
}: {
  note?: string;
}) {
  const [copied, setCopied] = useState(false);
  const url = window.location.href;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      document.querySelector<HTMLInputElement>('#room-link')?.select();
    }
  };
  return (
    <div className="grid gap-2 text-left">
      <label htmlFor="room-link" className="font-semibold">
        Send them this link
      </label>
      <div className="flex gap-2">
        <input
          id="room-link"
          className="field min-w-0 flex-1 font-mono text-sm"
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" className="btn btn-quiet" onClick={() => void copy()}>
          {copied ? <CheckIcon /> : <CopyIcon />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="text-sm text-muted">
        {note}
        {parseFragment(window.location.hash)?.locked ? ' They also need the password.' : ''}
      </p>
    </div>
  );
}
