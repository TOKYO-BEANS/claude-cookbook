# Mail through Proton: updates and DNS

Companion to [proton-mail](proton-mail.md).

- **Updates:** Bridge auto-updates OFF. New release needs full vetting ([connecting](connecting.md)): GitHub `.deb`, signature key ID `E6234B07` (checked against Proton's page), 3 scanners, sandbox run, then owner's `sudo` pw via `request_secret`. Owner accepted 3.27.2 findings (Trivy 58 high, 20 November 2026); newer builds' findings go to owner again.
- **DNS (`nofix.dev`, Cloudflare key `cloudflare-wrangler`):** Proton verification TXT; MX `mail.protonmail.ch` 10, `mailsec.protonmail.ch` 20; SPF `v=spf1 include:_spf.protonmail.ch include:_spf.mx.cloudflare.net ~all` (keeps Email Routing include); 3 DKIM CNAMEs. Email Routing keeps `in.nofix.dev` (apex "misconfigured" expected). DMARC `p=reject` stays (why: Proton signs with DKIM).
