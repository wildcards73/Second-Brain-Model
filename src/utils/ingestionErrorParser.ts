export interface ParsedIngestionError {
  title: string;
  message: string;
  errorCode?: string;
  details?: string;
  troubleshootingSteps?: string[];
  status?: number;
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyTitleAndSteps(
  rawMessage: string,
  status?: number,
  errorCode?: string
): { title: string; defaultSteps: string[] } {
  const code = (errorCode || '').toUpperCase();
  const lower = rawMessage.toLowerCase();

  if (code === 'LOCAL_ONLY_PRIVACY_LOCK') {
    return {
      title: 'Local-Only AI Privacy Lock',
      defaultSteps: [
        'Switch your active AI model in the top bar to Local AI (Ollama) or a detected local runtime.',
        'Or update domain/node/tag Local-Only privacy locks inside Security & Privacy settings.',
      ],
    };
  }

  if (code === 'AUTH_LOCKED') {
    return {
      title: 'Workspace Locked',
      defaultSteps: [
        'Enter your Master Password on the unlock screen to resume access.',
      ],
    };
  }

  if (
    code === 'PERMISSION_DENIED' ||
    status === 401 ||
    status === 403 ||
    /permission denied|notallowederror|eacces|eperm|unauthorized|forbidden/i.test(lower)
  ) {
    return {
      title: 'Permission Denied',
      defaultSteps: [
        'Grant folder or file read permissions when prompted by your browser or OS.',
        'If using a protected AI endpoint, verify your credentials in Settings > AI Providers or .env.',
      ],
    };
  }

  if (
    code === 'LLM_MODEL_NOT_FOUND' ||
    /model not found|no such model|pull.*model|does not exist/i.test(lower)
  ) {
    return {
      title: 'Model Not Found',
      defaultSteps: [
        'Pull or load the selected model in your local AI runtime (e.g., `ollama pull <model>`), or choose a detected active model in Settings > AI Providers.',
      ],
    };
  }

  if (
    code === 'PATH_NOT_FOUND' ||
    status === 404 ||
    /path not found|enoent|notfounderror|no such file|directory not found/i.test(lower)
  ) {
    return {
      title: 'Path Not Found',
      defaultSteps: [
        'Confirm the selected folder, file, or local AI endpoint URL still exists and is spelled accurately.',
        'Re-select the folder if it was moved or renamed on disk.',
      ],
    };
  }

  if (
    code === 'LLM_TIMEOUT' ||
    status === 408 ||
    status === 504 ||
    /llm connection timeout|timed out|timeout|aborterror/i.test(lower)
  ) {
    return {
      title: 'LLM Connection Timeout',
      defaultSteps: [
        'Select fewer files at once so the prompt runs faster on your local hardware.',
        'Check that your local model fits in GPU VRAM or switch to a smaller/faster model tag.',
      ],
    };
  }

  if (
    code === 'LLM_CONNECTION_REFUSED' ||
    status === 503 ||
    /llm connection refused|econnrefused|not reachable|connection refused/i.test(lower)
  ) {
    return {
      title: 'LLM Connection Refused',
      defaultSteps: [
        'Start your local AI service (Ollama `ollama serve`, LM Studio, Jan, or llama-server).',
        'Verify the endpoint port in Settings > AI Providers and click Rescan Local Models.',
      ],
    };
  }

  if (
    code === 'LLM_CONNECTION_RESET' ||
    /llm connection reset|econnreset|socket hang up|other side closed/i.test(lower)
  ) {
    return {
      title: 'LLM Connection Reset',
      defaultSteps: [
        'Your local AI runtime closed the socket mid-request (often due to VRAM/RAM limits or large image attachments).',
        'Try fewer files per batch or switch to a smaller model.',
      ],
    };
  }

  if (
    code === 'PAYLOAD_TOO_LARGE' ||
    status === 413 ||
    /payload too large|entity\.too\.large|request entity too large|context length/i.test(lower)
  ) {
    return {
      title: 'Payload Too Large',
      defaultSteps: [
        'Select fewer or smaller files per batch so the request fits under the 25 MB / context limit.',
      ],
    };
  }

  if (
    code === 'LLM_INVALID_OUTPUT' ||
    /invalid model response|non-json output/i.test(lower)
  ) {
    return {
      title: 'Invalid Model Response',
      defaultSteps: [
        'Ensure the chosen model supports chat/JSON formatting (not an embedding-only model).',
        'Try analyzing a smaller batch or switching to another model in Settings > AI Providers.',
      ],
    };
  }

  if (
    code === 'LLM_FETCH_FAILED' ||
    status === 502 ||
    /fetch failed|network request failed|unable to establish connection/i.test(lower)
  ) {
    return {
      title: 'Local LLM Unavailable',
      defaultSteps: [
        'Check that your selected local AI server is running and reachable from this machine.',
        'Click Rescan Local Models in Settings > AI Providers to verify active runtimes.',
      ],
    };
  }

  return {
    title: 'Folder Analysis Error',
    defaultSteps: [],
  };
}

export function parseBackendErrorPayload(
  payload: {
    error?: unknown;
    errorCode?: unknown;
    details?: unknown;
    troubleshootingSteps?: unknown;
  },
  status: number,
  fallbackLabel = 'Folder analysis failed'
): ParsedIngestionError {
  const rawMessage =
    typeof payload.error === 'string' && payload.error.trim()
      ? payload.error.trim()
      : `${fallbackLabel} (HTTP ${status}).`;
  const errorCode =
    typeof payload.errorCode === 'string' && payload.errorCode.trim()
      ? payload.errorCode.trim()
      : undefined;
  const details =
    typeof payload.details === 'string' && payload.details.trim()
      ? payload.details.trim()
      : undefined;
  const serverSteps = Array.isArray(payload.troubleshootingSteps)
    ? payload.troubleshootingSteps
        .map((s) => String(s ?? '').trim())
        .filter(Boolean)
    : [];

  const classified = classifyTitleAndSteps(rawMessage, status, errorCode);

  return {
    title: classified.title,
    message: rawMessage,
    errorCode,
    details,
    troubleshootingSteps: serverSteps.length > 0 ? serverSteps : classified.defaultSteps,
    status,
  };
}

export async function parseBackendErrorResponse(
  response: Pick<Response, 'status' | 'statusText' | 'text'>,
  fallbackLabel = 'Folder analysis failed'
): Promise<ParsedIngestionError> {
  const status = response.status || 500;
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    return parseBackendErrorPayload({}, status, fallbackLabel);
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return parseBackendErrorPayload(
      { error: `${fallbackLabel} (${status}${response.statusText ? ` ${response.statusText}` : ''}).` },
      status,
      fallbackLabel
    );
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      error?: unknown;
      errorCode?: unknown;
      details?: unknown;
      troubleshootingSteps?: unknown;
    };
    return parseBackendErrorPayload(parsed, status, fallbackLabel);
  } catch {
    const cleanText = stripHtmlTags(trimmed).slice(0, 260);
    return parseBackendErrorPayload(
      { error: cleanText || `${fallbackLabel} (HTTP ${status}).` },
      status,
      fallbackLabel
    );
  }
}

