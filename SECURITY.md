# Security and privacy

Use the MCP only for accounts you are authorized to access. The paired browser holds the eKool login; the local bridge's random key authorizes local read operations and guarded browser lifecycle actions.

Do not post pairing keys, cookies, passwords, verification codes, private messages, grades or homework files in public issues. Redact local account identifiers and file paths from diagnostic output. Runtime data and generated live-check reports do not belong in this repository.

For ordinary bugs, open a GitHub issue with the server/extension version, operating system, error status and synthetic reproduction steps. For a suspected security vulnerability, use GitHub private vulnerability reporting if it is available; otherwise open an issue requesting a private reporting channel without including exploit details or personal data.

Review changes to authentication destinations, allowed attachment hosts, loopback authorization, file limits, browser ownership checks and the shared school-browser lock carefully. Document text and attachment contents must always remain untrusted data.

Optional email verification uses a locally configured Gmail bridge. Protect its signing key and connection files like credentials. The public default is disabled. Authentication mail is untrusted: the broker checks freshness, recipient, Gmail receiving authentication headers and subject/body code agreement, and accepts only one matching message. Codes stay inside the local broker and isolated extension flow; never include them in issues or debug output. Read EMAIL-VERIFICATION.md for scope, deployment and revocation details.
