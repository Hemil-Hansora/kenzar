const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:[ \t].*)?$/;
const noNewline = "\\ No newline at end of file";

type DiffHunk = {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  patch: string;
  rightLines: ReadonlySet<number>;
  changedLines: ReadonlySet<number>;
};

type ParsedPatch = {
  status: "parsed";
  hunks: readonly DiffHunk[];
  patch: string;
  rightLines: ReadonlySet<number>;
  changedLines: ReadonlySet<number>;
};

export type FilePatch = ParsedPatch | { status: "missing" | "invalid" };

function validRange(start: number, count: number) {
  return Number.isSafeInteger(start + Math.max(count, 1)) && (count === 0 || start > 0);
}

export function parseFilePatch(file: {
  patch?: string | undefined;
  additions: number;
  deletions: number;
}): FilePatch {
  if (!file.patch?.trim()) return { status: "missing" };

  const lines = file.patch.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();

  const hunks: DiffHunk[] = [];
  const rightLines = new Set<number>();
  const changedLines = new Set<number>();
  let deletions = 0;
  let offset = 0;

  while (offset < lines.length) {
    const headerOffset = offset;
    const header = lines[offset++]?.match(hunkHeader);
    if (!header) return { status: "invalid" };
    const oldStart = Number(header[1]);
    const oldCount = Number(header[2] ?? 1);
    const newStart = Number(header[3]);
    const newCount = Number(header[4] ?? 1);
    if (!validRange(oldStart, oldCount) || !validRange(newStart, newCount)) {
      return { status: "invalid" };
    }

    const previous = hunks.at(-1);
    if (
      previous &&
      (oldStart + Number(oldCount === 0) < previous.oldStart + Math.max(previous.oldCount, 1) ||
        newStart + Number(newCount === 0) < previous.newStart + Math.max(previous.newCount, 1))
    ) {
      return { status: "invalid" };
    }

    const hunkRight = new Set<number>();
    const hunkChanged = new Set<number>();
    let oldLine = oldStart;
    let newLine = newStart;
    let markerAllowed = false;
    while (offset < lines.length) {
      const line = lines[offset]!;
      if (line.startsWith("@@")) break;
      offset++;
      if (line === noNewline && markerAllowed) {
        markerAllowed = false;
        continue;
      }
      const prefix = line[0];
      if (prefix !== " " && prefix !== "+" && prefix !== "-") return { status: "invalid" };

      if (prefix !== "+") oldLine++;
      if (prefix !== "-") {
        hunkRight.add(newLine);
        if (prefix === "+") hunkChanged.add(newLine);
        newLine++;
      } else {
        deletions++;
      }
      if (oldLine > oldStart + oldCount || newLine > newStart + newCount) {
        return { status: "invalid" };
      }
      markerAllowed = true;
    }

    if (oldLine !== oldStart + oldCount || newLine !== newStart + newCount) {
      return { status: "invalid" };
    }
    for (const line of hunkRight) rightLines.add(line);
    for (const line of hunkChanged) changedLines.add(line);
    hunks.push({
      oldStart,
      oldCount,
      newStart,
      newCount,
      patch: lines.slice(headerOffset, offset).join("\n"),
      rightLines: hunkRight,
      changedLines: hunkChanged,
    });
  }

  // GitHub may omit part of a patch even when the visible hunks are complete.
  if (changedLines.size !== file.additions || deletions !== file.deletions) {
    return { status: "invalid" };
  }
  return { status: "parsed", hunks, rightLines, changedLines, patch: file.patch };
}

export function isChangedRightRange(patch: FilePatch, start: number, end = start): boolean {
  if (
    patch.status !== "parsed" ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 1 ||
    end < start
  ) {
    return false;
  }

  const hunk = patch.hunks.find((candidate) => candidate.changedLines.has(start));
  if (!hunk || end - start + 1 > hunk.changedLines.size) return false;
  for (let line = start; line <= end; line++) {
    if (!hunk.changedLines.has(line)) return false;
  }
  return true;
}
