# Image Analysis

Image Analysis converts an individual screenshot, chart, diagram or photo into a searchable Markdown note without changing the AI used for chat, the Research Agent or Knowledge Organizer.

## Using it

1. Open your personal vault in **My Brain**, then navigate to **Sources → Image Analysis**.
2. Choose **Import image** for a local PNG, JPEG or WebP. For a public webpage, choose **Webpage image**, enter a URL and select **Find page images**. Confirm the single webpage request, choose one candidate, then confirm the image download. A direct image URL can also be used.
3. Start LM Studio's local server and load an image-capable model. Check the direct custom OpenAI-compatible endpoint in **Settings → AI Providers** (usually `http://127.0.0.1:1234/v1`). Select **List local models** and choose or enter the exact vision-capable model ID. Listing a model does not prove it supports images.
4. Optionally tell the model what to extract (for example, chart labels, axes, units, or screenshot text). Select **Analyze image** and confirm. The application sends the image itself, not only its filename or caption.
5. Compare the preview's summary, visible text, observations, interpretations and limitations with the actual image. Save only satisfactory findings. You may adjust the question and analyze again before saving.
6. **Approve & save to Sources** writes the searchable Markdown note and an unchanged copy of the image at `Sources/Image Attachments/<SHA-256>.<extension>`. Provenance records the original filename, webpage and image URLs where applicable, image hash, model and analysis date. The note can be opened immediately or located through normal vault search. The same image binary is reused, and retrying the same approved preview avoids another note while the in-memory retry record is retained; separate analyses can create separate notes.

## Privacy and scope

- Imported images default to the local-only checkbox. Saved notes use the configured protected-tag policy when that checkbox is selected. To give agents access to the extracted text, uncheck it **only for content you want accessible**, subject to existing MCP/search/domain/privacy permissions. The checkbox does not grant access to the original binary via MCP. It does not encrypt the attachment or prevent other filesystem-authorized software from reading it.
- The first version connects directly to a loopback OpenAI-compatible vision server; no cloud vision fallback or Hermes routing is used. Verify the local runtime itself runs your model locally and does not proxy to a remote service. An existing text-only model may not work. If LM Studio reports a model is unable to inspect images, load a vision-capable model.
- Local import, analysis, and search work without internet once a compatible model is installed and running. Public webpage/image retrieval requires explicit approval, is blocked by strict local-only AI mode, and uses the existing public-fetch safety checks. No automatic collection, background crawling, scripts, private-network URLs, redirects, credentials or query parameters. Image discovery is limited to 20 candidates in up to 1 MiB of static HTML, with typical lazy-loading attributes. Dynamic pages, protected sites, and signed CDN URLs may require importing a screenshot instead.
- Only static PNG/JPEG/WebP up to 5 MiB, 6,000 pixels per side and 16 megapixels are accepted. Raster headers are checked; this is not a full image sanitizer or dedicated OCR engine. Other formats, very large images, or animated images may need conversion before use.
- Analysis is advisory and may misread text or invent details. Captions are publisher metadata, not independently verified evidence. A signed preview expires after 15 minutes and is bound to the image hash, source metadata, active vault and UI session. No note is created until explicit approval. If writing the Markdown fails after the image copy is saved, the unchanged attachment may remain; retry after resolving the vault issue.
- No database migration, dependencies, global model/provider change or change to Hermes profiles.

## Manual acceptance test

- With the internet disconnected and LM Studio running a vision-capable model, import a small screenshot containing a distinctive heading. Verify the preview describes its actual contents and that the heading is transcribed accurately. Confirm the note does not exist until you approve it.
- Save and search for the heading under Vault. Verify the note's source path and image copy match the original file. For a non-private test note, check Ask My Notes or an already configured read-enabled MCP profile can retrieve the extracted text.
- Reconnect to the internet, find images on a simple public webpage, select just one, then analyze and save. Check both source URLs in the note.
- Run `npm run lint`, `npm run build`, and `npm exec -- tsx --test tests/image-analysis.test.ts` for automated regression tests with simulated web and vision responses. The latter verifies the actual request format and storage path but does not measure a real model's recognition accuracy.

## Phase 2: Review and verification

Image Analysis now provides five focused presets in addition to General: Chart / graph, Diagram, Document / infographic, Screenshot and Photo. These change the local model's instructions without changing its configuration. For charts, the preset asks for separate panels, axes, units, legends and metric definitions, and explicitly forbids guessing illegible values.

### Inspect and correct

