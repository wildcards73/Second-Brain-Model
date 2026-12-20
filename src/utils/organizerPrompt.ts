// Shared by the visible task template and the server-side Hermes instructions.
export const ORGANIZER_PROPOSAL_FORMAT = [
  'REQUIRED APPROVAL OUTPUT: End your response with exactly one fenced code block labeled organizer-changes (not json). The first and last backticks must each be on their own line. Use a JSON object with a changes array, not a bare array. Every actionable recommendation must appear in this block; prose alone cannot be approved.',
  'Allowed change objects: type="tag" with noteId, tag, reason; type="move" with noteId, folder, reason; type="domain" with noteId, domainId, reason; type="link" with noteId, targetNoteId, reason. Use only actual fully read note IDs. Suggest one concrete vault-relative destination for a move; a missing folder can be created by Second Brain after approval. Use only known existing domain IDs. One link adds BOTH directions, so propose each pair only once.',
  'Each change may optionally include numeric priority (integer 1–20, 1 is highest). Priority is advisory only. Do not include any other fields.',
  'Example format (replace the example ID, tag and reason with real findings; never copy placeholders into the final proposal):',
  '```organizer-changes',
  '{"changes":[{"type":"tag","noteId":"ACTUAL_READ_NOTE_ID","tag":"technical-reference","reason":"Why this tag helps"}]}',
  '```',
  'List at most 20 useful distinct changes, in priority order. Do not invent changes, repeat existing tags or links, or propose deletions, merges, body edits, or new domains. Duplicates are advisory only. If no change is justified, still output the required block with {"changes":[]}. Recommendations only; do not apply anything.',
].join('\n');

export const ORGANIZER_REVIEW_TEMPLATE = [
  'Conduct a read-only organization review of my accessible Second Brain notes.',
  'Verify MCP connectivity and bind the supplied organizerTaskId. Inventory the vault and fully read the notes within the available budget.',
  'Recommend concrete folder moves, useful additive tags, appropriate existing domains and meaningful bidirectional links. Identify potential duplicates and coverage limitations with actual note IDs and evidence. Distinguish observations from proposed changes, and prioritize recommendations for my approval.',
  ORGANIZER_PROPOSAL_FORMAT,
].join('\n\n');
