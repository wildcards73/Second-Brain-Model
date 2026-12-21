# Knowledge Maintenance — Phase 5, increment 1

## Start here

1. Update the app, launch Second Brain, and open your **local** vault.
2. In **Vault & Search**, select **Knowledge Maintenance**. The feature is intentionally inside the existing vault tab; no additional top-level navigation.
3. Choose a default review interval (30 days on a new vault). Override a note's schedule as needed. Existing notes start as **Not reviewed**; neither file creation nor file modification is treated as evidence of verification.
4. Select a note and use **Queue review** to save it in the local queue. Select **Queued** to view queued notes. Nothing runs automatically.
5. Read the current note. Optionally check a citation (online only). Enter your reviewed findings or leave the field blank for a manual review with no Markdown edits.
6. Select citations whose source changes you explicitly want to acknowledge, then **Preview review** and **Approve review**. The preview shows the exact Markdown appendix and checked source baselines, if any. Original Markdown bytes, metadata, tags, links, and text are preserved. The review date, history, and next due date are recorded only on approval. A previously modified note is flagged after the index is refreshed, even when the previous review is still within its interval.

## What works offline

- Freshness calculation, local queue, per-vault and per-note intervals, indexed-note reading, manual review tracking, approved findings append, and review history.
- No new model, Hermes profile, MCP credentials, package, external scheduler, or cloud service is required.
- Local review continues under the block-all-cloud-AI policy. Source checks and copying an external research prompt are disabled for protected notes.
- The UI uses the existing application session gate; sample vault and hidden/non-Markdown notes are excluded. Reviews require current indexed UTF-8 Markdown files (up to 256 KiB). Refresh the index when local files change outside the app.

## Optional online check

- The displayed note may expose up to 20 HTTP(S) citations. Credentialed URLs, URLs with query parameters, and recognized secrets are excluded; fragments are removed. Check one selected citation only, with explicit confirmation, using the existing public-address/SSRF checks. No crawl, redirects, AI requests, browser scripts, cookies, or note body transmission. Static HTML/plain text only; 1 MiB download limit and 10-second HTTP request timeout. HTML extraction and text fingerprints cover up to 32,000 characters, and the UI displays up to 12,000 characters of the latest readable text. These are bounded comparisons, not proof that every fact or the entire page is unchanged.
- The first successful check establishes a baseline. Later changes remain flagged until the human acknowledges the checked citation in an approved review. An unavailable source preserves the baseline and last successful check time. Checking a source never advances the note review date, changes the note, or certifies factual accuracy.
- **Copy research instructions** prepares a bounded, source-focused prompt for manual use with a suitable read-only web research profile in a General task. It does not start or queue a Hermes run, change profile settings, or use the storage-required Research task mode. A reviewer can compare returned findings against the note and append only the verified findings here. Do not treat model-generated claims as evidence of verification.

## Safety and limitations

Maintenance metadata (intervals, queues, review timestamps, content fingerprints and source fingerprints) persists in the local SQLite database and is isolated by active vault path and note ID. No source text or draft findings are stored in the maintenance tables. Approved findings are kept as dated Markdown appendices, not replacements. Moving a note with the same ID retains its review history within the same vault. The existing portable backup format does not yet include maintenance metadata; Markdown appendices are included through the normal vault-file backup. Keep a normal local database backup for schedule/history persistence.

A stale note hash, vault switch, altered preview, changed selected source check or expired preview blocks approval. The app rechecks the source privacy state/session after an asynchronous fetch. This is human-recorded review evidence, distinct from task-linked MCP evidence. The source check compares the most recent extracted version with a stored fingerprint; semantic contradiction detection, historical source snapshots, automated re-research/agent handoffs, automatic scheduling while the app is closed, and automated updates are intentionally deferred to a later increment.

## Verification

Run `npm run lint`, `npm run build` and `npm test`. The maintenance integration tests use a deterministic source reader (no outside requests), real local temporary vault files, and the existing application session middleware. For manual verification, use an expendable test note; confirm queueing and reviewing with networking disabled, a stale preview after an external edit is rejected, and an optional online source check does not write a note before approval.
