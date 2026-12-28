# Research → Knowledge Organizer workflow

## Already saved a research note?

Open the completed research task and choose **Send to Knowledge Organizer**. Confirm the profile, then choose **Open Organizer review** and **Start**. The app rechecks the receipt and access. A skipped handoff can be retried after resolving the issue. Each research task can queue one review. No research rerun or new note is needed.

For future research, select the follow-up profile under **After verified research** and choose **Save as default**. This browser remembers only the profile ID. You can override it for one task or select **No follow-up review** and **Clear default**. Existing tasks keep their original choice.

## Use the workflow

1. Open **Tasks & Agents → Task Center**, choose **Research task**, and select the registered Research Agent with **Research profile — configured + observed** tool scope and required MCP save/readback enabled.
2. In **After verified research**, select **Queue review · Knowledge Organizer** (or another explicitly registered knowledge profile configured with the dedicated `/mcp/organizer` read-only endpoint). The default is **No follow-up review**. Queue and explicitly start the research task as usual.
3. When the app receives a completed research status and verifies a saved/read-back note in the current accessible vault, it queues one local Organizer task. The research task shows the linked follow-up; use **Open Organizer review**. If the app is closed or locked, this happens when terminal status is reconciled on the next unlocked task refresh, not while locked.
4. Click **Start** to authorize that new session. It asks the Organizer to read the specific verified research note, optionally up to two related notes, and return structured recommendations. Start is blocked if the original note or receipt no longer matches or if privacy rules prevent access. The usual scope, credentials, budget and tool-event checks still apply.
5. Review the authenticated results, preview and approve or reject individual changes. Undo is unchanged. See [ORGANIZER-APPROVALS.md](ORGANIZER-APPROVALS.md).

## Design and limits

- The opt-in and linked tasks persist in the existing local task history; no extra service, model, connector, credential or internet dependency is added. The handoff queues work but never submits it automatically. No raw research output, previous chat transcript, note body or secret is copied to the next profile; only the targeted verified note ID and fixed review instructions. The agent retrieves note content via the dedicated read-only MCP endpoint.
- The source may be a newly written/updated note or an exact-content reused note, provided the required task-linked storage/readback receipt still matches. The child uses a fresh session and the Quick review budget (3 distinct note bodies, 5 minutes, 25 observed tool starts). The dedicated Organizer MCP blocks additional distinct body reads once that budget is used, including truncated reads; inventory metadata remains available. A handoff review must fully read the specific source content hash and cite the target note ID; reviewing unrelated notes alone cannot satisfy it. Optional proposal priority is advisory only and never grants permission to apply a change.
- Failed, cancelled, stopped, unverified or inaccessible research does not queue a review. If the Organizer configuration is unavailable or the local task limit is reached at reconciliation, the source task records a skipped handoff; no automatic retries. The selected profile is checked again before admission; no default profile fallback. The source and child are recorded together in a local SQLite savepoint, avoiding duplicate queue entries on repeated polls. Keep source task history until the follow-up finishes or is removed.
- A queued follow-up is not a sandbox or proof of the actual upstream model. Hermes configuration and existing reactive monitoring limitations remain unchanged. Keep LM Studio running, verify no cloud fallback, avoid concurrent Organizer Desktop calls, and use the existing local privacy controls. Research may still require internet access for web sources; the handoff and Organizer phase operate locally.

## First live test

- Back up the vault and local app data. Queue a short research task with the follow-up selected. Confirm the research receipt is verified and precisely one Organizer item is queued, with no automatic remote run. Refresh Task Center and verify no duplicate appears.
- Start the linked review; verify bound evidence contains the research note ID, preview one useful recommendation, then reject or apply and undo it. Retry with a failed or stopped research task to verify nothing is queued. For an offline test, disconnect only after the research is saved, then reconcile/open/start the locally queued review with Hermes and LM Studio still running.
