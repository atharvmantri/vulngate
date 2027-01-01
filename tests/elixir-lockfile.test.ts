import { describe, expect, it } from "vitest";
import { ElixirLockfileAdapter } from "../src/lockfiles/elixir.js";

describe("ElixirLockfileAdapter", () => {
  const adapter = new ElixirLockfileAdapter();

  it("reads hex entries from mix.lock and skips git entries", () => {
    const lock = [
      "%{",
      '  "castore": {:hex, :castore, "1.0.9", "5cc77474afadf02c7c017823f460a17daa7908e991b0cc917428f5be42f93a25", [:mix], [], "hexpm", "5ea956504f1ba6f2b4eb707061d8e17870de2bee95fb59d512872c2ef06925e7"},',
      '  "jason": {:hex, :jason, "1.4.4", "b9226785a9aa77b6857ca22832cffa5d5011a667207eb2a0ad56adb5db443b8a", [:mix], [{:decimal, "~> 1.0 or ~> 2.0", [hex: :decimal, repo: "hexpm", optional: true]}], "hexpm", "c5eb0cab91f094599f94d55bc63409236a8ec69a21a67814529e8d5f6cc90b3b"},',
      '  "phoenix": {:hex, :phoenix, "1.7.14", "a7ce2d7a0ee2bc4d2cd8dd7b98b4b0f5f5b8f3b1ff2f9bb74e4d4c1b1f3f5f3a", [:mix], [], "hexpm", "abc"},',
      '  "my_git": {:git, "https://github.com/example/my_git.git", "0123abc", []},',
      "}",
    ].join("\n");
    expect(adapter.parse(lock, "mix.lock")).toEqual([
      { name: "castore", version: "1.0.9", sourceFile: "mix.lock", ecosystem: "other" },
      { name: "jason", version: "1.4.4", sourceFile: "mix.lock", ecosystem: "other" },
      { name: "phoenix", version: "1.7.14", sourceFile: "mix.lock", ecosystem: "other" },
    ]);
  });

  it("uses the package atom when the lock key differs from the hex name", () => {
    const lock = '%{\n  "ex_doc_alias": {:hex, :ex_doc, "0.34.2", "hash", [:mix], [], "hexpm", "hash2"},\n}\n';
    expect(adapter.parse(lock, "mix.lock")).toEqual([
      { name: "ex_doc", version: "0.34.2", sourceFile: "mix.lock", ecosystem: "other" },
    ]);
  });

  it("reads version requirements from mix.exs and skips path, git and github dependencies", () => {
    const mix = [
      "defmodule Demo.MixProject do",
      "  use Mix.Project",
      "",
      "  def project do",
      '    [app: :demo, version: "0.1.0", deps: deps()]',
      "  end",
      "",
      "  defp deps do",
      "    [",
      '      {:jason, "~> 1.4"},',
      '      {:phoenix, "~> 1.7.14", only: [:dev, :test]}, # web framework',
      '      {:plug, ">= 1.0.0 and < 2.0.0"},',
      '      {:local_dep, path: "../local_dep"},',
      '      {:some_git, git: "https://github.com/example/some_git.git", tag: "v1.0"},',
      '      {:gh_dep, github: "example/gh_dep"},',
      '      {:exact, "1.2.3", optional: true}',
      "    ]",
      "  end",
      "end",
    ].join("\n");
    expect(adapter.parse(mix, "mix.exs")).toEqual([
      { name: "jason", version: "1.4", sourceFile: "mix.exs", ecosystem: "other" },
      { name: "phoenix", version: "1.7.14", sourceFile: "mix.exs", ecosystem: "other" },
      { name: "plug", version: "1.0.0", sourceFile: "mix.exs", ecosystem: "other" },
      { name: "exact", version: "1.2.3", sourceFile: "mix.exs", ecosystem: "other" },
    ]);
  });

  it("reads an inline deps list and ignores tuples outside the deps list", () => {
    const mix = [
      "defmodule Demo.MixProject do",
      "  def project do",
      '    [app: :demo, deps: [{:jason, "~> 1.4"}, {:telemetry, "~> 1.0"}]]',
      "  end",
      "  def other, do: {:ok, \"1.2.3\"}",
      "end",
    ].join("\n");
    expect(adapter.parse(mix, "mix.exs")).toEqual([
      { name: "jason", version: "1.4", sourceFile: "mix.exs", ecosystem: "other" },
      { name: "telemetry", version: "1.0", sourceFile: "mix.exs", ecosystem: "other" },
    ]);
  });

  it("returns an empty list for empty, malformed or unrelated input", () => {
    expect(adapter.parse("", "mix.lock")).toEqual([]);
    expect(adapter.parse("  \n", "mix.exs")).toEqual([]);
    expect(adapter.parse("%{ \"a\": {:hex, ", "mix.lock")).toEqual([]);
    expect(adapter.parse("defmodule X do\n  defp deps do\n    [{:a, ", "mix.exs")).toEqual([]);
    expect(adapter.parse("no deps here", "mix.exs")).toEqual([]);
    expect(adapter.parse('{:jason, "~> 1.4"}', "other.txt")).toEqual([]);
  });
});
