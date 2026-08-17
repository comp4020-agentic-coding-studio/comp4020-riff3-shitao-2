// The single-brushstroke studio: an ink instrument whose width and darkness
// are driven by drawing speed (or, for the calligraphy tip, by drawing
// direction), scaled by a tip-size control and coloured by a colour picker.
// `ctx` is null under jsdom (no canvas backend in the test env), so every
// draw call is guarded — the DOM state (status text, stroke count) still
// updates without it, which is what the spec tests exercise.

type Point = { x: number; y: number; t: number };
type ToolId = "brush" | "marker" | "pen" | "pencil" | "calligraphy";

interface ToolConfig {
  label: string;
  minWidth: number;
  maxWidth: number;
  minOpacity: number;
  maxOpacity: number;
  lineCap: CanvasLineCap;
}

const canvas = document.querySelector<HTMLCanvasElement>(
  '[data-testid="brush-canvas"]',
);
const clearButton = document.querySelector<HTMLButtonElement>(
  '[data-testid="clear-button"]',
);
const status = document.querySelector<HTMLElement>(
  '[data-testid="stroke-status"]',
);
const tipSelect = document.querySelector<HTMLSelectElement>(
  '[data-testid="tip-select"]',
);
const sizeSlider = document.querySelector<HTMLInputElement>(
  '[data-testid="size-slider"]',
);
const colorInput = document.querySelector<HTMLInputElement>(
  '[data-testid="color-input"]',
);

const ctx = canvas?.getContext("2d") ?? null;

// px/ms beyond which a stroke is "as dry as it gets"
const FAST_REFERENCE_SPEED = 1.4;
// The nib is held at a fixed angle; a stroke drawn along that angle is at
// its widest, one drawn across it is at its thinnest.
const NIB_ANGLE = Math.PI / 4;
// size-slider's neutral value (1x scale) — matches its default `value`.
const SIZE_MIDPOINT = 3;

const TOOLS: Record<ToolId, ToolConfig> = {
  brush: {
    label: "Ink brush",
    minWidth: 2,
    maxWidth: 26,
    minOpacity: 0.18,
    maxOpacity: 0.92,
    lineCap: "round",
  },
  marker: {
    label: "Marker",
    minWidth: 10,
    maxWidth: 20,
    minOpacity: 0.55,
    maxOpacity: 0.75,
    lineCap: "square",
  },
  pen: {
    label: "Pen",
    minWidth: 2,
    maxWidth: 4,
    minOpacity: 0.85,
    maxOpacity: 0.95,
    lineCap: "round",
  },
  pencil: {
    label: "Pencil",
    minWidth: 1,
    maxWidth: 6,
    minOpacity: 0.25,
    maxOpacity: 0.55,
    lineCap: "round",
  },
  calligraphy: {
    label: "Calligraphy",
    minWidth: 2,
    maxWidth: 22,
    minOpacity: 0.75,
    maxOpacity: 0.95,
    lineCap: "butt",
  },
};

let strokeCount = 0;
let currentStroke: Point[] = [];
let pooling: { x: number; y: number; since: number } | null = null;
let strokeDidPool = false;
let currentTool: ToolId = "brush";
let sizeScale = 1;
let currentColor = "#1a1614";

function colorWithAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function widthForSpeed(speedPxPerMs: number, tool: ToolConfig): number {
  const t = Math.min(speedPxPerMs / FAST_REFERENCE_SPEED, 1);
  const min = tool.minWidth * sizeScale;
  const max = tool.maxWidth * sizeScale;
  return max - t * (max - min);
}

function opacityForSpeed(speedPxPerMs: number, tool: ToolConfig): number {
  const t = Math.min(speedPxPerMs / FAST_REFERENCE_SPEED, 1);
  return tool.maxOpacity - t * (tool.maxOpacity - tool.minOpacity);
}

// The calligraphy nib's width comes from stroke direction, not speed: it
// runs widest along NIB_ANGLE and narrowest across it, like a real flat nib.
function calligraphyWidth(from: Point, to: Point, tool: ToolConfig): number {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const alignment = Math.abs(Math.cos(angle - NIB_ANGLE));
  const min = tool.minWidth * sizeScale;
  const max = tool.maxWidth * sizeScale;
  return min + alignment * (max - min);
}

function classify(avgSpeed: number, pooled: boolean): string {
  if (pooled) return "saturated and pooling — the brush lingered";
  if (avgSpeed < FAST_REFERENCE_SPEED * 0.25)
    return "measured and dark — a slow, deliberate line";
  if (avgSpeed < FAST_REFERENCE_SPEED * 0.65)
    return "even-handed — neither rushed nor held back";
  return "swift and dry — the ink barely touched the paper";
}