- Zoom out, fit, or zoom in (up to 400% of fit); scroll the image to inspect small labels.
- Choose **Select region**, drag over the detail, or set the four pixel coordinates. Select **Analyze selected region** to send the browser-cropped PNG, rather than the entire image. The preview includes a view of the exact crop. **Whole image** clears the crop. The original source and the exact crop bytes are retained if approved. Coordinates refer to displayed image pixels; the server validates bounds, crop dimensions and hashes. The browser generates the crop, not a separately authenticated server-side image transformation.
- Choose **Edit findings** to correct the title, summary, transcription, observations, interpretations and limitations. **Restore AI draft** returns to the original model result. The original signed preview must remain valid; submitted corrections are a separate, explicitly approved payload. The saved note indicates human editing rather than falsely presenting the revised text as verbatim model output. The unedited erroneous model output is not added to the new note.
- A preview still expires after 15 minutes. Analyze again if the preview expires or the image, model, region or selected preset changes.

### Compare against source text

Open **Compare with source text (optional)** after analysis. Choose one of:

- **Public webpage:** manually confirm one public HTML or plain-text URL. The original webpage is prefilled when known. The server retrieves a maximum of 1 MiB, compares at most 12,000 characters of readable text and sends the proposed findings, excerpt and analyzed image only to the configured direct local model. No links are followed. Respect the existing privacy lock and protected-note policy; no background search or cloud fallback.
- **Paste excerpt:** paste relevant source text such as the actual figure caption or methodology from a paper or PDF, optionally supply a citation URL, and compare locally without any network retrieval. PDF fetching/parsing is not implemented.

The comparison separates potential support, potential conflicts and unconfirmed claims. Check the displayed excerpt: each retained evidence quotation must occur exactly in that excerpt, but quotation matching does **not** establish factual correctness or logical support. Unsupported quotations are not presented as evidence. Changing reviewed findings invalidates the comparison; compare again or remove it. The approved note includes the citation, mode, time, excerpt hash, and reviewed comparison/short evidence quotes, not the entire excerpt. Do not save a sensitive pasted excerpt into a non-private note. This is not independent fact checking.

### Revisit existing images

Choose **Saved images** in the source selector. The latest 200 indexed image-analysis Markdown notes (including Phase 1 notes) are listed. Select one to reopen its hash-verified original attachment and analyze it again with a new preset, region, focus or local vision model. **Approve & append reanalysis** adds a dated section to the same Markdown file, preserving its original bytes, permissions, title, tags and prior findings. Refresh the list to obtain the current note version before another review. No duplicate Markdown note is generated. A revised whole-image review should be preferred where it corrects an older analysis; a crop review covers only its own region. Earlier findings remain searchable as historical material. Deleted/moved attachments, changed note hashes, changed vaults, hidden references and stale index entries are rejected rather than bypassed. Private saved notes can be reanalyzed and compared with pasted text offline; public source checks are unavailable while the existing policy blocks those notes.

### Additional manual tests

1. Reopen the programming-language infographic or the hyperparameter chart from **Saved images**. Choose **Chart / graph** for the latter.
2. Zoom in and select one subplot. Confirm the crop preview only contains that subplot; analyze it and compare against the displayed values, axes and legend.
3. Edit a transcription error and correct the interpretation. Save the approved reanalysis; the existing note should retain the original text and gain a new dated section. Search for the corrected term. Confirm the attachment hash and existing privacy tags remain intact.
4. Select **Paste excerpt**, paste a short excerpt from the paper, and compare with the edited findings. Inspect the quotes. Edit a finding again and confirm the previous comparison is cleared. Try the public page option only on a non-private note with online access enabled.
5. Repeat the pasted-source workflow while offline. The same local runtime is used, and no new Hermes settings or database schema are required.

The automated integration tests mock the local model and web source, verify actual crop payloads, edit/preview binding, exact quote checks, privacy restrictions, stale note rejection, Phase 1 note loading, and file/index persistence. Browser canvas interaction and real-model recognition must still be verified on your computer.

### Troubleshooting incomplete JSON from a local vision model

Dense charts and reasoning-capable models can exhaust a small generation budget before finishing a structured response. The vision workflow now requests LM Studio's JSON-schema response format with a 4,096-token output allowance. Older local runtimes that explicitly reject that format fall back to JSON-object mode, then ordinary completion with the same strict response validation. This does not send the image to another provider.

If a successful local inference returns truncated, malformed, or incomplete structured data, Second Brain makes **at most one** fresh inference with more concise instructions. If the runtime reported an output-limit cutoff, the retry requests up to 6,144 output tokens; otherwise it retains the 4,096-token limit. The exact same image or selected crop is sent, and the session, active vault, local endpoint and target note are checked again. Source comparison uses the same protection without repeating the webpage fetch. Internal thinking text and incomplete JSON are not saved or repaired into invented findings.

If both attempts fail, the app reports a specific image-analysis/source-comparison error. Try focusing on a specific chart measure or selecting a smaller region. In LM Studio, verify the loaded vision model and context length can accommodate image tokens, prompt and generated output; existing model limits still apply. No global model setting is changed and no cloud fallback is used. A real local runtime may not support every schema constraint; the app validates all returned findings regardless of the response format.

