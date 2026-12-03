// @vitest-environment node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const svg = readFileSync(fileURLToPath(new URL("./icon.svg", import.meta.url)), "utf8");

describe("app icon", () => {
  it("является автономным SVG с viewBox", () => {
    expect(svg.trimStart()).toMatch(/^<svg[\s>]/);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox="0 0 32 32"');
  });

  it("не содержит внешних ссылок, шрифтов и скриптов", () => {
    const markup = svg.toLowerCase();
    const forbidden = [
      "<script",
      "<image",
      "<use",
      "<foreignobject",
      "<style",
      "@font-face",
      "<text",
    ];

    for (const tag of forbidden) {
      expect(markup).not.toContain(tag);
    }

    expect(markup).not.toMatch(/\b(?:href|src)=/);
    expect(markup).not.toMatch(/url\(/);
    expect(markup.replace('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(/https?:\/\//);
  });
});
