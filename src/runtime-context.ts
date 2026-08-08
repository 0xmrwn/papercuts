import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
  readdirSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

export type RuntimeContext = {
  harness: string | null;
  model: string | null;
  sessionId: string | null;
};

export type RuntimeContextOptions = {
  env?: Record<string, string | undefined>;
  homeDirectory?: string;
};

const emptyRuntimeContext: RuntimeContext = {
  harness: null,
  model: null,
  sessionId: null,
};

const maximumTranscriptBytes = 16 * 1024 * 1024;
const maximumMetadataBytes = 128 * 1024;
const maximumMetadataTotalBytes = 8 * 1024 * 1024;
const maximumDirectoryEntries = 10_000;
const maximumCandidateFiles = 2_000;

function compactValue(value: string | undefined, maximumLength: number): string | null {
  const normalized = value?.trim();
  if (!normalized || normalized.length > maximumLength) return null;
  if (/[\u0000-\u001f\u007f]/u.test(normalized)) return null;
  return normalized;
}

function harnessValue(value: string | undefined): string | null {
  const normalized = compactValue(value, 64);
  return normalized && /^[a-z0-9][a-z0-9._-]*$/iu.test(normalized) ? normalized : null;
}

function sessionValue(value: string | undefined): string | null {
  const normalized = compactValue(value, 160);
  return normalized && /^[a-z0-9][a-z0-9._:-]*$/iu.test(normalized) ? normalized : null;
}

function modelValue(value: unknown): string | null {
  return typeof value === "string" ? compactValue(value, 160) : null;
}

function safelyClose(file: number | undefined): void {
  if (file === undefined) return;
  try {
    closeSync(file);
  } catch {
    // Cleanup failures must not turn supplementary attribution into a report failure.
  }
}

function readRecentJsonLines<T>(
  path: string,
  select: (record: Record<string, unknown>) => T | null,
): T | null {
  let file: number | undefined;
  try {
    file = openSync(path, "r");
    const size = fstatSync(file).size;
    const length = Math.min(size, maximumTranscriptBytes);
    const start = size - length;
    const buffer = Buffer.alloc(length);
    let bytesRead = 0;
    while (bytesRead < length) {
      const read = readSync(file, buffer, bytesRead, length - bytesRead, start + bytesRead);
      if (read === 0) break;
      bytesRead += read;
    }
    let text = buffer.subarray(0, bytesRead).toString("utf8");
    if (start > 0) {
      const firstNewline = text.indexOf("\n");
      if (firstNewline === -1) return null;
      text = text.slice(firstNewline + 1);
    }

    const lines = text.split("\n");
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index]?.trim();
      if (!line) continue;
      try {
        const record = JSON.parse(line);
        if (!record || typeof record !== "object" || Array.isArray(record)) continue;
        const selected = select(record as Record<string, unknown>);
        if (selected !== null) return selected;
      } catch {
        // A partial or malformed transcript record must not block reporting.
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    safelyClose(file);
  }
}

function findFiles(
  roots: string[],
  matches: (name: string) => boolean,
  maximumDepth: number,
  maximumFiles = maximumCandidateFiles,
): string[] {
  const files: string[] = [];
  let entriesVisited = 0;

  const visit = (directory: string, depth: number): void => {
    if (
      depth > maximumDepth ||
      entriesVisited >= maximumDirectoryEntries ||
      files.length >= maximumFiles
    ) {
      return;
    }

    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
      entries.sort((left, right) => right.name.localeCompare(left.name));
    } catch {
      return;
    }

    for (const entry of entries) {
      entriesVisited += 1;
      if (entriesVisited > maximumDirectoryEntries) return;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(path, depth + 1);
      } else if (entry.isFile() && matches(entry.name)) {
        files.push(path);
        if (files.length >= maximumFiles) return;
      }
    }
  };

  for (const root of roots) visit(root, 0);
  return files;
}

function latestCodexModel(path: string): string | null {
  return readRecentJsonLines(path, (record) => {
    if (record.type !== "turn_context") return null;
    const payload = record.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    return modelValue((payload as Record<string, unknown>).model);
  });
}

function resolveCodex(
  env: Record<string, string | undefined>,
  homeDirectory: string,
): RuntimeContext | null {
  if (!env.CODEX_THREAD_ID) return null;
  const sessionId = sessionValue(env.CODEX_THREAD_ID);
  let model: string | null = null;

  if (sessionId) {
    const codexHome = env.CODEX_HOME?.trim() || join(homeDirectory, ".codex");
    const transcript = findFiles(
      [join(codexHome, "sessions"), join(codexHome, "archived_sessions")],
      (name) => name.endsWith(`-${sessionId}.jsonl`),
      4,
      1,
    )[0];
    if (transcript) model = latestCodexModel(transcript);
  }

  return { harness: "codex", model, sessionId };
}

function latestClaudeModel(path: string, sessionId: string): string | null {
  return readRecentJsonLines(path, (record) => {
    if (record.type !== "assistant") return null;
    const recordSession = sessionValue(
      typeof record.sessionId === "string"
        ? record.sessionId
        : typeof record.session_id === "string"
          ? record.session_id
          : undefined,
    );
    if (recordSession && recordSession !== sessionId) return null;
    const message = record.message;
    if (!message || typeof message !== "object" || Array.isArray(message)) return null;
    return modelValue((message as Record<string, unknown>).model);
  });
}

