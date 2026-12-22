# Document Intelligence

Open **My Brain → Web, YouTube & Sources → Documents**. Choose one local PDF with selectable text, Word DOCX, or UTF-8 TXT file. Review and correct the text, then approve it to create a searchable Markdown note under Sources. Discarding a preview leaves the vault unchanged. Switching tabs discards unsaved edits. Preview approval expires after 15 minutes and is bound to the file, local session and vault. Separate imports can create separate notes.

The first installation needs the pinned unpdf package through npm. After installation the extraction runs locally, including with LM Studio and Hermes stopped. No model or network service is required. The worker reads the PDF text layer with page markers, Word document body, or plain text. Check column order, unusual fonts, missing text, and Word formatting before saving. Legacy DOC, encrypted files, and Word headers and footers are excluded.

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
