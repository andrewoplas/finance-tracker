import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/* Rune Icons (components/ui/icon.tsx) is the app's one icon set. These guards keep
 * lucide-react, the heavy or non-outline Rune modules, and emoji out of the UI code. */

const root = join(import.meta.dirname, "..");
const dirs = ["app", "components", "lib"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|css)$/.test(entry.name) ? [path] : [];
  });
}

const files = dirs.flatMap(dir => sourceFiles(join(root, dir))).map(path => ({ path: relative(root, path), text: readFileSync(path, "utf8") }));
const code = files.filter(file => /\.tsx?$/.test(file.path));

/** Every module specifier: static imports and re-exports, dynamic import() and require(). */
const specifiers = (text: string) => [
  ...text.matchAll(/\bfrom\s*["']([^"']+)["']/g),
  ...text.matchAll(/\bimport\s*["']([^"']+)["']/g),
  ...text.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g),
].map(match => match[1]);

/** Plain text symbols the UI keeps. None of these is an emoji today; they are listed so
 * the intent is explicit if Unicode data or the regex ever changes. */
const ALLOWED = new Set(["✓", "↵", "⌘", "→", "←", "↑", "↓", "·", "₱", "▾", "−", "…", "⋯"]);
/** Pictographs, flag halves and the keycap combiner (as in 1️⃣). */
const emoji = /[\p{Extended_Pictographic}\p{Regional_Indicator}⃣]/u;

test("found the source files", () => {
  assert.ok(code.length > 50);
  assert.ok(files.some(file => file.path.endsWith(".css")));
});

test("nothing imports lucide-react, including subpaths and dynamic imports", () => {
  const offenders = code.flatMap(file => specifiers(file.text).filter(spec => /^lucide-react(\/|$)/.test(spec)).map(spec => `${file.path}: ${spec}`));
  assert.deepEqual(offenders, []);
});

test("Rune icons come only from outline per-icon modules", () => {
  // The package root (with RuneIcon and searchIcons) and brands pull in large sets;
  // duotone, pixelated and glass are off-style.
  const bad = /^runeicons-react(\/brands|\/icons\/\w+(Duotone|Pixelated|Glass))?$/;
  const offenders = code.flatMap(file => [
    ...specifiers(file.text).filter(spec => bad.test(spec)).map(spec => `${file.path}: ${spec}`),
    ...[...file.text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']runeicons-react[^"']*["']/g)]
      .filter(match => /\b(RuneIcon|searchIcons)\b/.test(match[1])).map(() => `${file.path}: RuneIcon/searchIcons`),
  ]);
  assert.deepEqual(offenders, []);
});

test("no emoji in app, component or lib source (ts, tsx, css)", () => {
  const offenders: string[] = [];
  for (const file of files) {
    file.text.split("\n").forEach((line, index) => {
      const found = [...line].filter(char => emoji.test(char) && !ALLOWED.has(char));
      if (found.length) offenders.push(`${file.path}:${index + 1} ${found.join(" ")}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test('disclosure styles rotate only the arrow, never every icon in the header', () => {
  const css = readFileSync('app/globals.css', 'utf8');
  // A bare `summary svg` rule also flips content icons (an open Tags row showed an upside-down tag icon).
  assert.doesNotMatch(css, /\.txe-disclosure\[open\]>summary svg\s*\{/);
});
