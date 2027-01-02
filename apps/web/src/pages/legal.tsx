// Terms, privacy policy and acceptable use, as templates. Operator details come from the server
// settings; anything not set is shown as a highlighted placeholder.
import { PROJECT_NAME } from '@app/shared';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { PageTitle } from '../components/layout.tsx';
import { cryptoWords } from '../lib/payments.ts';
import { useSite } from '../lib/site.tsx';

function Fill({ value, label }: { value: string | null; label: string }) {
  return value ? <>{value}</> : <span className="placeholder">[{label}]</span>;
}

function TemplateNotice() {
  return (
    <p className="panel mb-8 max-w-[70ch] px-5 py-4 text-sm">
      <strong>Template, not legal advice.</strong> This text is a starting point for whoever runs this
      service. Highlighted parts in brackets must be filled in, and the whole text should be reviewed by a
      lawyer for your country before you take customers.
    </p>
  );
}

function Terms() {
  const { operator, topup, freeCalls } = useSite();
  const name = <Fill value={operator.name} label="OPERATOR NAME" />;
  return (
    <>
      <h2>Who we are</h2>
      <p>
        {PROJECT_NAME} is run by {name}
        {operator.name && !operator.jurisdiction ? null : (
          <>
            , registered in <Fill value={operator.jurisdiction} label="COUNTRY AND REGISTRATION DETAILS" />
          </>
        )}
        . Contact: <Fill value={operator.contact} label="CONTACT ADDRESS" />.
      </p>
      <h2>The service</h2>
      <p>
        You buy prepaid credit to call phone numbers from your browser. Calls are billed at the prices shown
        before each call and on the rates page. When your credit runs out, the call ends.
        {freeCalls
          ? ' Free calls between two browsers need no credit, and only the person who makes the link needs an account.'
          : ''}
      </p>
      <h2>Not for emergency calls</h2>
      <p>
        The service can’t connect you to emergency services or pass on your location. Don’t rely on it in an
        emergency; use a phone connected to your local network.
      </p>
      <h2>Your account and passphrase</h2>
      <p>
        Your account is identified only by the 12-word passphrase shown when you create it. Anyone with it can
        use the account and its credit. We can’t recover a lost passphrase, and its credit is lost.
      </p>
      <h2>No KYC</h2>
      <p>
        We never ask for ID or who you are: not to sign up, add credit or call. Payment providers have their
        own rules; the privacy policy says what each one sees.
      </p>
      <h2>Credit and refunds</h2>
      <ul>
        <li>Credit is prepaid, in US dollars, and is not money held on your behalf.</li>
        <li>
          Refunds: <Fill value={operator.refunds} label="REFUND POLICY, E.G. NONE; CREDIT NEVER EXPIRES" />.
        </li>
        <li>Deleting your account deletes any remaining credit.</li>
      </ul>
      <h2>Limits</h2>
      <p>
        To prevent abuse, an account can make one call at a time, and some destinations can’t be called at
        all.{topup.methods.some((m) => m.kind === 'card') ? ' Card credit has a daily spending limit.' : ''}{' '}
        Accounts that show signs of abuse can be paused while we look into it.
      </p>
      <h2>Acceptable use</h2>
      <p>
        You agree to the <Link href="/acceptable-use">acceptable use policy</Link>. Breaking it can get the
        account closed without a refund.
      </p>
      <h2>Liability</h2>
      <p>
        Calls travel over networks we don’t control; quality and availability can vary. As far as the law
        allows, our liability is limited to the credit you bought in the previous{' '}
        <Fill value={operator.liabilityPeriod} label="PERIOD, E.G. 12 MONTHS" />. Nothing here limits rights
        you have by law as a consumer.
      </p>
      <h2>Changes and law</h2>
      <p>
        We may change these terms and will show the date of the latest version here. They are governed by the
        law of the place where we are registered.
      </p>
      <p className="text-muted">
        Last updated: <Fill value={operator.updated} label="DATE" />
      </p>
    </>
  );
}

