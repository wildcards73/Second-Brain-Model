# Document Intelligence

Open **My Brain → Web, YouTube & Sources → Documents**. Choose one local PDF with selectable text, Word DOCX, or UTF-8 TXT file. Review and correct the text, then approve it to create a searchable Markdown note under Sources. Discarding a preview leaves the vault unchanged. Switching tabs discards unsaved edits. Preview approval expires after 15 minutes and is bound to the file, local session and vault. Separate imports can create separate notes.

Install dependencies once with npm install --include=dev. The pinned pdfjs-dist package provides local standard fonts and character maps for unpdf. After installation the extraction runs locally, including with LM Studio and Hermes stopped. No model or network service is required. The worker reads the PDF text layer with page markers, Word document body, or plain text. Check column order, unusual fonts, missing text, and Word formatting before saving. Legacy DOC, encrypted files, and Word headers and footers are excluded.

If the terminal reports a missing standardFontDataUrl, verify the pdfjs-dist installation and restart. A TrueType undefined function warning concerns font hints in the PDF. Check the affected page against the original for missing or misplaced characters. Repeated identical hint warnings from text extraction are grouped within one-minute windows.

Limits are 10 MiB per file, 200 PDF pages, 8 MB of decompressed Word body XML, 150,000 extracted characters and 30 seconds of extraction. Split larger files before importing. For PDFs without selectable text, open a page for visual analysis or add your own description.

The local-only checkbox is enabled by default and uses the existing vault tag policy. Unchecking it allows ordinary vault permissions. The unchanged original is stored unencrypted in Sources/Document Attachments with a SHA-256 filename. TXT copies end in .txt.bin to prevent indexing the unedited original as a separate note. Remove .bin on a copy outside the vault to open it. Editing the note does not redact the attachment. Filesystem access and backups can expose both. Identical originals reuse the same attachment. An attachment can remain if a note write fails.

Run `node --import tsx --test tests/documents.test.ts tests/image-analysis.test.ts` for the focused offline regression suite.

## Phase 2 — Visual review

Install dependencies once with npm install, including the native @napi-rs/canvas package for your OS. The Windows launcher checks for the package. After installation, rendering uses local files only. Start LM Studio with a loaded vision model for AI analysis. Ordinary text import still works without AI.

1. Select a PDF page or an embedded Word picture and choose **Open visual**. This prepares one image locally and checks local model availability. Inspect the preview before proceeding.
2. Use **Select region** for a particular chart or diagram. Choose the relevant preset and confirm a whole-image or region analysis. Only the selected visual or crop goes to the configured local vision endpoint. Verify that your runtime has no external forwarding.
3. Check labels, numbers and units against the original. Edit the result, then choose **Add reviewed findings to document**. This appends editable text to the draft. Back to document discards the current visual review. Repeat as needed.
4. Approve the document once to save a single searchable note and the original file. The draft includes the visual number, model, analysis time, preset and region. These are editable descriptions, not independently certified evidence. Keep within the original 15-minute preview window and 150,000 characters including additions.

PDF pages render as JPEG with the long side set to 1,800 pixels. Page rendering includes vector charts and scans, but fine print, unusual fonts and complex layers may lose detail. A vision model can misread labels. Word lists up to 200 unique body pictures (PNG, JPEG and WebP, up to 5 MiB each, subject to image validation). Original embedded pictures can include areas hidden by Word cropping. External images are skipped. For native Word charts, SmartArt or unsupported graphics, export a PDF locally and select the page. Document visual review does not make separate image notes.

## Phase 3A — Saved sources and citations

In Documents choose **Browse saved documents** and select a previously imported note. The viewer checks the indexed Markdown and the SHA-256 of the original attachment, then extracts the original locally. No AI provider is needed. Expand **Reviewed note and visual findings** to compare your edited version with the source. The original can include content removed from the reviewed note. Clipboard actions can expose that content to other applications.

Search uses literal, case-insensitive text and shows the first matching passage per PDF page or per Word/text document. Select a search result to navigate to its source. **Copy excerpt** includes a short surrounding passage, filename, PDF page where available and full SHA-256. **Copy citation** copies the reference alone. PDF page numbers count from 1 in file order and can differ from printed labels. Check the rendered page before quoting extracted text. Scanned pages without a text layer can be viewed but cannot be searched by this method. Word and TXT use document-level citations. Word displays the extracted body and individual supported pictures without reproducing the original layout.

