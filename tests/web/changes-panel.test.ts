import { expect, test } from "bun:test";
import { diffBody, diffStats, shortenDir, splitPath } from "../../dikdik/web/organise";

const PATCH = [
  "diff --git a/src/a.py b/src/a.py",
  "index 1111111..2222222 100644",
  "--- a/src/a.py",
  "+++ b/src/a.py",
  "@@ -1,3 +1,3 @@",
  " def add(a, b):",
  "-    return a - b",
  "+    return a + b",
  "+# --- not a header",
  "diff --git a/new.txt b/new.txt",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/new.txt",
  "@@ -0,0 +1 @@",
  "+hello",
  "",
].join("\n");

test("diff stats count changed lines, not file headers", () => {
  expect(diffStats(PATCH)).toEqual({ added: 3, removed: 1 });
  expect(diffStats("")).toEqual({ added: 0, removed: 0 });
  expect(diffStats("diff --git a/bin b/bin\nBinary files differ\n")).toEqual({ added: 0, removed: 0 });
});

test("one file's diff drops its Git header but keeps a diff with no hunks whole", () => {
  const file = PATCH.split("diff --git a/new.txt")[0]!;
  expect(diffBody(file).startsWith("@@ -1,3 +1,3 @@")).toBe(true);
  const binary = "diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n";
  expect(diffBody(binary)).toBe(binary);
});

test("paths split into name and folder", () => {
  expect(splitPath("src/app/page.tsx")).toEqual({ name: "page.tsx", dir: "src/app" });
  expect(splitPath("README.md")).toEqual({ name: "README.md", dir: "" });
});

test("long folders keep their first and last parts within the limit", () => {
  expect(shortenDir("src/app", 40)).toBe("src/app");
  const short = shortenDir("calc/io/very/deeply/nested/package/structure", 30);
  expect(short.startsWith("calc/…/")).toBe(true);
  expect(short.endsWith("/structure")).toBe(true);
  expect(short.length).toBeLessThanOrEqual(30);
  expect(shortenDir("a/" + "x".repeat(80), 20).length).toBeLessThanOrEqual(20);
  expect(shortenDir("y".repeat(80), 20)).toBe("…" + "y".repeat(19));
});
