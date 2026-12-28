# Combined camera and scene intelligence (read-only)

Requires Blender adapter 1.1.0 from structured inspection. No new adapter installation, libraries, cloud calls, MCP tools or object mutation are introduced.

1. Pair with the local Vision & Interaction workspace in a personal vault.
2. Request and complete scene inspection and camera capture after the last edit.
3. Choose **Review image + scene with local AI** (the existing **Review with local AI** remains image-only).
4. Choose the loaded LM Studio vision model. Optionally change the focus. Confirm **Analyze image + scene**. The original pixels and bounded scene report are sent to the same direct loopback runtime.
5. Compare AI observations against both the image and the structured inspector, edit findings if needed, and optionally approve saving.

Both inputs are validated by the existing session broker and independently timestamped. Scene labels are data, not instructions. The model is asked to attribute observations to image vs scene report, and to acknowledge discrepancies, omitted data and uncertain correspondence. No claim of synchronous state or correct object-to-pixel identification is made. The broker rejects inventories above 16 KiB of serialized observation JSON rather than silently truncating them further; ordinary image review and inspection remain available. The existing inspection limits (64 objects, bounded material/modifier/collection and bone lists) still apply.

Only the owning browser and current session can combine evidence; client-supplied scene payloads are rejected. Replacement of either input, session expiry, lock, vault change, or disconnect invalidates the combined review. Revalidate before/after inference and on approval. No fallback to cloud or agents, no background inference. A running local request may finish after revocation; its result is discarded. Any saved note is local-only and stores approved findings, the original camera image, and a signed preview's scene receipt (inspection ID, time, frame, counts, SHA-256); raw scene JSON is deliberately not persisted. The digest is an evidence reference, not a substitute for retaining the original scene report.

## Acceptance
- Existing ordinary image analysis, camera-only review, and inspection still function.
- Scale a cube to (2,2,2), add a UV sphere, capture/inspect, then ask for scene mesh counts and local scale alongside visible shape. Check exact values against inspection, not AI guesses. A partially visible or off-camera sphere is not proof of absence.
- Verify model review shows separate timestamps and explicitly acknowledges timing uncertainty; no interpretation changes the Blender scene.
- Approve a memory in an isolated test vault; check Sources note attachment, local-only and vision-scene-analysis tags, both source receipts and no raw scene JSON.
- Stop & clear or replace an input, verify the prior review cannot be saved. Invalid IDs, other browser, oversized report and supplied metadata are rejected before any vision inference.
- Run the focused protocol, session, inspection, HTTP, vision-analysis and image-analysis tests, lint, and build.
