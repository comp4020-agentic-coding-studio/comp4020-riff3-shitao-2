import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

// The core interaction is a mouse/touch drag on the canvas; these tests
// assert that path is wired into the contract.

const distPath = resolve("dist/index.html");
const doc = new JSDOM(readFileSync(distPath, "utf8")).window.document;

describe("the brush studio", () => {
  it("has a drawable canvas with an accessible name explaining how to draw", () => {
    const canvas = doc.querySelector('[data-testid="brush-canvas"]');
    expect(canvas, "canvas is the core interactive surface").toBeTruthy();
    const label = canvas?.getAttribute("aria-label") ?? "";
    expect(label.toLowerCase()).toContain("drag");
  });

  it("has a live status region that starts with a default message", () => {
    const status = doc.querySelector('[data-testid="stroke-status"]');
    expect(status).toBeTruthy();
    expect(status?.getAttribute("aria-live")).toBe("polite");
    expect(status?.textContent?.trim()).not.toBe("");
  });

  it("lets a visitor clear the canvas and start again", () => {
    expect(doc.querySelector('[data-testid="clear-button"]')).toBeTruthy();
  });
});

describe("the explainer content", () => {
  it("names the concept and grounds it in the treatise", () => {
    const text = doc.body.textContent ?? "";
    expect(text).toContain("一畫");
    expect(text.toLowerCase()).toContain("no-method");
  });
});
