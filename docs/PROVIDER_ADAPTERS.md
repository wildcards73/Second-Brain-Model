# Adding a New AI Provider Adapter

All LLM providers inside Second Brain OS implement the unified `ProviderAdapter` interface defined in `server/providers/adapters.ts`.

## 1. Adapter Contract

```ts
export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly name: string;
  inspectStatus(customBaseUrl?: string): Promise<ProviderStatus>;
  execute(input: AdapterExecuteInput): Promise<AdapterExecuteOutput>;
}
```

### Responsibilities
1. **`inspectStatus()`**:
   - Returns `locality: 'local' | 'remote'` (loopback endpoints are `'local'`; anything off-machine is `'remote'`).
   - Reads credentials **only** from `process.env` on the backend. Never expose raw secrets in the returned object.
   - Probes installed/available models where supported (e.g. Ollama `/api/tags`, OpenAI `/models`) and provides manual fallback IDs + actionable recovery hints (`actionHint`) if offline.
2. **`execute(input)`**:
   - Uses `buildGroundedContextPrompt(input)` so retrieved research excerpts are fenced inside `<untrusted_research_material>` tags to block prompt injection.
   - Extracts real provider rate-limit headers (`x-ratelimit-*`, `anthropic-ratelimit-*`, `retry-after`) into `telemetry`. Set `sourceType: 'measured_by_app'` whenever the provider does not report limits or token counts.

## 2. Registering Your Adapter

1. Add your provider ID union member to `ProviderId` in `server/providers/adapters.ts` and `BackendProviderId` in `src/types/brain.ts`.
2. Register an instance inside `ProviderRegistry`'s constructor in `server/providers/adapters.ts`.
3. Add optional backend environment variable names to `.env.example` and `setup-windows.ps1`.

The `AskChatView` searchable grouped model dropdown, Cloud Pre-Send Confirmation gate (for `locality === 'remote'`), and Usage & Reset Panel will integrate automatically.


## 3. Action-capable providers: Hermes

Hermes is intentionally an exception to the generic LLM grounding contract. Its dedicated adapter accepts only explicitly confirmed Direct Chat calls, uses the backend-owned numeric loopback endpoint and separate gateway secret, and forwards a single user message. It never attaches retrieved passages or earlier chat messages. Structured task execution rejects Hermes rather than falling back to another model. A local gateway does not verify its upstream model, so privacy policies are evaluated conservatively as remote; the UI requires explicit agent consent for each message. Do not use the generic custom endpoint to bypass these protections.
