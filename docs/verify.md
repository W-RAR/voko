# Checking that a site runs the published code

## The risk

Free calls are encrypted in your browser, by code the website sends each time you open it.
Whoever controls the server could send different code: the encryption would look the same and quietly
let someone listen. Reading the source here doesn't help if the site sends something else.

## What the fingerprint does

A fingerprint (SHA-256) is a short number worked out from a file. Change one letter and it's a
different number. Each release here has `web-files.sha256`: the fingerprint of every file a browser
should get. If a site's files match it, they are exactly the files built from that release's code.

**Couldn't an attacker just change the fingerprint too?** Not by breaking into the website. It isn't
kept there. GitHub builds the files from the public code, signs the list and records the signature.
An attacker would need the project's GitHub account as well, and the new fingerprint would have to come
from a public build of public code, where the change can be seen.

## Check a site

You need [Node 22](https://nodejs.org) and a copy of this repository. This compares callvoko.com with
the latest release:

```bash
node scripts/verify-site.mjs https://callvoko.com
```

To also check GitHub's signature, with the [GitHub CLI](https://cli.github.com):

```bash
gh release download --repo W-RAR/voko --pattern web-files.sha256
```

```bash
gh attestation verify web-files.sha256 --repo W-RAR/voko
```

```bash
node scripts/verify-site.mjs https://callvoko.com web-files.sha256
```

To trust nobody's build, make the list yourself from the release's code and compare the two:

```bash
docker build -f apps/web/Dockerfile --target build -t voko-web-check .
```

```bash
docker run --rm voko-web-check sh -c 'cd apps/web/dist && find . -type f | LC_ALL=C sort | xargs sha256sum' | diff - web-files.sha256
```

GitHub also runs the check against callvoko.com once a day.

## What it can't do

- **Protect one person.** A hacked server could send clean files to the checker and changed ones to you.
  The check shows what the site sent to whoever ran it, then.
- **Stop an attack.** It makes one likelier to be noticed, usually afterwards.
- **Check the server.** What runs there can't be seen from outside. Free calls are
  encrypted before they reach it, so they don't depend on it; your passphrase at login, your
  balance and calls to phone numbers do.
- **Check your device**, browser or its extensions.

If your safety depends on a call, use an installed, audited app such as Signal: its code doesn't come
from a server each time you open it.

A mismatch isn't always an attack: the site may be a version ahead or behind, or someone's own modified copy. If
callvoko.com doesn't match for more than a day, please report it as described in
[SECURITY.md](../SECURITY.md).
