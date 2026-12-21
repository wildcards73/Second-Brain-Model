# UI Phase 1 — Navigation and settings

The new sidebar groups existing features by purpose. Collapse it for more working space, or open the menu on narrow screens. Home is now the opening page. Knowledge Map remains available under Knowledge.

| Group | Destinations |
| --- | --- |
| Home | Local workspace summary |
| Knowledge | Notes & Search, Knowledge Map, Maintenance, Connected Folders |
| Research | Web, YouTube & Sources |
| Tasks & Agents | Task Center, Agent Library |
| Projects & Goals | Projects, Goals, Timeline & Schedule |
| Ask & Chat | Ask & Chat |
| Insights | Knowledge Insights, Analytics |
| Settings | AI Providers, Connections, Agent Defaults, Security & Privacy, Vault & Storage, Plugins & Updates, Preferences |

## Where to go

- Capture a note or import files from Notes & Search.
- Open Maintenance directly to manage review schedules and approve note review updates.
- Start Research or Organize Vault tasks in Task Center. Review task-specific approvals and handoffs in their existing task detail panels.
- Create native agents or open a registered Hermes profile's task composer in Agent Library.
- Register and test Hermes profiles and manage both MCP credentials in Settings → Connections. Research profile defaults are under Settings → Agent Defaults.
- Show the map's former left-side controls using Map tools on Knowledge Map.
- Schedule blocks in Timeline & Schedule. Workspace reset controls are under Settings → Vault & Storage and require confirmation.

## Verification checklist

1. Open every sidebar destination; check its active indicator and collapse/expand behavior.
2. Visit Notes & Search, open New note, and cancel. Open Maintenance directly.
3. In Task Center, enter a draft. Visit Settings → Connections, then return; the draft should remain.
4. Verify the existing Research and Organizer profiles, without rotating keys or changing credentials. Select a profile for a task and verify the task composer uses that profile.
5. Open Settings → Agent Defaults and verify the research default. Verify the existing MCP permissions under Connections.
6. Open Knowledge Map and toggle Map tools. Open Timeline & Schedule and check the schedule blocks.
7. Verify that reset controls are not exposed in everyday workspace navigation.
8. Disconnect the network and verify local note capture, search, and maintenance still work. Closing the Tasks view does not stop an already-started server-side run.

Phase 1 changes navigation and user-interface composition only. It does not change vault format, MCP permissions, agent execution scope, server-side queue behavior, or offline requirements. The Home dashboard was implemented in Phase 2 and the unified approval inbox in Phase 3.

### Layout regression check

Switch repeatedly between Maintenance, Task Center, Notes & Search and Settings after opening a long note or scrolling a long list. The central frame should stay the same size; scroll content inside the active page instead of growing the whole shell. Verify that the sidebar still scrolls independently, and collapse/expand it while Maintenance is open. On narrower windows, the Maintenance list and review details stack based on the actual content pane width. Check that the bottom of the review and Settings controls remain reachable. No note, schedule, or permission changes are part of this layout correction.

The current page, persistent Agent workspace, and persistent Ask & Chat tools now have separate, noncolliding React keys and explicit visibility. Switch from Maintenance to every other sidebar destination, including both Ask & Chat tool modes, and confirm Maintenance is no longer present. Return to Task Center and verify an unqueued draft remains intact.

## Phase 2 — Home

Home shows a local snapshot of indexed eligible Markdown notes, maintenance queue/due counts, persisted agent tasks, and the latest 30 undecided Organizer reviews with MCP evidence. It includes only reviews with at least one proposal passing existing eligibility checks; Phase 3 moves final preview and approval into Approvals while Task Center keeps the original task details. Older reviews remain in Task Center. Task states are the latest saved states (not live gateway status); use Task Center for live monitoring. Refresh Home or return to it to reload. No gateway request, model call, source check, task dispatch, index refresh, approval, or note write is initiated by the dashboard.

Verify Home in My Brain, click a recent note, maintenance item or saved task to open that exact item, then return Home. Confirm a pending Organizer review disappears after the original approval/rejection workflow. Try with Hermes stopped and network disconnected; task cards should remain readable as saved snapshots. Simulation omits personal dashboard data. The Home snapshot respects the existing session gate and does not extend session inactivity on background GET requests.

## UI Phase 3 — Approvals

- **Home → Needs your attention → Approvals**: inspect saved Hermes requests and verified Organizer recommendations. The sidebar has a dedicated Approvals destination.
- **Task Center**: choose General task, Research task or Organize vault. Profile, scope, inventory and working-folder controls are under Advanced execution settings. Profile and scope remain visible above the collapsed controls. Queue and Start still require explicit actions.
- **Organizer**: open its completed review in Approvals; select individual changes, preview, confirm or reject. Decision history exposes prior batches and the existing guarded undo. Incomplete batches remain visible for recovery.
- **Maintenance**: preview a review, then Send to Approvals. Review the exact append and source acknowledgements before confirming. A staged preview is held only in the current browser session, cleared on browser reload/lock/vault switch, and expires after 15 minutes; edit and preview again if expired or stale. Queued reviews are not approvals. Maintenance has existing review history, not Organizer batch undo.
- **Hermes**: pending tool requests use the existing one-time approval/denial API, which checks the current request identity and generation. Clarifications and uncertain runs must be inspected in Task Center/Hermes. Hermes decision history is in the original task.
- Loading Approvals does not contact the gateway, request sources, dispatch tasks or change vault files. Its local UI summary is authenticated when security is configured and excludes sample-vault data. Refresh to check the saved snapshot. Actual mutations retain their existing safeguards.
