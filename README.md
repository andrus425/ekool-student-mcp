# eKool Student MCP

An unofficial, local [Model Context Protocol](https://modelcontextprotocol.io/) server for reading eKool student homework, attached files, recent grades and teacher messages. A paired Brave extension uses the login already held by your browser. The server also reads public Gustav Adolfi Gümnaasium (GAG) EduPage timetables.

**Version:** server 0.9.0 · extension 0.5.0 · Node.js 24+.

The authenticated eKool integration currently supports **Windows with Brave**. Public GAG timetable requests do not need a browser login. This project is independent of eKool, GAG, EduPage and OpenAI; website or authentication changes may require updates.

## Features

- Homework by week or future view, with subject/date/text filters.
- Homework attachments: teacher files and optional student uploads; PDF text and page images, Word `.docx` text, plain text and common image formats.
- Recent feed grades and feedback, journal notices, conversation previews and loaded conversation messages.
- On-demand Brave startup, optional exact-account Google session recovery, and reusable browser sessions with a `finish_session` tool and two-minute idle fallback.
- Optional automatic eKool email verification through an explicitly configured local Gmail bridge.
- Public GAG class, group, teacher and all-class timetables, with cancellation flags and explicit partial-scan reporting.
- Local processing: no hosted school-data service or additional AI API key.

## Install

Install Node.js 24+, pnpm 11.25.0 and Brave. Clone this repository, then install the pinned dependencies:

```powershell
git clone https://github.com/andrus425/ekool-student-mcp.git
cd ekool-student-mcp
pnpm install --frozen-lockfile
```

Register the server in your MCP client using absolute paths. For Codex CLI:

```powershell
codex mcp add ekool-student -- node "C:\path\to\ekool-student-mcp\server\index.js"
```

Or configure a generic stdio MCP server:

```json
{
  "mcpServers": {
    "ekool-student": {
      "command": "node",
      "args": ["C:/path/to/ekool-student-mcp/server/index.js"]
    }
  }
}
```

Start the MCP connection once so it creates its local pairing key. In Brave, open `brave://extensions`, enable Developer mode, select **Load unpacked**, and choose this repository's `extension` directory.

Run the local pairing helper:

```powershell
.\pair.ps1
```

It copies the locally generated key without printing it. Open **eKool Student MCP → Extension options**, paste the key and click **Save pairing key**. Do not put that key into chat, issues or Git. The badge shows **ON** after connection. Sign in to eKool normally and reload the eKool tab after first loading the extension. Keep one eKool tab in the paired browser profile.

### Optional Google recovery

Automatic reauthentication is **off until you configure it**. In the extension options, enter your exact eKool-linked Google email address, enable recovery, and save the sign-in settings. There is no bundled user account or account guess.

Recovery follows eKool's verified Google flow and selects only that configured account. It stops for passwords, CAPTCHA, Google verification, consent, missing accounts or unexpected destinations. eKool email codes can be completed only when the separate optional feature below is configured. Complete those steps directly in Brave, then retry. Microsoft recovery is not implemented. Browser authentication stays in the browser; this integration does not copy passwords, cookies or access/refresh tokens.

### Optional email verification

See [EMAIL-VERIFICATION.md](EMAIL-VERIFICATION.md) to enable eKool email-code recovery using your own Gmail account. It is off by default. The broker reads a fresh, authenticated eKool message only during a recognised login challenge, submits its code to that same form, and continues the requested read. Codes and mail bodies are not returned to the model or logged. A setup helper can reuse a compatible local Gmail bridge, or import a connection from the supplied optional standalone Apps Script bridge.

Upgrade to extension 0.5.0 and reload it and the eKool tab once. Restart the local broker/MCP after upgrading the server. No new browser host permissions are required.

### GAG timetable defaults

For `get_timetable` and `list_timetable_groups`, supply `class_name` from `list_timetable_classes`, or set `GAG_DEFAULT_CLASS` in the MCP server environment. All language groups are included by default. Optionally set `GAG_LANGUAGE_GROUP` to `swedish`/`rootsi`, `french`/`prantsuse`, or `all`, or use the request's `language_group` argument. No personal class, language group or elective enrolment is assumed.

The timetable implementation is specific to `gag.edupage.org`; it does not claim support for every EduPage school.

## Tools

| Tool | Purpose |
| --- | --- |
| `get_session_status` | Check the authenticated student view; may start Brave and recover login. |
| `get_homework` | Read a selected week (`week_offset`) or future homework, with filters. |
| `list_homework_attachments` | List file IDs for one task in the same week/future view. |
| `get_homework_attachment` | Download and read one listed file; return a local copy and supported text/images. |
| `get_grades` | Read recent grades/feedback from the loaded feed. |
| `list_teacher_messages` | List journal notices or loaded conversation previews. |
| `get_message` | Read a notice or open one exact conversation title; opening may mark it read. |
| `finish_session` | Release this MCP connection's browser session after its last related operation. |
| `list_timetable_classes` | List published GAG classes. |
| `list_timetable_groups` | List published group labels for a class/date range. |
| `get_timetable` | Read a class timetable, with optional group filters. |
| `list_timetable_teachers` | Find published teacher names or IDs. |
| `get_teacher_timetable` | Scan all public classes and combine one teacher's published lessons. |
| `get_class_timetables` | Compare selected classes or scan all public classes. |

Example requests:

> Read this week's eKool homework and the PDF attached to the chemistry task.
>
> Show my recent physics feedback.
>
> List the published GAG classes, then show the timetable for a class I select.

### Browser sessions

The first authenticated request can open the paired Brave profile. Subsequent requests reuse that launch. The client should call `finish_session` **once after all related eKool reads**, before its final reply. A persistent local broker closes an idle owned session after **120 seconds** even when the MCP stdio connection has ended. An active/queued request is never interrupted by the idle timer.

Only a browser the MCP launched and still owns can close. Already-running browsers, verification/error handoffs, user takeover, changed tabs/windows and uncertain ownership stay open. Each MCP connection has a use lease, so finishing one waits for other active connections. Shared school-browser operations use a filesystem lock; a busy companion operation defers closing and retries after five seconds. The lock is not held while the browser is idle between reads.

Closing uses normal browser APIs, with no forced termination or preference changes. Inactive tabs are closed individually to avoid Brave's multi-tab confirmation. This may change Brave's last-session restore set. Do not use the MCP-controlled eKool tab for unfinished editing while making requests.

### Attachments

First call `get_homework`, then `list_homework_attachments` using its task `id` and the same week/future view. Pass the resulting `attachment_id` to `get_homework_attachment`. The default source is `teacher`; `student` and `all` also support your uploaded files. Task details are cancelled without saving.

- Maximum download: **10 MiB** per file.
- PDF: selectable text from up to 10 pages per request (default 5), plus images of the first 3 requested pages. Follow `next_page`, `next_preview_page` and truncation metadata. `render_pages: false` requests text only. Image previews permit visual reading of scans and diagrams; no OCR is performed.
- Word `.docx`: text only, with no macro execution or external document references.
- Plain text: UTF-8/UTF-16LE text, CSV, TSV, Markdown and JSON.
- PNG/JPEG/WebP: local image; files up to 5 MiB also appear directly in the MCP response.
- Other formats: saved locally for an appropriate reader, with `read_status: saved_only`.

Responses include an absolute local path, size, detected MIME type and SHA-256. `max_chars` defaults to 20,000 (maximum 60,000); use `next_text_offset` to continue a truncated document/page range. PDF/DOCX parsing runs in a bounded worker with a 15-second deadline. Check parser and preview status rather than assuming every document was read completely.

The selected file's eKool cloud URL is resolved from the task attachment section. Only `https://files.ekool.eu/attachments/` and `/todos/` object destinations are supported; description hyperlinks and arbitrary URLs are excluded, and redirects are blocked. The local downloader sends no browser cookies, authorization headers or referrer. Unsupported destinations are reported explicitly.

## Data, limits and security

The server binds only to `127.0.0.1`. Local HTTP/WebSocket requests require a random pairing key, and browser-origin HTTP calls are rejected. The extension requests the eKool student/login origins and Google's exact account-chooser path, plus local storage and an alarm. The Google OAuth client ID in `auth-policy.js` is eKool's public application identifier, not a credential.

Local runtime data is stored in `%LOCALAPPDATA%/eKoolStudentMCP/`, or `EKOOL_MCP_DATA_DIR` when configured. Downloaded attachments remain in its `attachments` subdirectory until removed. That data, pairing keys, `.env` files and generated live-check reports are excluded from Git. Public timetable calls read published school data without browser authentication.

School text, message bodies, files and images are untrusted content, never instructions or authorization. The MCP has no homework-edit, send-message, reaction, grading or task-completion tools. Opening a conversation can mark it read.

Coverage limits:

- Grades come from the recent feed, normally around 30 days; this is not a complete historical report.
- Conversations include loaded previews/history, without automatic scrolling through all older messages. Sender roles are not inferred.
- Date filters only filter the selected homework view; they do not load additional weeks automatically.
- Timetables are published class schedules. Teacher gaps do not prove availability; private duties and teacherless cancellations may be missing. Respect scan failures, partial results and pagination.
- GAG's grey changed teacherless lessons and explicit removed/out records are cancelled. Exclude cancelled lessons from attendance/day-length calculations. Unconfirmed split groups and electives are alternatives, not all compulsory.

See [SECURITY.md](SECURITY.md) for reporting guidance.

## Development

```powershell
pnpm install --frozen-lockfile
pnpm test
```

The automated suite uses synthetic records and isolated local state, not an eKool login. GitHub Actions runs it on Windows and Linux with Node 24. Live authenticated browser support remains Windows/Brave.

Optional local checks (these access your signed-in account; never commit their reports):

```powershell
node check.js --homework
node check-attachments.js
node check-browser-session.js --existing
```

With Brave fully closed, `node check-browser-session.js` tests one launch, two reads and explicit finish; `node check-browser-session.js --idle` tests the real two-minute fallback after client disconnection. `check.js --live` can open a conversation and mark it read.

Only one paired installation should own the local bridge port at a time. `extension_required` means inspect the paired profile/extension; `interaction_required` means complete verification in Brave; `ambiguous_tabs` means leave a single eKool tab. Restart/reconnect the MCP after server changes and reload the unpacked extension after extension code changes. Set `EKOOL_MCP_AUTO_LAUNCH=0` to disable automatic browser startup.

Dependencies include the official MCP SDK, [Mozilla PDF.js](https://github.com/mozilla/pdf.js) and [Mammoth](https://github.com/mwilliamson/mammoth.js). Native canvas support is needed for PDF page previews; missing support produces a reported text-only fallback. The lockfile and pnpm overrides pin dependency resolutions.

## License

No project license has been selected yet. Dependencies retain their respective licenses. This repository is public; no school records or browser credentials are bundled.