function claudeTranscriptRoots(
  env: Record<string, string | undefined>,
  homeDirectory: string,
): string[] {
  const configured = env.CLAUDE_CONFIG_DIR?.trim();
  const roots = configured ? [configured] : [];
  const defaultRoot = join(homeDirectory, ".claude");
  if (!roots.includes(defaultRoot)) roots.push(defaultRoot);
  return roots.map((root) => join(root, "projects"));
}

function findClaudeTranscript(
  env: Record<string, string | undefined>,
  homeDirectory: string,
  sessionId: string,
): string | null {
  return (
    findFiles(
      claudeTranscriptRoots(env, homeDirectory),
      (name) => name === `${sessionId}.jsonl`,
      2,
      1,
    )[0] ?? null
  );
}

function coworkMetadataModel(homeDirectory: string, sessionId: string): string | null {
  const root = join(
    homeDirectory,
    "Library",
    "Application Support",
    "Claude",
    "local-agent-mode-sessions",
  );
  const candidates = findFiles([root], (name) => /^local_.+\.json$/u.test(name), 4);
  let bytesRead = 0;

  for (const path of candidates) {
    try {
      const remainingBytes = maximumMetadataTotalBytes - bytesRead;
      if (remainingBytes <= 0) return null;
      const metadataFile = readBoundedFile(
        path,
        Math.min(maximumMetadataBytes, remainingBytes),
      );
      if (!metadataFile) continue;
      bytesRead += metadataFile.bytes;
      const metadata = JSON.parse(metadataFile.text);
      if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) continue;
      const values = metadata as Record<string, unknown>;
      if (values.cliSessionId !== sessionId) continue;

      const auditPath = join(dirname(path), basename(path, ".json"), "audit.jsonl");
      return latestClaudeModel(auditPath, sessionId) ?? modelValue(values.model);
    } catch {
      // Stale or partially written Claude Desktop state is expected and ignored.
    }
  }
  return null;
}

function readBoundedFile(path: string, maximumBytes: number): { text: string; bytes: number } | null {
  let file: number | undefined;
  try {
    file = openSync(path, "r");
    const size = fstatSync(file).size;
    if (size > maximumBytes) return null;
    const buffer = Buffer.alloc(size);
    let bytesRead = 0;
    while (bytesRead < size) {
      const read = readSync(file, buffer, bytesRead, size - bytesRead, bytesRead);
      if (read === 0) break;
      bytesRead += read;
    }
    return { text: buffer.subarray(0, bytesRead).toString("utf8"), bytes: bytesRead };
  } catch {
    return null;
  } finally {
    safelyClose(file);
  }
}

function isEnabled(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

function resolveClaude(
  env: Record<string, string | undefined>,
  homeDirectory: string,
): RuntimeContext | null {
  const entrypoint = env.CLAUDE_CODE_ENTRYPOINT?.trim();
  const hasClaudeMarker =
    isEnabled(env.CLAUDECODE) ||
    Boolean(env.CLAUDE_CODE_SESSION_ID) ||
    Boolean(entrypoint) ||
    env.AI_AGENT?.startsWith("claude-code") === true;
  if (!hasClaudeMarker) return null;

  const cowork = isEnabled(env.CLAUDE_CODE_IS_COWORK) || entrypoint === "local-agent";
  const desktopCode = entrypoint === "claude-desktop" || entrypoint === "claude-desktop-3p";
  const harness = cowork
    ? "claude-cowork"
    : desktopCode
      ? "claude-code-desktop"
      : "claude-code";
  const sessionId = sessionValue(env.CLAUDE_CODE_SESSION_ID);
  if (!sessionId || isEnabled(env.CLAUDE_CODE_CHILD_SESSION)) {
    return { harness, model: null, sessionId };
  }

  const transcript = findClaudeTranscript(env, homeDirectory, sessionId);
  const model = cowork
    ? coworkMetadataModel(homeDirectory, sessionId) ??
      (transcript ? latestClaudeModel(transcript, sessionId) : null)
    : transcript
      ? latestClaudeModel(transcript, sessionId)
      : null;
  return { harness, model, sessionId };
}

export function resolveRuntimeContext(options: RuntimeContextOptions = {}): RuntimeContext {
  const env = options.env ?? process.env;
  const homeDirectory = options.homeDirectory ?? homedir();
  let detected = emptyRuntimeContext;
  try {
    detected = resolveClaude(env, homeDirectory) ?? resolveCodex(env, homeDirectory) ?? detected;
  } catch {
    // Runtime attribution is supplementary; reporting must remain available.
  }

  return {
    harness: harnessValue(env.PAPERCUTS_HARNESS) ?? detected.harness,
    model: modelValue(env.PAPERCUTS_MODEL) ?? detected.model,
    sessionId: sessionValue(env.PAPERCUTS_SESSION_ID) ?? detected.sessionId,
  };
}