Importing the same bytes again under another name triggers a warning if the expected attachment path already exists. Saving another note requires confirmation and the existing attachment is checked again before reuse. This does not detect similar content or stop a deliberate repeat import.

## Phase 3B — Ask This Document

Open a saved document and select **Ask This Document**. Start LM Studio's local server and load a GGUF or MLX language model. The panel reads the native model inventory, preferring the configured model if loaded or selecting the only available model. When multiple models are available you can choose one manually. **Refresh models** updates the list. No model downloads or global provider changes are made.

Enter a question, optionally restrict it to the current PDF page, and select **Ask locally**. Check the endpoint and model before confirming. This sends the question and up to eight original passages of 1,200 characters each to the local endpoint. The original can contain text removed from the reviewed note. No web search, Hermes tools, other notes, previous messages, or cloud fallback are used. Check that LM Studio itself is configured without forwarding. Answers are temporary and independent. Close the panel to clear them.

The app ranks overlapping passages by matching words. Partial coverage indicates that some passages in scope were omitted. Previously saved visual findings are excluded. Try keywords from the source or narrow to one page if the answer is incomplete. Source buttons highlight the original text for each cited passage. The app checks that cited IDs exist in the chosen passages. Always compare the answer with the highlighted material before relying on it. PDF page numbers follow file order.

## Phase 3B.1 — Visual questions

**Auto** suggests an image for visual questions such as “What comes first on the roadmap?” or when the selected scope has no text. It uses keywords and page text, so check the suggestion before sending. **Visual + Text** forces one PDF page or embedded Word picture. Choose a different image in the selector if needed. **Page only** restricts both text and image to that PDF page. **Text only** never sends images.

Image requests require a loaded local model reporting vision support. Confirmation names the image and endpoint. The full selected page or picture may include content omitted from your edited note. Select [V1] to inspect the original visual and [S1] or another text citation to highlight the passage. These references identify supplied sources and cannot guarantee interpretation accuracy.

## Phase 3C — Knowledge Chat

In **Ask & Chat**, select **Knowledge Chat** even if the main provider is Hermes. This workspace uses the local LM Studio inventory independently. New conversations start in temporary mode. Choose **Save chat** to keep one.

Enter a question and select **Review sources**. Automatic search ranks indexed Markdown using the local full-text index, including reviewed imports. Use **Attach sources** to restrict retrieval to one to three saved items, especially for scans or comparisons. Automatic discovery relies on indexed words and may miss text present only in an image. Hidden or unsearchable items are excluded.

Inspect the proposed excerpts and optional visual. Imported files use the original, which may include material removed from the saved note. Each request can include titles, up to eight excerpts and one PDF page or embedded Word picture. Select **Text only** to exclude images. **Confirm & ask locally** sends the displayed evidence and question to the listed local model. Verify that LM Studio forwarding is disabled. There is no Hermes or cloud fallback.

Expand a text reference to see the exact passage or select a visual reference to inspect the image. With no manual attachments, **Context → Auto** recognizes short follow-ups such as “What should I learn next?” and reuses the last question, answer and cited sources. For next-step questions, a cited visual takes precedence. Choose **Follow up** to continue explicitly or **New topic** for an independent question. Name the topic or attach a source if there is no prior context. The previous image is suggested again unless text-only mode or another page is selected. Review each request independently. A changed source requires a new preview. Citations establish which sources were supplied and still need human verification.

## Phase 3C.2 — Learning preferences

Use **Learning** in Knowledge Chat or Ask This Document. Both panels load the same default preference on this browser. Saved chats use their own preference. If browser storage is unavailable the selection is temporary.

- **Adaptive** starts with the immediate topic and distinguishes the next major milestone. It can offer a choice between prerequisites and continuing.
- **Guided Learning** emphasizes prerequisites, supporting material and a readiness check before moving on.
- **Main Path** emphasizes milestones while retaining intermediate steps, mandatory requirements and safety instructions.

The preference guides instructional answers for diagrams, manuals, training and similar material. A discussion does not record progress or establish mastery. Check the cited material to verify the model's interpretation, especially when connectors or headings are ambiguous.

After a cited learning answer in Knowledge Chat, **Review prerequisites** and **Continue along the main path** prepare editable follow-ups. Review the selected evidence before confirming. Changing the preference clears the current preview. Ask This Document still handles each question independently, so include the current topic when replying there.

