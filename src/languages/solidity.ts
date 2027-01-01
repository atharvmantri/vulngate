import type { LanguageAdapter, SymbolInfo } from "../types.js";

const IDENT = "[A-Za-z_$][A-Za-z0-9_$]*";
const CONTRACT_RE = new RegExp(`^\\s*(?:abstract\\s+)?(contract|interface|library)\\s+(${IDENT})`);
const TYPE_RE = new RegExp(`^\\s*(struct|enum)\\s+(${IDENT})`);
const FUNCTION_RE = new RegExp(`^\\s*function\\s+(${IDENT})\\s*\\(`);
const MODIFIER_RE = new RegExp(`^\\s*modifier\\s+(${IDENT})`);
const EVENT_RE = new RegExp(`^\\s*event\\s+(${IDENT})\\s*\\(`);

// Blank out `//` and block comments, and the contents of string literals (including their braces), while
// keeping every line in place so line numbers stay correct.
function cleanSolidity(content: string): string[] {
  const out: string[] = [];
  let inBlockComment = false;
  for (const line of content.split(/\r?\n/)) {
    let cleaned = "";
    let quote: string | null = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      const next = line[i + 1];
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) {
          quote = null;
          cleaned += ch;
        }
        continue;
      }
      if (ch === "/" && next === "/") break;
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      cleaned += ch;
    }
    out.push(cleaned);
  }
  return out;
}

function countParams(text: string): number {
  const open = text.indexOf("(");
  if (open === -1) return 0;
  let depth = 0;
  let count = 0;
  let sawToken = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") {
      depth--;
      if (depth === 0) return sawToken ? count + 1 : 0;
    } else if (ch === "," && depth === 1) count++;
    else if (depth >= 1 && !/\s/.test(ch)) sawToken = true;
  }
  return 0;
}

/**
 * Symbol adapter for Solidity (`.sol`): contracts, interfaces, libraries, structs, enums, functions, modifiers and
 * events, qualified by the enclosing declarations (`Vault.withdraw`, `Vault.Position`).
 */
export class SolidityAdapter implements LanguageAdapter {
  readonly name = "solidity";
  readonly extensions = [".sol"] as const;

  extractSymbols(content: string, relativePath: string): SymbolInfo[] {
    const lines = cleanSolidity(content);
    const symbols: SymbolInfo[] = [];
    // One entry per open brace; `symbol` is set when the brace opens a declaration's body
    const stack: { symbol: SymbolInfo | null; scope: string | null }[] = [];
    let pending: SymbolInfo | null = null;
    let pendingScope: string | null = null;

    const scopePrefix = (): string => {
      const names = stack.map((e) => e.scope).filter((s): s is string => s !== null);
      return names.length ? `${names.join(".")}.` : "";
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const lineNo = i + 1;

      if (!pending) {
        const prefix = scopePrefix();
        const inContract = prefix !== "";
        const declare = (
          name: string,
          kind: SymbolInfo["kind"],
          scope: string | null,
          extra: Partial<SymbolInfo> = {},
        ): void => {
          const symbol: SymbolInfo = {
            name,
            qualifiedName: `${prefix}${name}`,
            kind,
            filePath: relativePath,
            startLine: lineNo,
            endLine: lineNo,
            ...extra,
          };
          symbols.push(symbol);
          pending = symbol;
          pendingScope = scope;
        };

        let m: RegExpExecArray | null;
        if ((m = CONTRACT_RE.exec(line))) {
          declare(m[2]!, m[1] === "interface" ? "interface" : "class", m[2]!);
        } else if ((m = TYPE_RE.exec(line))) {
          declare(m[2]!, "type", m[2]!);
        } else if ((m = FUNCTION_RE.exec(line))) {
          declare(m[1]!, inContract ? "method" : "function", null, {
            paramCount: countParams(lines.slice(i, i + 20).join(" ").slice(line.indexOf("function"))),
          });
        } else if ((m = MODIFIER_RE.exec(line))) {
          declare(m[1]!, "method", null);
        } else if ((m = EVENT_RE.exec(line))) {
          declare(m[1]!, "method", null, { paramCount: countParams(line.slice(line.indexOf("event"))) });
        }
      }

      for (const ch of line) {
        if (ch === "{") {
          stack.push({ symbol: pending, scope: pending ? pendingScope : null });
          pending = null;
          pendingScope = null;
        } else if (ch === "}") {
          const entry = stack.pop();
          if (entry?.symbol) entry.symbol.endLine = lineNo;
        } else if (ch === ";" && pending) {
          // A declaration without a body (interface function, event, abstract function)
          (pending as SymbolInfo).endLine = lineNo;
          pending = null;
          pendingScope = null;
        }
      }
    }

    // Declarations that never close (truncated file) end on the last line
    for (const entry of stack) if (entry.symbol) entry.symbol.endLine = lines.length;
    if (pending) (pending as SymbolInfo).endLine = lines.length;
    return symbols;
  }
}