### Qwen 3.5 compatibility and image input size

Qwen 3.5 model identifiers use ordinary prompt-based JSON completion for local image analysis and source comparison instead of passing a JSON grammar in `response_format`. LM Studio issue [#1773](https://github.com/lmstudio-ai/lmstudio-bug-tracker/issues/1773) reports a conflict between structured-output constraints and Qwen 3.5 reasoning. This workaround does not prove the runtime is unstuck; other models retain the original schema/fallback behavior. The same strict final-answer JSON checks and bounded retry apply, and a timeout does not trigger another inference. Other AI workflows, LM Studio load settings and Hermes profiles are unaffected.

**Balanced** analysis resolution is now the default and bounds the longer side of the model input to 1,024 pixels, without upscaling. **Original detail** skips resizing. Selecting a crop still works with either resolution. For densely labeled charts, start with Balanced whole-image review, then select a region or use Original detail to read small labels. Downsampling can lose fine text; the original remains unchanged. The exact resized/cropped PNG is previewed and hash-verified on approval, retained separately from the original when saved, and the note records the original scope and model-input dimensions. Existing saved notes and previews remain compatible. All processing stays local; no additional library, network call or database migration is needed.

If LM Studio shows prompt processing but generates no tokens, inspect local model loading, context size, GPU/CPU offload and pending requests before increasing a timeout. Retry with a small image to isolate the runtime. This fix is tested against simulated responses; real model speed and accuracy must be checked in LM Studio.

### Direct analysis (default) and Detailed analysis

Normal use requires no custom prompt. The default **Direct analysis** uses a concise preset-specific image question, a roughly 300-word answer target, and at most 1,536 output tokens per request. Chart mode asks for the chart title, axes, legends and three visible observations; other presets ask for the relevant content. Optional focus supplements this instruction. It uses a normal local vision completion with no JSON grammar, no forced sampling settings, and no automatic retry. It does not configure thinking mode or alter the loaded model or Hermes settings.

The model returns ordinary text with six simple headings. Second Brain deterministically separates clearly labelled sections; otherwise it retains the full bounded answer in the review summary without inventing categories or transcription. Review and edit the draft before explicitly approving it. If the model reports failure to inspect the image, returns reasoning alone, is timed out, exceeds bounds or reports a truncated completion, the request fails without saving. Direct analyses are signed and record the chosen mode in note provenance. **Detailed analysis** retains the preceding JSON/schema validation, bounded retry, and larger token budgets for more comprehensive extraction. Source comparison stays separately confirmed and structured. Both modes use the same local endpoint, original/analysis attachment handling, saved-note privacy, and editable approval workflow. Direct mode is not a guarantee that model reasoning will be disabled or that all image details will be recognized.

### Automatic local vision model selection

Opening Image Analysis now checks the configured direct loopback LM Studio server read-only, without scanning model folders. Its native `GET /api/v1/models` inventory supplies reported vision capabilities and loaded instance IDs. The selector prefers the configured chat-model ID only when it is confirmed vision-capable and loaded; otherwise it chooses the sole loaded, local GGUF/MLX vision candidate, or asks you to choose if multiple candidates exist. Non-vision models cannot be selected for inference through the image UI. Model IDs are exact, including instance aliases.

Choose **Remember model** to persist an endpoint-bound preference in Second Brain's existing local configuration database. The preference is restored when the page opens or the app restarts. An unavailable preferred model remains selected with a warning rather than being substituted. Use **Refresh status** after loading/unloading a model in LM Studio. **Clear preference** returns subsequent openings to automatic selection. There is no model download, load/unload API call, Hermes profile change, or cloud-provider fallback. Immediately after the explicit image confirmation, the server checks availability again before forwarding the image. A runtime may still change after the check; availability metadata does not guarantee image accuracy or prevent a separately configured runtime from forwarding requests. Confirm LM Studio is running locally without forwarding.

Older servers without the native inventory fall back to their loopback `GET /v1/models` list. This only establishes whether the exact ID is listed, not its vision or load status. Choose a known vision-capable local model once, then remember it. An absent model, inaccessible inventory or explicitly text-only/unloaded native model blocks new UI inference until corrected. No automatic alternative is used. Source comparison continues to use the exact model recorded in the signed analysis preview, with its separate confirmation. Model preferences do not change the existing image-note or vault permissions.

Manual verification: open Image Analysis with Qwen loaded, verify model and status appear without clicking refresh, remember Qwen and reopen or restart Second Brain. Unload Qwen, refresh and check the unavailable warning; load it, refresh and analyze a local image offline. If another supported model is loaded, manually choose it; the preferred ID changes only when explicitly remembered. Confirm the global AI provider and Hermes profiles remain unchanged.