export function parseClientIngestionError(
  err: unknown,
  fallbackTitle = 'Folder Ingestion Error'
): ParsedIngestionError {
  if (
    err &&
    typeof err === 'object' &&
    'title' in err &&
    'message' in err &&
    typeof (err as ParsedIngestionError).title === 'string' &&
    typeof (err as ParsedIngestionError).message === 'string'
  ) {
    return err as ParsedIngestionError;
  }

  const errObj = err as { name?: string; message?: string; code?: string };
  const errName = typeof errObj?.name === 'string' ? errObj.name : '';
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof errObj?.message === 'string'
        ? errObj.message
        : String(err ?? 'Unexpected error occurred.');

  if (errName === 'NotAllowedError' || errName === 'SecurityError') {
    return {
      title: 'Permission Denied',
      message:
        rawMessage ||
        'Permission Denied: Browser blocked folder read access. Re-select the folder and click Allow.',
      errorCode: 'PERMISSION_DENIED',
      troubleshootingSteps: [
        'Click Connect Folder or Re-scan and grant read access when prompted by your browser.',
      ],
    };
  }

  if (errName === 'NotFoundError') {
    return {
      title: 'Path Not Found',
      message:
        rawMessage ||
        'Path Not Found: The selected folder or file no longer exists on disk.',
      errorCode: 'PATH_NOT_FOUND',
      troubleshootingSteps: [
        'Verify the folder was not moved, renamed, or disconnected, then select it again.',
      ],
    };
  }

  if (errName === 'AbortError' || errName === 'TimeoutError') {
    return {
      title: 'LLM Connection Timeout',
      message:
        'LLM Connection Timeout: The folder analysis request exceeded the wait limit before the AI responded.',
      errorCode: 'LLM_TIMEOUT',
      troubleshootingSteps: [
        'Select fewer files per run or switch to a smaller/faster local model.',
      ],
    };
  }

  if (errName === 'QuotaExceededError') {
    return {
      title: 'Storage Quota Exceeded',
      message: rawMessage || 'Browser local storage is full for storing additional file copies.',
      errorCode: 'QUOTA_EXCEEDED',
      troubleshootingSteps: [
        'Use Connect Folder (lightweight references) instead of full file copies, or remove older stored copies.',
      ],
    };
  }

  if (
    err instanceof TypeError &&
    /failed to fetch|networkerror|load failed|fetch/i.test(rawMessage)
  ) {
    return {
      title: 'Backend Connection Failed',
      message:
        'Could not reach the Second Brain local backend server (/api/brain/analyze-folder).',
      errorCode: 'BACKEND_UNREACHABLE',
      details: rawMessage,
      troubleshootingSteps: [
        'Confirm the Second Brain server is still running (npm run dev / start-windows.bat) on port 3000.',
        'If using large binary files, try selecting fewer files per batch.',
      ],
    };
  }

  const classified = classifyTitleAndSteps(rawMessage);
  return {
    title: classified.title === 'Folder Analysis Error' ? fallbackTitle : classified.title,
    message: rawMessage,
    troubleshootingSteps: classified.defaultSteps,
  };
}

export function formatToastSummary(parsed: ParsedIngestionError): string {
  return parsed.message.toLowerCase().startsWith(parsed.title.toLowerCase())
    ? parsed.message
    : `${parsed.title}: ${parsed.message}`;
}
