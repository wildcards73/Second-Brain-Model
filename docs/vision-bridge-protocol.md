# Vision & Interaction Center — Phase 0 protocol
This is an isolated foundation, not a live bridge. There are no bridge endpoints, UI controls, engine plugins, provider calls, project modifications or MCP routes in this change. No application is registered or granted access by default.

## Supported design targets
| Adapter ID | Application | Roadmap |
|---|---|---|
| blender | Blender | First camera/viewport implementation |
| unity | Unity | Second, editor/runtime camera |
| unreal | Unreal Engine | Future optional editor/runtime adapter |
| roblox | Roblox Studio | Future optional Studio/playtest adapter |
| android-studio | Android Studio | Future optional IDE/emulator adapter |

Application names are a static catalogue, not installed or connected apps. Runtime capability and installed engine-version checks belong to each adapter. Adding one must not require changes to model providers or vault storage. Sources include viewport, camera, game-view, screen or preview, so no 3D pose is mandatory for a flat screen. Future optional spatial metadata should use an explicitly versioned extension, not arbitrary extra fields.

## V1 contracts
`src/types/vision.ts` defines wire and UI contract types without runtime dependencies. `server/vision/adapterRegistry.ts` validates manifests at runtime, accepts registration only through trusted server code, rejects unknown versions or extra capabilities and supports revocation. V1 uses an exact adapter version match as a conservative start. A future compatibility table must be explicit and tested.

Example test manifest (no live adapter implied):
```json
{"adapterId":"mock-screen","adapterVersion":"1.0.0","protocolVersion":1,"modes":["emulator"],"sourceKinds":["screen"],"operations":["capture"]}
```

No registration from untrusted manifests or installed executable code. Capability intersection is **not authorization**. The future pairing/session owner must independently authorize a concrete application instance, project, mode, revision and source IDs, then construct its own ledger. No raw paths, URLs, filesystem operations or generic commands are accepted. Only capture is implemented; mutation operation names are reserved permission vocabulary, not executable handlers.

A ledger issues a server-generated UUID command, opaque session/source/identity fields, requested dimensions and deadline in Unix milliseconds. Adapter echoes command/session/source/identity and submits either a typed failure code (no frame) or a captured timestamp, MIME, dimensions, canonical base64 image and SHA-256. Timestamps use local host Unix time; future off-host adapters require a distinct design. The session owner must obtain current trusted identity and pass it independently on issue and accept, never derive it from result claims. A revision or mode change closes the current ledger. Unknown, late, expired, duplicate and cross-instance/project results are rejected. Matching results are consumed once before image content validation; no automatic retry. A mismatched envelope is rejected without consuming valid pending work.

## Bounds and safety
- Default session 15 minutes, maximum 10 capture commands, at least one second between requests, one outstanding command, 30-second command deadline. No background capture loop.
- Up to 1280 pixels per axis and 921,600 total requested pixels, permitting 1280x720 landscape or 720x1280 portrait. Returned dimensions cannot exceed requested dimensions.
- Maximum 5 MiB decoded PNG/JPEG/WebP; reject noncanonical base64, verify independent SHA-256 and actual dimensions with a required injected image validator. Ledger never saves bytes or sends them to AI.
- Phase 1 transport must bound JSON body bytes before parsing, authenticate adapter requests, restrict loopback/host/origin, rate-limit malformed input, and use existing image validation (including content limits) before preview/storage/inference. Unit tests use an exact known fixture validator, not a production decoder.
- Lock, disconnect, vault switch and explicit pause/stop must revoke/cancel ledgers through their owner. Global session limits, global byte budgets, expiry cleanup, registry ownership and revocation lifecycle are Phase 1 responsibilities. Re-registration invalidates older ledgers. No authorization is inferred from a manifest, ID, model output or visible text.
- Actual receipt provenance is transport-verified only to the extent the adapter and session are trusted; digest proves byte integrity, not semantic truth. No saved capture or persistent credential in Phase 0.

## Interaction roadmap
Observation-only, per-action approval, supervised task authorization and bounded autonomous editing will be configurable modes. Default preferences grant no operations. Creating and modifying objects are eventual core capabilities; delete, script edits, saving, execution, build, deployment and publishing require their own grants. Future actions must be typed, target/revision-bound, time and budget limited, checkpointed where possible, audited, and subject to emergency stop. No unchecked command/script/eval tools. Cloud transfer remains independently optional and disabled. Hermes and existing knowledge MCP scopes are untouched.

## Testing
Run the focused tests:
```sh
npm exec -- tsx --test tests/vision-protocol.test.ts
```
Node 24 can also execute these isolated tests with `node --test tests/vision-protocol.test.ts`. The regular npm test script includes them. Before merging, on a normal checkout run `npm install`, `npm run lint`, `npm run build`, and `npm test`. The phase 0 connector-based development environment did not have a full repository checkout; the focused native Node tests are not a substitute for the baseline/full regression suite. Phase 1 will add actual Blender pairing plus a read-only capture and the existing image review workflow.
