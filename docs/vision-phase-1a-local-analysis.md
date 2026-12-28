# Phase 1A.2 — Direct local camera analysis and approved visual memory

Built on the user-tested Phase 1A.1 bridge. No Blender add-on changes, new packages, external service, agent permission changes, or vault migration. The normal Web, YouTube & Sources image-analysis workflow remains unchanged.

## Live workflow (isolated test instance)
1. Start LM Studio's local server with a locally installed, loaded model that supports vision. In the test Second Brain instance, set Settings > AI Providers' existing custom/direct endpoint to the LM Studio OpenAI-compatible URL (normally `http://127.0.0.1:1234/v1`). Do not choose Hermes or a remote/cloud endpoint. Model inventory is shared with the existing Image Analysis workspace; no model download/load is initiated by Second Brain. The top-bar chat model need not be a vision model.
2. Pair the existing Blender add-on on the test port (normally 3001). Request a frame, then click Capture requested frame in Blender. A connection expires after 15 minutes from pairing; re-pair if needed.
3. Click **Review with local AI**. Select a vision-capable loaded model, refresh status if necessary, enter a focus/question and select Direct (one inference) or Detailed (one retry for invalid structured output). Camera input is the original verified whole frame only. Confirm inference explicitly. No note or attachment is written by analysis.
4. Compare the model's answer to the visible frame, especially uncertainty and interpretations. Edit findings if needed. This is inference over a static image, not actual scene-graph inspection, and cannot reliably establish hidden geometry, numerical transformations, materials, rigging or object identities from pixels alone.
5. Select **Approve & save visual memory** and confirm. A searchable Markdown note in Sources and a content-addressed image under Sources/Image Attachments are created by the existing approved-save flow. The note includes the verified capture hash, opaque application/project/session/revision/command/source IDs, time and dimensions, model, findings, and local-only/vision-capture tags. The existing saved images interface can reopen the attachment as an ordinary saved image for append-only reanalysis. No extra memory database or autonomous memory ingestion.
6. Back returns to preview. Stop & clear or navigating away revokes capture access; new frames invalidate old drafts. A capture can be analyzed again with a different focus/model while active. The connection deadline is unchanged while analyzing. If revoked during inference, the already-dispatched local model request may finish but its output is discarded by the server. Saved approved notes remain in the vault. No live chat stream, object mutation, cloud inference or background analysis is introduced.

## Security boundary
- The browser passes an opaque capture command ID, not new image bytes. The image service resolves the original from the authenticated in-memory capture ledger, checks digest/dimensions, and binds the server-issued provenance to the existing signed preview. The camera client ID, master session (if configured), vault, direct loopback, current frame, and runtime are checked at inference and again at save. The ledger's defensive provenance copy contains only opaque IDs, no project file paths or secrets.
- The camera path refuses client pixels, regions and saved-note targets, and mandatory model inventory checks block known text-only, unloaded or unlisted models. Compatible-only inventory remains advisory and requires the same explicit user confirmation as existing Image Analysis. The configured local runtime itself must be trusted not to forward data to a cloud service.
- A camera preview cannot be downgraded to an ordinary image by editing its signed fields; the original verified whole image is used at save. Camera source comparisons are denied, and camera saves force the existing local-only privacy tags even if a client requests otherwise. No agent or MCP tool is added; existing user-managed vault permissions and privacy policy still apply. Plain manual downloads/imports are ordinary images without authenticated capture provenance.
- Only the active frame can be saved, even if signed preview TTL has not expired. Stop, lock, session expiration, vault switching, backup restore, or replacing the frame invalidate access. This is deliberate to keep session-bound material in memory. The UI does not send pixels when requesting inference or approval. Browser downloads remain an explicit independent action.

## Automated and manual acceptance
Run these using the repository's installed dependencies:

`npx tsx --test tests/vision-protocol.test.ts tests/vision-session.test.ts tests/vision-http.test.ts tests/vision-analysis.test.ts tests/image-analysis.test.ts`

`npm run lint`, `npm run build`, and `npm test`.

The new mocked HTTP tests cover exact ledger pixels sent only to the configured loopback model, mandatory model capability check, cross-client refusal, forged provenance, supplied-image/crop refusal, remote endpoint refusal, never saving before approval, private tags, note and image integrity, source comparison denial and revocation during inference. They do not prove a real model understands a scene; Windows/Blender/LM Studio smoke tests must verify that.

Known pre-existing Brain Scan acceptance failure is tracked separately. Verify the normal image analysis workflow is not regressed. Do not use the production vault for the first test.
