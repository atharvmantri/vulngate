import { describe, expect, it } from "vitest";
import { CppLockfileAdapter } from "../src/lockfiles/cpp.js";

describe("CppLockfileAdapter", () => {
  const adapter = new CppLockfileAdapter();
  const dep = (name: string, version: string, sourceFile: string) => ({ name, version, sourceFile, ecosystem: "other" });

  it("reads version>= dependencies and exact overrides from vcpkg.json", () => {
    const manifest = JSON.stringify({
      name: "demo",
      dependencies: [
        "zlib",
        { name: "openssl", "version>=": "3.2.1" },
        { name: "boost-asio", "version>=": "${BOOST_VERSION}" },
        { name: "no-version", platform: "windows" },
      ],
      overrides: [
        { name: "fmt", version: "10.2.1" },
        { name: "spdlog", "version-string": "1.13.0" },
        { name: "branchy", version: "main" },
      ],
    });
    expect(adapter.parse(manifest, "vcpkg.json")).toEqual([
      dep("openssl", "3.2.1", "vcpkg.json"),
      dep("fmt", "10.2.1", "vcpkg.json"),
      dep("spdlog", "1.13.0", "vcpkg.json"),
    ]);
  });

  it("reads the [requires] section of conanfile.txt and skips ranges, comments and other sections", () => {
    const conan = [
      "[requires]",
      "openssl/3.2.1",
      "zlib/1.3.1@user/channel  # pinned by the team",
      "boost/[>=1.80 <1.84]",
      "# fmt/9.9.9",
      "",
      "[tool_requires]",
      "cmake/3.29.0",
      "",
      "[generators]",
      "CMakeDeps",
    ].join("\n");
    expect(adapter.parse(conan, "conanfile.txt")).toEqual([
      dep("openssl", "3.2.1", "conanfile.txt"),
      dep("zlib", "1.3.1", "conanfile.txt"),
    ]);
  });

  it("reads FetchContent_Declare tags and find_package versions from CMakeLists.txt and skips branches, SHAs and variables", () => {
    const cmake = [
      "cmake_minimum_required(VERSION 3.20)",
      "include(FetchContent)",
      "FetchContent_Declare(",
      "  googletest",
      "  GIT_REPOSITORY https://github.com/google/googletest.git",
      "  GIT_TAG v1.14.0",
      ")",
      "FetchContent_Declare(fmt GIT_REPOSITORY https://github.com/fmtlib/fmt.git GIT_TAG 10.2.1)",
      "FetchContent_Declare(branchy GIT_REPOSITORY https://example.com/b.git GIT_TAG main)",
      "FetchContent_Declare(sha GIT_REPOSITORY https://example.com/s.git GIT_TAG 0f1e2d3c4b5a69788796a5b4c3d2e1f001234567)",
      "FetchContent_Declare(varred GIT_REPOSITORY https://example.com/v.git GIT_TAG ${VARRED_TAG})",
      "# FetchContent_Declare(commented GIT_TAG v9.9.9)",
      "find_package(Boost 1.83.0 REQUIRED COMPONENTS system)",
      "find_package(OpenSSL REQUIRED)",
      "find_package(Threads)",
    ].join("\n");
    expect(adapter.parse(cmake, "CMakeLists.txt")).toEqual([
      dep("googletest", "1.14.0", "CMakeLists.txt"),
      dep("fmt", "10.2.1", "CMakeLists.txt"),
      dep("Boost", "1.83.0", "CMakeLists.txt"),
    ]);
  });

  it("returns an empty list for empty, malformed or unrelated input", () => {
    expect(adapter.parse("", "vcpkg.json")).toEqual([]);
    expect(adapter.parse("   \n", "conanfile.txt")).toEqual([]);
    expect(adapter.parse("{ not json", "vcpkg.json")).toEqual([]);
    expect(adapter.parse("[1, 2]", "vcpkg.json")).toEqual([]);
    expect(adapter.parse('{"dependencies": [5, null, {"name": 3}]}', "vcpkg.json")).toEqual([]);
    expect(adapter.parse("[requires]\nnot a requirement\n", "conanfile.txt")).toEqual([]);
    expect(adapter.parse("FetchContent_Declare(", "CMakeLists.txt")).toEqual([]);
    expect(adapter.parse("openssl/3.2.1", "other.txt")).toEqual([]);
  });
});