/** Who learns what, side by side. */
function WhoSees() {
  const { calls, freeCalls } = useSite();
  const rows: Array<[string, string, string]> = [
    [
      'Who can hear you',
      'The person you call, and the phone companies carrying the call',
      'Only the other person',
    ],
    [
      'Who sees your IP address',
      'The phone network. A VPN hides it',
      'Our relay, during the call. Never the other person. A VPN hides it',
    ],
    ['Who sees the number you call', 'The phone network, and us until it’s dialed', 'There is no number'],
    [
      'Who keeps a record',
      'The phone network: the number, when and how long. We can see that record; it names no account',
      'Nobody',
    ],
    [
      'What the other person sees',
      calls.callerIdWithheld ? 'No number' : 'A shared number, never yours',
      'That someone joined',
    ],
  ];
  return (
    <div className="my-5 overflow-x-auto" role="region" aria-label="Who sees what" tabIndex={0}>
      <table className="w-full max-w-[70ch] border-collapse text-left text-[0.95rem]">
        <thead>
          <tr className="border-b border-line align-bottom">
            <td />
            <th scope="col" className="p-2.5">
              Calls to phones
            </th>
            {freeCalls ? (
              <th scope="col" className="p-2.5">
                Free calls
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map(([what, phone, free]) => (
            <tr key={what} className="border-b border-line align-top">
              <th scope="row" className="py-2.5 pr-2.5 font-semibold">
                {what}
              </th>
              <td className="p-2.5">{phone}</td>
              {freeCalls ? <td className="p-2.5">{free}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Privacy() {
  const { operator, sessionDays, backupDays, topup, caps, freeCalls, support } = useSite();
  const btcpay = topup.methods.find((m) => m.id === 'btcpay');
  const stripe = topup.methods.some((m) => m.id === 'stripe');
  const card = topup.methods.some((m) => m.kind === 'card');
  return (
    <>
      <h2>In short</h2>
      <ul>
        <li>No name, email or phone number to sign up. Your account is a 12-word passphrase.</li>
        <li>We don’t record calls, keep a call history or log IP addresses.</li>
        <li>
          <strong>The phone network does keep call records</strong>, and sees your IP address when you call a
          phone. We highly recommend <a href="https://mullvad.net">Mullvad</a>.
        </li>
        <li>No analytics, trackers or third-party scripts. One cookie, to keep you logged in.</li>
      </ul>
      <h2>Who sees what</h2>
      <WhoSees />

      <h2>Your account</h2>
      <p>We store:</p>
      <ul>
        <li>A keyed hash of your passphrase, to find your account. Never the passphrase.</li>
        <li>Your balance. No list of what you added or spent.</li>
        <li>Whether the account is active, paused or closed, and our reason if we paused or closed it.</li>
        <li>The day, never the time, it was made, first topped up and last paid by card.</li>
        <li>
          Your logins: a hash of a random token and the day it expires, {sessionDays} days after you log in,
          or sooner if you log out. Never when you logged in.
        </li>
      </ul>

      <h2>Calls to phones</h2>
      <ul>
        <li>
          <strong>Us:</strong> nothing on disk. During a call our server holds it in memory: the number until
          it’s dialed, the rest until 10 minutes after the call ends (up to 5 hours if the phone network is
          slow to confirm the end).
        </li>
        <li>
          <strong>The phone network:</strong> your browser connects to it directly, from the moment you enter
          a number. It gets the audio, your IP address, the number you call, and when and for how long. It
          never gets your account details.
        </li>
        <li>
          <strong>Call records:</strong> our account with the phone network keeps one for each call: the
          number, the caller ID shown, when and how long. We can see them. The network keeps them under its
          own privacy policy.
        </li>
        <li>
          <strong>Encryption:</strong> from your browser to the phone network, not end to end. After that it’s
          an ordinary phone call, and the phone companies carrying it can listen. That’s true of every service
          that calls ordinary phones.
        </li>
      </ul>

      {freeCalls ? (
        <>
          <h2>Free calls</h2>
          <ul>
            <li>
              <strong>End-to-end encrypted.</strong> Your two browsers make the keys and never give them to
              us. We can’t listen, not even later with the link.
            </li>
            <li>
              <strong>Our relay</strong> carries the audio, so the other person never sees your IP address. It
              sees both IP addresses during the call, and for how long. It keeps no logs.
            </li>
            <li>
              <strong>The link is the key.</strong> Whoever has it can join while one of the two places is
              free. Send it over something you trust, such as Signal, or add a password. The password never
              reaches us.
            </li>
            <li>
              <strong>What our server holds:</strong> in memory only, the link’s random ID, a check for the
              password if there is one, and, while someone is there, a random token for each person and the
              encrypted messages on their way. All gone 24 hours after the link is made, at the latest. No
              record that a call happened.
            </li>
            <li>
              <strong>Who made the link:</strong> not noted. We only count, for an hour, how many links each
              account made.
            </li>
            <li>
              <strong>Your speech pattern:</strong> encrypted audio can still give away when someone talks. In
              Chrome, Brave and Edge we hide that by making every audio packet the same size.
            </li>
          </ul>
        </>
      ) : null}

      <h2>Payments</h2>
      <ul>
        <li>
          <strong>Us:</strong> the amount, the provider’s reference, and when it was made and paid. Deleted
          about an hour after your credit is added, or after 2 days if it’s never paid
          {stripe ? ' (up to 3 weeks while Stripe is still confirming it)' : ''}.
        </li>
        {btcpay ? (
          <li>
            <strong>Crypto ({cryptoWords(btcpay, 'and')}):</strong> goes through BTCPay Server, which we run.
            It sees the payment, a random number for it and your IP address while you pay, never your account.
            Bitcoin transactions are public on the blockchain.
          </li>
        ) : null}
        {btcpay?.altcoins ? (
          <li>
            <strong>Other coins:</strong> Trocador and the exchange that does the swap see the coins you send,
            our payment address, the amount and your IP address, never your account. The exchange can check
            the payment and hold it.
          </li>
        ) : null}
        {stripe ? (
          <li>
            <strong>Cards:</strong> Stripe gets your card details, your email address (its checkout page
            requires one), sometimes your name and billing address, and your IP address, and keeps them under
            its own policy. It gets a random number for the payment, never anything about your account. Its
            notice to our server can include the name, email address and billing address you entered; we don’t
            store or log them.
          </li>
        ) : null}
        {card ? (
          <li>
            <strong>Card limit:</strong> if you paid by card in the last {caps.cardRiskDays} days, one number
            in memory: what you spent on calls today. Nothing about the calls. A restart forgets it.
          </li>
        ) : null}
        <li>
          <strong>Tax records:</strong> daily totals of money in and out, with no account attached.
        </li>
      </ul>

      {support ? (
        <>
          <h2>Support messages</h2>
          <p>
            Your message reaches us by email, with your email address if you give one and your account
            reference only if you tick the box. This server keeps no copy.{' '}
            {support === 'encrypted'
              ? 'It’s encrypted to our key first, so the email services that carry it see only that someone wrote, and when.'
              : 'The email services that carry it could read it.'}{' '}
            We keep the email while we deal with it.
          </p>
        </>
      ) : null}

      <h2>Visiting this website</h2>
      <ul>
        <li>
          <strong>IP addresses:</strong> our web server sees yours, as every website does, but doesn’t log it.
          To stop abuse we count requests under a hash of it, in memory, with a key that changes every hour.
        </li>
        <li>
          <strong>VPN check:</strong> when you’re logged in, your address is compared in memory with public
          lists of VPN and data-center addresses, to warn you if you have no VPN. The result isn’t kept.
        </li>
        <li>
          <strong>Error logs:</strong> if something fails, our server notes what failed. IP addresses, phone
          numbers and passphrases are removed first.
        </li>
      </ul>

      <h2>What you have to trust</h2>
      <ul>
        <li>
          <strong>Us.</strong> The code is public, but it runs on our server and in the page we send you. You
          trust that it’s the code we published.
        </li>
        <li>
          <strong>Our hosting provider,</strong> <Fill value={operator.hosting} label="HOSTING PROVIDER" />.
          It runs the servers and could in principle access what they hold.
        </li>
        {freeCalls ? (
          <li>
            <strong>The encryption.</strong> It uses what’s built into your browser. No independent expert has
            audited how we use it.
          </li>
        ) : null}
      </ul>

      <h2>Deleting your data</h2>
      <p>
        You can delete your account and its data at any time on your account page. Deleted data can stay in
        the database’s files until it’s overwritten, and in our encrypted backups{' '}
        {backupDays ? `for up to ${backupDays} days` : 'for as long as we keep backups'}. We don’t know who
        you are, so we can only act on requests made from inside your account.
      </p>

      <h2>Who is responsible</h2>
      <p>
        <Fill value={operator.name} label="OPERATOR NAME" />. Questions:{' '}
        <Fill value={operator.contact} label="CONTACT ADDRESS" />
        {support ? (
          <>
            {' '}
            or <Link href="/support">support</Link>
          </>
        ) : null}
        .
      </p>
      <p className="text-muted">
        Last updated: <Fill value={operator.updated} label="DATE" />
      </p>
    </>
  );
}

function AcceptableUse() {
  return (
    <>
      <p>Using this service for any of the following will get the account closed, without a refund:</p>
      <ul>
        <li>Harassing, threatening, stalking or intimidating anyone.</li>
        <li>Fraud, scams, impersonation, or tricking people into calling premium-rate numbers.</li>
        <li>Spam, robocalls, auto-dialing or any calls people haven’t agreed to.</li>
        <li>
          Generating artificial traffic, including revenue-sharing schemes and calls to inflate charges.
        </li>
        <li>Paying with cards or crypto that aren’t yours to use.</li>
        <li>Trying to get around limits, blocks or the technical protections of the service.</li>
        <li>Anything illegal where you or the person you call are.</li>
      </ul>
      <p>
        We may pause an account while we look into signs of abuse. We cooperate with lawful requests, but we
        only hold what the <Link href="/privacy">privacy policy</Link> lists.
      </p>
    </>
  );
}

const PAGES: Record<'terms' | 'privacy' | 'acceptable-use', { title: string; body: () => ReactNode }> = {
  terms: { title: 'Terms of service', body: Terms },
  privacy: { title: 'Privacy policy', body: Privacy },
  'acceptable-use': { title: 'Acceptable use', body: AcceptableUse },
};

export default function Legal({ page }: { page: keyof typeof PAGES }) {
  const { title, body: Body } = PAGES[page];
  const { operator } = useSite();
  return (
    <>
      <PageTitle>{title}</PageTitle>
      {/* Until every operator detail is set (registration details are optional once a name is). */}
      {Object.entries(operator).some(
        ([key, value]) => !value && !(key === 'jurisdiction' && operator.name),
      ) ? (
        <TemplateNotice />
      ) : null}
      <div className="prose-legal">
        <Body />
      </div>
    </>
  );
}
