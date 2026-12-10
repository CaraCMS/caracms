# Security

How to report a problem, what caracms does to protect a site, and what it doesn't do. The
limits are listed as plainly as the protections.

## Reporting a vulnerability

Please don't open a public issue for a security problem. Use GitHub's private reporting:
the **Security** tab of this repository, then **Report a vulnerability**. Say what you
found, the version, and the steps that show it.

You'll get an acknowledgement, and then either a fix or the reason there won't be one.
Once a fix is released we're glad to credit you in the release, if you'd like that.

Ordinary bugs are welcome as issues.

## Which versions get fixes

The latest release. caracms is before 1.0 and moves quickly, so fixes ship in a new
version and are not carried back to older ones. The
[upgrade notes](packages/caracms/site-skills/caracms-upgrade/SKILL.md) say what each
version changes for a site.

## What has and hasn't been tested

- caracms has **not** had a third-party penetration test, and holds no SOC 2 or ISO 27001
  certification.
- In December 2026 the package had a security review: a read of the code, and a hands-on
  test of a production build. It covered `caracms start` and its gate, sign-in, the editor
  and its API, forms, media and the command-line tools. It found nothing that lets a
  stranger read or change content, sign in, forge a session, read a file off the server or
  run script in an editor's browser. It did find four medium and fifteen low issues; the
  mediums and most of the lows were fixed in 0.25.0, and what's left is under
  [Known limits](#known-limits).
- The review did not cover a site behind a real proxy, a private site end to end, or the
  hosted services a site connects to.

The code is MIT licensed and all of it is here. You're welcome to review or test it
yourself; test against a site you run, not someone else's.

## How a site is put together

- **Public pages are files.** They're built ahead of time and served as static files. A
  visitor reading a page doesn't reach application code.
- **What's live** is the editor (`/admin`), its API (`/_caracms/`), sign-in, and the
  endpoint public forms post to.
- **Content lives in the site's GitHub repository**, beside its code. There's no caracms
  database. Whoever can write to the repository can change the site, so that account's
  security matters more than the editor's.
- **Self-hosted, the package calls no caracms-run service:** no telemetry and no update
  check. It talks to GitHub, Redis, and whichever of the email, storage, image, video and
  spam-check services the site configures.

## Sign-in

- **No passwords for editors.** An editor enters their email and is sent a one-time link.
  Links go only to addresses on the site's allow-list, last 15 minutes and work once. Only
  a hash of the link is stored.
- **The sign-in page doesn't reveal who's on the list.** An allowed address and a stranger
  get the same answer.
- **Limits:** three link requests per address and ten per visitor in fifteen minutes. An
  IPv6 /64 counts as one visitor.
- **Sessions** are a signed cookie: `HttpOnly`, `Secure`, `SameSite=Lax`, with the `__Host-`
  prefix. A session ends after 30 days unused and 90 days after sign-in at the latest.
  Signing out ends it everywhere that cookie was copied to.
- **Removing someone** from the allow-list ends their access on their next request.
- **The backup sign-in** is optional: one user and password, set in the site's variables,
  for when email can't arrive. The password must be at least 24 characters and attempts
  are limited to five per visitor in fifteen minutes. It doesn't go through anyone's
  mailbox, so it sits outside any multi-factor rule on email. Leave it unset if that
  matters more to you than a way in when email is down.

## The editor and its API

- Every route under `/admin` and `/_caracms/` needs a session, apart from the two that are
  meant to be public: the form endpoint and GitHub's webhook.
- Every change must come from the site's own pages (the `Origin` and `Sec-Fetch-Site`
  headers are checked). No `GET` changes anything.
- The editor can write only content files inside the folders the site declares. It can't
  write code or workflow files.
- Form submissions and rich text are shown as text, through an allow-list of what may be
  rendered. Links can't be `javascript:` or `data:`.
- Uploads take their type from the file's contents, not its name, and are capped in size.
- GitHub's webhook is checked against its signature, and answers 404 when no secret is set.
- No secret is sent to the browser or written into the build.

## The server

`caracms start` is the production server. It:

- refuses to start if it can't tell where a visitor's IP address comes from, since the
  limits depend on it;
- refuses to start on a pre-launch password it can't read, and keeps the editor closed
  while the signing secret is shorter than 32 characters;
- adds `X-Content-Type-Options`, `Referrer-Policy` and, over https,
  `Strict-Transport-Security` to every response, and lets the editor be framed only by the
  site's own pages;
- limits how much an anonymous request can make it hold in memory.

## Known limits

- **No second factor and no single sign-on of its own.** Sign-in is as strong as the
  editor's mailbox. If the mail provider enforces multi-factor sign-in, the editor inherits
  it. For more, see [Hardening](#hardening-a-site).
- **No roles.** Every signed-in person can publish, read form submissions and add other
  editors.
- **No way to list or end another person's session** other than removing them from the
  allow-list.
- **The editor and the public site share an address.** A script added to the public pages,
  a tag manager container included, runs where the editor does. Treat who can add scripts
  as you treat who can edit.
- **No content security policy** is set by caracms. A site can set its own.
- **Limits are per visitor, by IP address.** They slow abuse down; they don't stop a
  determined sender. Forms need the spam check (below) to do that.
- **Redis keys aren't separated per site.** Give each site its own Redis.
- **Pre-launch password and private mode** keep a site out of casual view. They aren't a
  substitute for access control on anything confidential.

## Hardening a site

- Turn on multi-factor sign-in for the GitHub organisation, the host, and editors' email.
- Use a long random `CARACMS_SECRET`; `caracms init` prints one.
- Set the Turnstile keys on any site with a public form.
- Give each site its own Redis.
- Keep imgproxy's SVG sanitising on (its default).
- Keep caracms and Astro up to date.
- To put the editor behind your own identity provider, place an access proxy such as
  Cloudflare Access in front of `/admin` and `/_caracms/`. Two paths under those must stay
  open to the public: `POST /_caracms/form`, which public forms post to, and
  `POST /_caracms/github`, if the site uses GitHub's webhook. The origin must also refuse
  traffic that doesn't come through the proxy, or the proxy can be walked around. Editors
  then sign in twice: the proxy first, then caracms.
