import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { ChevronIcon } from '../components/icons.tsx';
import { PageTitle } from '../components/layout.tsx';
import { billingWords } from '../lib/format.ts';
import { useSite } from '../lib/site.tsx';

function Question({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className="group border-b border-line py-4">
      <summary className="cursor-pointer list-none text-lg font-semibold marker:hidden">
        <ChevronIcon className="mr-1.5 inline-block align-[-0.2em] text-accent transition-transform duration-200 ease-out group-open:rotate-90" />
        {q}
      </summary>
      <div className="mt-3 grid max-w-[70ch] gap-3 pl-5 text-muted">{children}</div>
    </details>
  );
}

export default function Faq() {
  const { billing, sessionDays, calls, topup, freeCalls, sourceUrl, support } = useSite();
  return (
    <>
      <PageTitle>Questions</PageTitle>
      <div className="max-w-3xl">
        <Question q="What is this?">
          <p>
            Like a payphone in your browser: call any number worldwide, and with a VPN nothing links the call
            back to you. Prepaid credit, charged per minute. No app, no SIM, no KYC.
          </p>
        </Question>
        <Question q="Why a passphrase?">
          <p>
            No email, phone number or name. Just 12 random words generated in your browser, like a Bitcoin
            wallet. We store only a keyed hash, never the words. It can’t be guessed, and a database leak
            can’t reveal it.
          </p>
        </Question>
        <Question q="I lost my passphrase. Can you recover my account?">
          <p>
            No. Nothing proves the account is yours, so we can’t restore it or refund its credit. Keep the
            passphrase in a password manager or on paper.
          </p>
        </Question>
        <Question q="Who can see my calls?">
          <p>
            The phone network keeps a record of each call in our account: the number, the caller ID shown,
            when and how long. It sees your IP address, but nothing about your account. Use a VPN.
          </p>
          <p>We don’t record calls or keep a call history. A call is held in memory only, then deleted.</p>
        </Question>
        <Question q="How do I know this site runs the published code?">
          <p>
            Every release comes with a fingerprint of each file your browser should get, made by GitHub and
            signed into a public log. Anyone can compare this site with it.{' '}
            {sourceUrl ? (
              <>
                How: docs/verify.md in the <a href={sourceUrl}>source code</a>.
              </>
            ) : null}
          </p>
          <p>
            It makes tampering easier to catch. It can’t rule it out: a hacked server could send a different
            page to one person only, and nobody can check what runs on the server itself.
          </p>
        </Question>
        <Question q="Can anyone listen to my calls?">
          <p>
            The phone network can. Your browser’s connection to it is encrypted, so your Wi-Fi and internet
            provider can’t listen. From there the call travels as ordinary, unencrypted phone audio: the
            network, authorities with a legal order and the other person’s phone company can listen. Every
            service that calls real phones works this way.
          </p>
          <p>
            Voko hides who is calling, not what is said. For a private conversation,{' '}
            {freeCalls ? (
              <>
                use a <Link href="/talk">free call</Link>: browser to browser, end-to-end encrypted.
              </>
            ) : (
              <>
                you both need an end-to-end encrypted app such as <a href="https://signal.org">Signal</a>.
              </>
            )}
          </p>
        </Question>
        {freeCalls ? (
          <Question q="Are free calls really free?">
            <p>
              Yes. Calls between two browsers cost nothing. You need an account to make a link, but no credit,
              and the other person needs neither. Make a link on the <Link href="/talk">free calls page</Link>{' '}
              and send it to the other person. It works for 24 hours, and you can add a password.
            </p>
            <p>
              The audio goes through our relay, encrypted end to end, so neither of you sees the other’s IP
              address and the relay can’t listen. We keep no record of the call.
            </p>
          </Question>
        ) : null}
        <Question q="What number do the people I call see?">
          <p>
            {calls.callerIdWithheld
              ? 'No number.'
              : 'A shared number used by everyone on Voko. Calling it back plays a short message; it can’t reach you.'}
          </p>
        </Question>
        <Question q="How am I charged?">
          <p>
            Per minute, from when the call is answered. Most calls are billed{' '}
            {billingWords(billing.minSecs, billing.incrementSecs)}; the dialer shows any other steps before
            you call. Unanswered calls are free. The call ends when your credit runs out.
          </p>
        </Question>
        {topup.methods.some((m) => m.kind === 'card') ? (
          <Question q="Why is there a daily limit when I pay by card?">
            <p>
              Stolen cards fund expensive calls, and card payments can be reversed months later. So card
              credit has a daily spending limit, lower in the first days. Crypto has none. The top-up page
              shows the amounts.
            </p>
          </Question>
        ) : null}
        <Question q="Can I call emergency numbers?">
          <p>
            No. This service can’t reach emergency services or tell anyone where you are. Use a phone
            connected to your local network.
          </p>
        </Question>
        <Question q="Does it work over Tor?">
          <p>
            The website does: signing up and adding credit. Calls{freeCalls ? ', free ones included,' : ''}{' '}
            don’t, because Tor Browser turns off WebRTC, which carries the audio.
          </p>
        </Question>
        <Question q="Who can see my IP address?">
          <p>
            The phone network, from the moment you enter a number until the call ends. The payment provider,
            when you pay. We don’t log it.
          </p>
          <p>
            Use a VPN app for your whole device, such as <a href="https://mullvad.net">Mullvad VPN</a>. A
            browser extension or split tunneling can leave the call’s audio, and your IP address with it,
            outside the VPN.
          </p>
          <p>
            Public Wi-Fi helps too: the phone network sees the Wi-Fi’s IP address, not yours. It can still
            show where you were, so a VPN on public Wi-Fi is best.
          </p>
        </Question>
        <Question q="How long do I stay logged in?">
          <p>
            {sessionDays} days, then log in again with your passphrase. Your account page can log you out on
            every device at once.
          </p>
        </Question>
        {support ? (
          <Question q="How do I contact you?">
            <p>
              The <Link href="/support">support page</Link>. No account or email needed, but without an email
              address we can’t reply. Never send your passphrase.
            </p>
          </Question>
        ) : null}
        <Question q="How do I delete my account?">
          <p>
            On your <Link href="/account">account page</Link>. It deletes the account and its credit at once,
            and can’t be undone.
          </p>
        </Question>
      </div>
    </>
  );
}
