import { formatUsd } from '@app/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Redirect, useSearch } from 'wouter';
import { AlertIcon, CheckIcon } from '../components/icons.tsx';
import { Loading, PageTitle } from '../components/layout.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import type { Topup } from '../lib/payments.ts';
import { useSite } from '../lib/site.tsx';

const FAST_MS = 2_000;
const SLOW_MS = 6_000;
const IDLE_MS = 20_000;
/** After this the page stops asking; the credit still arrives on its own. */
const GIVE_UP_MS = 3 * 3_600_000;

function Step({
  state,
  title,
  children,
}: {
  state: 'done' | 'now' | 'next';
  title: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3" aria-current={state === 'now' ? 'step' : undefined}>
      <span className="mt-1 grid size-5 shrink-0 place-items-center" aria-hidden="true">
        {state === 'done' ? (
          <CheckIcon className="text-ok" />
        ) : state === 'now' ? (
          <span className="wait-lamp" />
        ) : (
          <span className="size-3 rounded-full border-2 border-line" />
        )}
      </span>
      <div>
        <p className={state === 'next' ? 'text-muted' : 'font-semibold'}>
          {title}
          {state === 'done' ? <span className="sr-only"> (done)</span> : null}
        </p>
        {children ? <p className="text-sm text-muted">{children}</p> : null}
      </div>
    </li>
  );
}

function Tracker({
  payment,
  gaveUp,
  checkedAt,
}: {
  payment: Topup;
  gaveUp: boolean;
  checkedAt: Date | null;
}) {
  const site = useSite();
  const btcpay = site.topup.methods.find((m) => m.id === 'btcpay');
  const amount = formatUsd(payment.amountMicros);
  const received = payment.progress === 'received';
  const card = payment.provider === 'stripe';
  return (
    <div className="panel max-w-2xl p-6">
      <p className="text-lg font-semibold" role="status">
        {received
          ? `We’ve received your ${amount}.`
          : payment.progress === 'partial'
            ? `Part of your ${amount} has arrived.`
            : `Waiting for your ${amount}.`}
      </p>
      <ol className="mt-5 grid gap-4">
        <Step state={received ? 'done' : 'now'} title={received ? 'Payment received' : 'Waiting for payment'}>
          {received
            ? null
            : payment.progress === 'partial'
              ? 'Send the rest from the same payment page before it expires.'
              : card
                ? 'Usually a few seconds.'
                : `Shows here soon after you pay.${btcpay?.altcoins ? ' Other coins show once the swap is done, usually within 30 minutes.' : ''}`}
        </Step>
        {card ? null : (
          <Step state={received ? 'now' : 'next'} title="Confirming on the network">
            {received
              ? `Usually 10 to 60 minutes${btcpay?.lightning ? ', seconds with Lightning' : ''}. Nothing more to do.`
              : null}
          </Step>
        )}
        <Step state="next" title={`${amount} added to your account`} />
      </ol>
      <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
        {gaveUp
          ? 'This page stopped checking. Reload it to check again.'
          : checkedAt
            ? `Checking by itself. Last checked at ${checkedAt.toLocaleTimeString()}.`
            : 'Checking…'}{' '}
        You can close this page; your account page shows the payment too.
        {site.support ? (
          <>
            {' '}
            Worried? <Link href="/support">Contact support</Link>
          </>
        ) : null}
      </p>
    </div>
  );
}

export default function TopupReturn() {
  const { account, loading, refresh, forget } = useAuth();
  const { operator, support } = useSite();
  const ask = support
    ? 'write to support with your account reference'
    : `email ${operator.contact ?? 'us'} your account reference`;
  const search = useSearch();
  const id = new URLSearchParams(search).get('payment');
  const accountId = account?.id;
  const [payment, setPayment] = useState<Topup | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [missing, setMissing] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    if (!id || !accountId) return;
    let stopped = false;
    let timer: number | undefined;
    const started = Date.now();
    const again = () => {
      const waited = Date.now() - started;
      if (waited > GIVE_UP_MS) setGaveUp(true);
      else timer = window.setTimeout(poll, waited < 60_000 ? FAST_MS : waited < 600_000 ? SLOW_MS : IDLE_MS);
    };
    const poll = () => {
      api<Topup>(`/api/topups/${encodeURIComponent(id)}`).then(
        (next) => {
          if (stopped) return;
          setPayment(next);
          setCheckedAt(new Date());
          if (next.status === 'pending') again();
          else if (next.status === 'settled') void refresh();
        },
        (err: unknown) => {
          if (stopped) return;
          if (err instanceof ApiError && (err.status === 404 || err.status === 400)) setMissing(true);
          else if (err instanceof ApiError && err.status === 401) forget();
          else again();
        },
      );
    };
    poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [id, accountId, refresh, forget]);

  if (loading) return <Loading />;
  // Back here after logging in.
  if (!account) return <Redirect to={`/login?next=${encodeURIComponent(`/topup/return?${search}`)}`} />;

  if (!id || missing) {
    return (
      <>
        <PageTitle>Payment not found</PageTitle>
        <p className="max-w-2xl text-muted">
          This link doesn’t match a top-up on this account, or the top-up is over (we delete payment details
          about an hour after the credit is added). Your <Link href="/account">account page</Link> shows your
          balance.
        </p>
      </>
    );
  }

  return (
    <>
      <PageTitle>
        {payment?.status === 'settled'
          ? 'Credit added'
          : payment?.status === 'expired' || payment?.status === 'failed'
            ? 'No credit added'
            : payment?.progress === 'received'
              ? 'Payment received'
              : 'Your payment'}
      </PageTitle>
      {payment === null ? <p className="text-muted">Checking your payment…</p> : null}
      {payment?.status === 'pending' ? (
        <Tracker payment={payment} gaveUp={gaveUp} checkedAt={checkedAt} />
      ) : null}
      {payment?.status === 'settled' ? (
        <div className="panel max-w-2xl p-6" role="status">
          <p className="flex items-center gap-3 text-lg font-semibold">
            <CheckIcon className="text-ok" /> {formatUsd(payment.amountMicros)} is on your account.
          </p>
          <p className="mt-2 text-muted">
            Your balance is now{' '}
            <strong className="figures text-credit">{formatUsd(account.balanceMicros)}</strong>.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/account" className="btn btn-primary">
              Go to your account
            </Link>
          </div>
        </div>
      ) : null}
      {payment?.status === 'expired' || payment?.status === 'failed' ? (
        <div className="max-w-2xl rounded border border-alarm bg-alarm-panel p-6" role="status">
          <p className="flex items-center gap-3 text-lg font-semibold">
            <AlertIcon className="shrink-0 text-alarm" />
            {payment.progress === 'late'
              ? 'Your payment arrived after the time ran out.'
              : payment.progress === 'partial'
                ? 'Only part of your payment arrived in time.'
                : payment.status === 'expired'
                  ? 'This payment expired before it was paid.'
                  : 'The payment didn’t go through.'}
          </p>
          <p className="mt-2">
            {payment.progress
              ? 'It reached us and isn’t lost, but it can’t be added by itself.'
              : 'Nothing was added to your account.'}
            {payment.progress
              ? ` To get it, ${ask} and the checkout link, and we’ll add it by hand.`
              : payment.status === 'expired'
                ? ` If you paid after the time ran out, ${ask} and the checkout link, and we’ll add it by hand.`
                : ''}
          </p>
          <div className="mt-5">
            <Link href="/topup" className="btn btn-quiet">
              Try again
            </Link>
          </div>
        </div>
      ) : null}
    </>
  );
}