function drawGrain(from: Point, to: Point, width: number, opacity: number): void {
  if (!ctx) return;
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const specks = Math.max(1, Math.round(dist / 2));
  ctx.fillStyle = colorWithAlpha(currentColor, opacity * 0.5);
  for (let i = 0; i < specks; i++) {
    const t = Math.random();
    const x = from.x + (to.x - from.x) * t + (Math.random() - 0.5) * width * 0.6;
    const y = from.y + (to.y - from.y) * t + (Math.random() - 0.5) * width * 0.6;
    ctx.beginPath();
    ctx.arc(x, y, Math.random() * width * 0.15, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSegment(from: Point, to: Point): void {
  if (!ctx) return;
  const dt = Math.max(to.t - from.t, 1);
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const speed = dist / dt;
  const tool = TOOLS[currentTool];
  const width =
    currentTool === "calligraphy"
      ? calligraphyWidth(from, to, tool)
      : widthForSpeed(speed, tool);
  const opacity = opacityForSpeed(speed, tool);
  ctx.lineCap = tool.lineCap;
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = colorWithAlpha(currentColor, opacity);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();

  if (currentTool === "pencil") drawGrain(from, to, width, opacity);
}

function poolAt(x: number, y: number, radius: number): void {
  if (!ctx) return;
  ctx.fillStyle = colorWithAlpha(currentColor, TOOLS[currentTool].maxOpacity);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function averageSpeed(points: Point[]): number {
  if (points.length < 2) return 0;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const dist = points.reduce((sum, p, i) => {
    if (i === 0) return sum;
    const prev = points[i - 1]!;
    return sum + Math.hypot(p.x - prev.x, p.y - prev.y);
  }, 0);
  const dt = Math.max(last.t - first.t, 1);
  return dist / dt;
}

function finishStroke(points: Point[], pooled: boolean): void {
  if (points.length < 2 || !status) return;
  strokeCount += 1;
  const label = classify(averageSpeed(points), pooled);
  const toolLabel = TOOLS[currentTool].label.toLowerCase();
  status.textContent = `Stroke ${strokeCount} with the ${toolLabel}: ${label}.`;
}

function pointerPos(canvasEl: HTMLCanvasElement, event: PointerEvent): Point {
  const rect = canvasEl.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top, t: event.timeStamp };
}

if (canvas) {
  canvas.addEventListener("pointerdown", (event) => {
    canvas.setPointerCapture?.(event.pointerId);
    currentStroke = [pointerPos(canvas, event)];
    pooling = null;
    strokeDidPool = false;
  });

  canvas.addEventListener("pointermove", (event) => {
    if (currentStroke.length === 0) return;
    const point = pointerPos(canvas, event);
    const prev = currentStroke[currentStroke.length - 1]!;
    const dist = Math.hypot(point.x - prev.x, point.y - prev.y);

    // Dwelling in place pools ink, like a real brush left resting.
    if (dist < 1.5) {
      if (!pooling || pooling.x !== prev.x || pooling.y !== prev.y) {
        pooling = { x: prev.x, y: prev.y, since: prev.t };
      }
      const dwell = point.t - pooling.since;
      if (dwell > 120) {
        poolAt(pooling.x, pooling.y, Math.min(4 + dwell / 60, TOOLS[currentTool].maxWidth * sizeScale));
        strokeDidPool = true;
      }
    } else {
      pooling = null;
      drawSegment(prev, point);
    }

    currentStroke.push(point);
  });

  const endStroke = () => {
    finishStroke(currentStroke, strokeDidPool);
    currentStroke = [];
    pooling = null;
  };

  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
}

if (clearButton && canvas) {
  clearButton.addEventListener("click", () => {
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (status) status.textContent = "Canvas cleared — draw another stroke.";
  });
}

if (tipSelect) {
  tipSelect.addEventListener("change", () => {
    if (tipSelect.value in TOOLS) currentTool = tipSelect.value as ToolId;
  });
}

if (sizeSlider) {
  sizeSlider.addEventListener("input", () => {
    sizeScale = Number(sizeSlider.value) / SIZE_MIDPOINT;
  });
}

if (colorInput) {
  colorInput.addEventListener("input", () => {
    currentColor = colorInput.value;
  });
}

function resizeCanvas(): void {
  if (!canvas) return;
  const ratio = window.devicePixelRatio || 1;
  const displayWidth = canvas.clientWidth || 600;
  const displayHeight = canvas.clientHeight || 260;
  const targetWidth = Math.round(displayWidth * ratio);
  const targetHeight = Math.round(displayHeight * ratio);
  if (canvas.width === targetWidth && canvas.height === targetHeight) return;

  const previous = ctx?.getImageData(0, 0, canvas.width, canvas.height) ?? null;
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  if (ctx) {
    ctx.scale(ratio, ratio);
    if (previous) ctx.putImageData(previous, 0, 0);
  }
}

if (canvas) {
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
}
