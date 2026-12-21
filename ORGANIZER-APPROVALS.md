# Knowledge Organizer — Review & Approve Changes

The Organizer remains read-only. The existing dedicated five-tool MCP endpoint and credentials are unchanged. Second Brain itself performs approved changes locally; no cloud provider or new dependency is required.

## First live test

1. Back up your personal vault and local application data. Stop active tasks. Install the feature branch and restart Second Brain using the Windows launcher. Hermes' existing Knowledge Organizer profile and token do not need changing.
2. In Tasks & Agents → Task Center → Organize Vault, select the Knowledge Organizer and Quick. Click **Use review template** to load the generic review with the required `organizer-changes` code block example. No edits or unrelated tools. The app also adds the output format contract to custom review objectives. The agent should provide one proposal per bidirectional link, a concrete folder destination, and only genuinely useful changes; no changes is a valid result.
3. Start the task. After completion, confirm **Session: bound** and **Verified MCP review evidence**. The **Review & Approve Changes** panel appears for verified completed Organizer reviews. The preferred format is a fenced `organizer-changes` block with a `{"changes":[...]}` JSON object. For compatibility with local models, the parser also accepts one fenced `json` block with the same strict object or a bare array of supported proposals; a bare array under the dedicated label is accepted too. Repeated/reversed links in these alternate formats appear only once. Existing canonical decision indices are preserved. All formats require the same completed-task, vault, full-read hash and preview/approval checks. Reports without eligible structured proposals remain advisory; no free-form text is executed. If formatting is missing or invalid, use the updated template and run a fresh review.
4. Select a single harmless additive tag first. Confirm nothing was preselected. Click Preview selected. Check the actual note ID, before/after metadata, and any new folders. Unselected proposals will be recorded as rejected if the batch is confirmed.
5. Confirm & apply. Verify the actual Markdown and note index in Notes & Search. Check the history status is applied. Click Undo approved batch, confirm, and verify the exact original content is restored.
6. Queue another fresh review, select a folder move and bidirectional link (and a valid existing domain if proposed), preview and approve. Verify original IDs, destination, tags/domains, links, and file bodies. Undo and verify restoration. Also test Reject all. Repeat while disconnected from the internet with Hermes and LM Studio running.

## Supported operations

Each proposal may include optional integer `priority` (1–20, with 1 highest). This is displayed as a suggested rank only; it does not reorder existing decision indices, grant permissions or preselect anything. Other unexpected fields remain invalid.

During a bound Organizer review, the MCP endpoint enforces the selected distinct note-body limit before returning any additional `get_note` results. Truncated note bodies count, repeat reads of a previously inspected note do not take a new slot, and metadata inventory remains available. If the limit is reached, finish the report using only the read notes. Completed older reviews that exceeded their budget remain advisory, so start a fresh review instead of approving them. Previous recorded decisions and undo remain accessible.

- Move an existing indexed, fully read Markdown note to a concrete vault-relative folder. Missing approved folders are created. The note keeps its filename, stable ID and domain unless a separate domain change is approved. Existing destinations are never overwritten, renamed automatically or merged.
- Add one tag (existing tags are preserved).
- Assign an existing personal knowledge-map domain; no automatic domain creation.
- Add a bidirectional knowledge link between two actually read notes; links use the existing `vault-<note ID>` map identifier in Markdown metadata. The knowledge map syncs eligible vault nodes and persisted links; its existing display limits still apply. This does not insert Markdown body hyperlinks. Duplicate analysis is advisory only.
- No deletes, merges, tag removals, arbitrary body edits, or execution of agent-supplied commands. Only one recorded selection batch per task (unchecked recommendations are rejected). A fresh review is required for another batch.

Only successfully authenticated full-note reads with the recorded content hash are eligible. The server rechecks the completed task, review receipts, original vault, live note/index hashes, privacy rules, exact selected operations, safe relative paths, and conflicts at preview and apply. If a note changed, re-review it. Existing app-generated simple UTF-8 Markdown with stable ID/domain and simple inline tag/link arrays is supported. Complex YAML, multiline target fields, ambiguous IDs and other files need manual handling; unrelated metadata and the exact Markdown body are preserved. Preview hides note body text. A note's original content timestamps remain unchanged; the organization journal records the actual change time.

## Approval and undo safety

One batch may contain at most 20 proposals and affect at most 12 notes. The local UI explicitly confirms a preview fingerprint. Organizer MCP has no approval/write/undo tools. App API calls use the existing master-password session (if configured) and same-origin loopback restrictions; these are not a sandbox against arbitrary programs already running on the PC. Finish all Hermes tasks and avoid concurrent Desktop clients or external file edits during application or recovery.

A local SQLite journal retains before/after paths and exact UTF-8 file contents, applied/rejected selections, and timestamps. It is encrypted using the existing master-password at-rest protection when configured, otherwise plaintext in the local application database. Protect full data-directory backups; the standard portable vault ZIP does not include this journal. Task history with a recorded decision is retained to keep its undo/recovery accessible. No information is sent to Hermes during apply or undo.

Undo restores the approved batch as a unit, not individual historical operations. It checks every affected file and the original destination before restoring; later edits or conflicts block normal undo. New folders are removed only if empty. Filesystem changes cannot be a single SQLite transaction: snapshots are journaled before writes, application performs index readback, and an error attempts rollback. An abruptly interrupted batch shows recovery status and blocks new approvals in that vault. Recover original files only when known before/after file contents match; otherwise stop and inspect the vault with your backups. It is not a substitute for backups or a guarantee of crash/power-loss atomicity. File contents are restored, not OS ACLs or original filesystem timestamps.

## Verification

Automated tests run on temporary local vaults and real MCP SDK reads; no actual Windows Hermes or live model is required. Verify the new structured output and apply/undo flow on your installation before merging.
