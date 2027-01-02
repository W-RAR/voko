# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.2] - 2027-01-02

### Added

- Free calls between two browsers, with a link. Making one takes an account but no credit; the other
  person needs neither. End-to-end encrypted, and neither side sees the other's IP address. Needs
  the new `turn` relay service (see `SELF_HOSTING.md`).
- Optional passwords on free-call links. The server never sees the password, and the link stops
  working after 20 wrong tries.
- A payment tracker: the page after paying shows when the payment is received, confirming and
  credited, and the account page links back to it.
- A support form that reaches you by email, encrypted to your PGP key if you set one. Nothing is kept
  on the server. Off until `SUPPORT_TO` is set.
- With `SUPPORT_TO` set, the API also emails you when something fails, at most once an hour: what
  failed and how often, nothing about who.
- A signed fingerprint of every file the website sends, published with each release, and a script
  that compares a running site with it ([docs/verify.md](docs/verify.md)).

### Changed

- In Chromium browsers, calls send audio packets of one size and no loudness, so the encrypted traffic
  doesn't show when someone speaks.
- The privacy page is sorted by topic, with a summary and a table of who sees what.
- The VPN advice also covers public Wi-Fi.

### Fixed

- "Other coins" has its own minimum (`BTCPAY_ALTCOINS_MIN_USD`, $20 by default), shown before paying.
  Smaller amounts used to end in an error on Trocador's page.
- Only countries your Telnyx outbound voice profile allows are offered and priced. Calls anywhere
  else used to fail after the browser connected.

## [0.1.1] - 2026-12-21

### Changed

- Shorter README and changelog.

## [0.1.0] - 2026-12-21

First release.

### Added

- Anonymous accounts: a 12-word passphrase made in the browser. The server stores only a keyed
  hash of it.
- Calls from the browser to phones worldwide through Telnyx, charged per minute from prepaid
  credit. Emergency, premium-rate and other costly numbers are refused.
- Top-ups with BTCPay Server (Bitcoin, Lightning, Monero, other coins through Trocador) and,
  optionally, Stripe cards with a daily spending cap.
- No call or payment history and no visitor logs. Logs are scrubbed of IP addresses, phone
  numbers, passphrases and tokens.
- Rate import from Telnyx's rate deck, with markup, a minimum price and billing increments.
- Web app: start page, how it works, rates, signup, login, dialer, top-up, account, FAQ and legal
  templates, and a warning when you're not on a VPN.
- Optional onion site.
- Admin command line: rates, accounts, credit and debit, bans and stats.
- Docker Compose setup with Caddy (automatic HTTPS), Postgres and locked-down containers.
- A privacy check (`pnpm e2e`) that fails on any third-party request, missing security header or
  weak session cookie.
- Docs: README, `SELF_HOSTING.md`, `docs/privacy.md`, `docs/oracle-cloud.md`, `SECURITY.md` and
  `CONTRIBUTING.md`.
