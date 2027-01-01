import type { LockfileAdapter, LockfileDependency } from "../types.js";

function unquote(raw: string): string {
  const trimmed = raw.trim();
  const m = /^(["'])(.*)\1$/.exec(trimmed);
  return m ? m[2]! : trimmed;
}

function stripComment(line: string): string {
  // A `#` starts a comment at the start of the line or after whitespace, and is not part of a quoted value.
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]!))) {
      return line.slice(0, i);
    }
  }
  return line;
}

// First concrete version of a pub constraint: `^1.2.0`, `>=0.18.0 <0.20.0`, `1.2.3`, `any` (skipped).
function cleanConstraintVersion(raw: string): string | null {
  const m = /\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.+-]+)?/.exec(unquote(raw));
  return m ? m[0] : null;
}

/**
 * Dependency adapter for Dart and Flutter (`pubspec.yaml` and `pubspec.lock`).
 * `sdk:`, `path:` and `git:` packages have no published version and are skipped.
 */
export class DartLockfileAdapter implements LockfileAdapter {
  readonly name = "dart";
  readonly filenames = ["pubspec.yaml", "pubspec.lock"] as const;

  parse(content: string, relativePath: string): LockfileDependency[] {
    if (!content.trim()) return [];
    const base = relativePath.split("/").pop()?.toLowerCase() ?? "";
    const lines = content.split(/\r?\n/).map(stripComment);
    if (base === "pubspec.lock") return this.parseLock(lines, relativePath);
    if (base === "pubspec.yaml") return this.parseManifest(lines, relativePath);
    return [];
  }

  private parseLock(lines: string[], sourceFile: string): LockfileDependency[] {
    const out: LockfileDependency[] = [];
    let inPackages = false;
    let current: { name: string; source?: string; version?: string } | null = null;

    const flush = (): void => {
      if (current && current.source === "hosted" && current.version) {
        out.push({ name: current.name, version: current.version, sourceFile, ecosystem: "other" });
      }
      current = null;
    };

    for (const line of lines) {
      if (!line.trim()) continue;
      if (!/^\s/.test(line)) {
        flush();
        inPackages = /^packages:\s*$/.test(line);
        continue;
      }
      if (!inPackages) continue;

      const pkg = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(line);
      if (pkg) {
        flush();
        current = { name: pkg[1]! };
        continue;
      }
      if (!current) continue;
      const source = /^ {4}source:\s*(\S+)\s*$/.exec(line);
      if (source) current.source = unquote(source[1]!);
      const version = /^ {4}version:\s*(.+?)\s*$/.exec(line);
      if (version) current.version = unquote(version[1]!);
    }
    flush();
    return out;
  }

  private parseManifest(lines: string[], sourceFile: string): LockfileDependency[] {
    const out: LockfileDependency[] = [];
    let section: string | null = null;
    let current: { name: string; skip: boolean; version?: string } | null = null;

    const flush = (): void => {
      if (current && !current.skip && current.version) {
        out.push({ name: current.name, version: current.version, sourceFile, ecosystem: "other" });
      }
      current = null;
    };

    for (const line of lines) {
      if (!line.trim()) continue;
      if (!/^\s/.test(line)) {
        flush();
        const header = /^([A-Za-z_]+):\s*$/.exec(line);
        section = header && (header[1] === "dependencies" || header[1] === "dev_dependencies") ? header[1]! : null;
        continue;
      }
      if (!section) continue;

      const entry = /^ {2}([A-Za-z0-9_.-]+):\s*(.*?)\s*$/.exec(line);
      if (entry) {
        flush();
        const name = entry[1]!;
        const value = entry[2]!;
        if (value) {
          const version = cleanConstraintVersion(value);
          if (version) out.push({ name, version, sourceFile, ecosystem: "other" });
        } else {
          current = { name, skip: false };
        }
        continue;
      }

      // Lines of a nested entry such as `hosted:` / `version:` / `sdk:` / `path:` / `git:`
      if (!current) continue;
      const key = /^ {4}([A-Za-z_]+):\s*(.*?)\s*$/.exec(line);
      if (!key) continue;
      if (key[1] === "sdk" || key[1] === "path" || key[1] === "git") current.skip = true;
      if (key[1] === "version") current.version = cleanConstraintVersion(key[2]!) ?? undefined;
    }
    flush();
    return out;
  }
}