## Phase 3D — Saved Knowledge Chat

In **Ask & Chat → Knowledge Chat**, start a new conversation and ask a question. Choose **Save chat**, check the title and privacy notice, then choose **Save locally**. Subsequent completed exchanges autosave to that chat. Choose **New chat** to return to temporary mode. Leave sensitive conversations temporary to avoid saving them in chat history.

**History** searches titles, questions and answers within the current vault. Select a result to resume. Open **Rename** to edit the title or save a copy. A changed learning preference is saved with the next response or through **Save changes**. Changes from another tab prevent a stale overwrite. Delete requires confirmation and removes the saved record without changing the original notes. Copies and backups are separate.

The local Second Brain server can display saved answers and cited text without LM Studio or internet access. A model is required for new answers. Cited text is a historical snapshot that can outlive a deleted or edited source. Visual citations reopen the original attachment after verification. A stale source may require starting a new topic and selecting current sources.

SQLite stores the title, questions, answers, cited text, source metadata, model and learning settings. Uncited passage bodies and image bytes are excluded. Chats are separate from searchable vault notes. A configured master password protects chat payloads using existing app encryption. Without one, payloads are plaintext. Enabling protection also migrates existing records. Vault identifiers, timestamps and revision counters remain available to the database. A chat can contain up to 100 exchanges and a 4 MiB stored payload. Save before leaving the workspace.

## Phase 3D.1 — Returning to a topic

In Knowledge Chat, **Context → Auto** treats short questions such as “Where do I begin?” as follow-ups when there are no manual attachments. To return to a different exchange, select its question in **Context** before reviewing sources. This works after reopening a saved chat. Review includes only that exchange as conversational context. The new answer is appended and earlier answers are preserved. Use **New topic** for a separate search.

For “top 3 items on the roadmap”, the default interpretation is the first three topics in path order. Ask explicitly for a priority ranking or related tracks if that is the intended meaning. Check the suggested page and change it when needed.

## Phase 3D.2 — Follow-up context in saved chats

For a general starting-point question, Auto follows saved reply links to the question that introduced the topic. In older chats it looks back through recognizable short follow-ups. Other short follow-ups prefer recent answers that still cite the topic's sources. Check the question number and source names before sending. **Follow up** uses the latest exchange, and the numbered entries let you select a different exchange. Manual attachments and **New topic** bypass automatic history selection. Only one exchange is included in a follow-up request. Existing answers remain in the conversation.

## Phase 3E — Local Learning Agent

Choose **Study this answer** under a cited Knowledge Chat response, review the prompts and prerequisite suggestions, and save to a new or existing goal. Open **Agent Library → Learning Agent** to resume. This built-in study tool uses simple rules on citation lines and bold terms. It makes no model calls and cannot verify that an answer is accurate. Check the cited evidence before studying. Edit vague questions or remove unsuitable cards before saving.

Each plan keeps a separate copy of the selected answers and text excerpts even if the chat is temporary or deleted. Visual references require matching originals. Plans live in the local database, scoped to the current vault, encrypted when master password protection is enabled. They are outside the backup export. Delete plans separately.

Recall responses are temporary. Choose Again to flag a gap for review in ten minutes, or Recalled for intervals of 1, 3, 9, 27, 81 and up to 90 days. Complete and Mastered stop automatic scheduling. Revisit any card manually to change its status. Due counts update on opening the plan list. There are no background reminders.

## Learning workspace

Under Knowledge → Learning, select a Standard Tutor lesson to answer its last question. Search earlier questions or choose Reply from here to branch. New lesson starts without earlier exchanges. Online Research Tutor runs are excluded. Each confirmed submission creates a Task Center record with a fresh Hermes session, the same registered profile and current inventory checks. Replies include the latest three exchanges at most (first 1,800 characters per learner message, last 4,200 per tutor response). History on screen can therefore be longer than the context provided. The active vault, profile and route are rechecked. Old Standard Tutor tasks predate vault markers and appear as earlier tasks. Check the content before continuing one. Remove dependent turns newest first in Task Center. Removing local history does not erase Hermes sessions.

In My courses, resume a saved plan from Knowledge Chat. Review progress, the most recent 50 self-ratings per card and source snapshots. Drafting a question copies the goal and prompt into a new lesson for review. It does not send anything until confirmed. Progress and course material are not sent automatically. Learning history follows existing local storage, password and backup limitations. No new MCP access is required.
