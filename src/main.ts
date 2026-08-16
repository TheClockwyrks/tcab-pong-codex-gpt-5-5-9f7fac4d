import "./styles.css";

type Screen = "title" | "howto" | "countdown" | "playing" | "paused" | "matchover";
type Mode = "solo" | "versus";
type Side = "left" | "right";

const W = 1280;
const H = 720;
const DT = 1 / 120;
const PADDLE_W = 16;
const PADDLE_H = 110;
const PADDLE_HALF = PADDLE_H / 2;
const PADDLE_SPEED = 720;
const AI_SPEED = 560;
const BALL_R = 11;
const SERVE_SPEED = 520;
const SPEED_CAP = 980;
const COUNTDOWN = 1;
const FONT = "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";
const COLORS = {
  bg: "#0b0e14",
  p1: "#3ae7c4",
  p2: "#ff5c8a",
  ball: "#f2f5f7",
  obstacle: "#ffb454",
  net: "#243044",
  text: "#e6edf3",
  dim: "#8a94a6",
};

interface Paddle {
  x: number;
  cy: number;
  vy: number;
}

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  held: boolean;
  trail: { x: number; y: number; t: number }[];
}

interface GameState {
  screen: Screen;
  previousScreen: Screen;
  mode: Mode;
  score: { p1: number; p2: number };
  winner: Side | null;
  muted: boolean;
  paddles: { left: Paddle; right: Paddle };
  ball: Ball;
  simTime: number;
  countdown: number;
  serveTarget: Side;
  menuIndex: number;
  pauseIndex: number;
  overIndex: number;
  debug: boolean;
  autoStep: boolean;
  driverControl: boolean;
  aiControl: boolean;
  seed: number;
  aiSamples: { y: number; t: number }[];
}

declare global {
  interface Window {
    __carom: {
      version: 1;
      reset: (options?: { seed?: number }) => void;
      step: (ticks: number) => void;
      setAutoStep: (enabled: boolean) => void;
      snapshot: () => ReturnType<typeof snapshot>;
      startMatch: (mode: Mode) => void;
      serve: () => void;
      setScore: (p1: number, p2: number) => void;
      setPaddle: (side: Side, state: Partial<Pick<Paddle, "cy" | "vy">>) => void;
      setBall: (index: number, state: Partial<Pick<Ball, "x" | "y" | "vx" | "vy" | "spin">>) => void;
      setAiControl: (enabled: boolean) => void;
      keyDown: (code: string) => void;
      keyUp: (code: string) => void;
      press: (code: string) => void;
    };
  }
}

const canvasEl = document.querySelector<HTMLCanvasElement>("#game");
if (!canvasEl) throw new Error("Missing canvas");
const context = canvasEl.getContext("2d");
if (!context) throw new Error("Missing 2D context");
const canvas: HTMLCanvasElement = canvasEl;
const ctx: CanvasRenderingContext2D = context;

const keys = new Set<string>();
let audio: AudioContext | null = null;
let lastFrame = performance.now();
let accumulator = 0;

function makeState(seed = 12345): GameState {
  return {
    screen: "title",
    previousScreen: "title",
    mode: "solo",
    score: { p1: 0, p2: 0 },
    winner: null,
    muted: false,
    paddles: {
      left: { x: 56, cy: 360, vy: 0 },
      right: { x: 1224, cy: 360, vy: 0 },
    },
    ball: { x: 640, y: 360, vx: 0, vy: 0, spin: 0, held: true, trail: [] },
    simTime: 0,
    countdown: COUNTDOWN,
    serveTarget: "left",
    menuIndex: 0,
    pauseIndex: 0,
    overIndex: 0,
    debug: false,
    autoStep: true,
    driverControl: false,
    aiControl: false,
    seed,
    aiSamples: [],
  };
}

let state = makeState();

function rand() {
  state.seed = (state.seed * 1664525 + 1013904223) >>> 0;
  return state.seed / 4294967296;
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function speed(ball = state.ball) {
  return Math.hypot(ball.vx, ball.vy);
}

function ensureAudio() {
  if (!audio) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) audio = new Ctx();
  }
  audio?.resume().catch(() => undefined);
}

function blip(kind: "paddle" | "bounce" | "score") {
  if (state.muted || !audio) return;
  const t = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = kind === "score" ? "triangle" : "square";
  osc.frequency.value = kind === "paddle" ? 440 : kind === "bounce" ? 240 : 150;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(kind === "score" ? 0.12 : 0.07, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + (kind === "score" ? 0.28 : 0.09));
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + 0.3);
}

function startMatch(mode: Mode) {
  state.mode = mode;
  state.score = { p1: 0, p2: 0 };
  state.winner = null;
  state.paddles.left.cy = 360;
  state.paddles.right.cy = 360;
  state.paddles.left.vy = 0;
  state.paddles.right.vy = 0;
  state.serveTarget = "left";
  spawnCountdown();
}

function spawnCountdown() {
  state.screen = "countdown";
  state.countdown = COUNTDOWN;
  state.ball.x = 640;
  state.ball.y = 360;
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.spin = 0;
  state.ball.held = true;
  state.ball.trail = [];
}

function launchServe() {
  const dir = state.serveTarget === "left" ? -1 : 1;
  let deg = -30 + rand() * 60;
  if (Math.abs(deg) < 8) deg = deg < 0 ? -8 : 8;
  const theta = (deg * Math.PI) / 180;
  state.ball.vx = dir * SERVE_SPEED * Math.cos(theta);
  state.ball.vy = SERVE_SPEED * Math.sin(theta);
  state.ball.spin = 0;
  state.ball.held = false;
  state.ball.trail = [{ x: state.ball.x, y: state.ball.y, t: state.simTime }];
  state.screen = "playing";
}

function setPaddleVelocityFromInput() {
  if (state.driverControl) {
    if (state.aiControl) driveAi();
    return;
  }
  const leftUp = keys.has("KeyW") || (state.mode === "solo" && keys.has("ArrowUp"));
  const leftDown = keys.has("KeyS") || (state.mode === "solo" && keys.has("ArrowDown"));
  state.paddles.left.vy = (leftDown ? PADDLE_SPEED : 0) - (leftUp ? PADDLE_SPEED : 0);

  if (state.mode === "versus") {
    const rightUp = keys.has("ArrowUp");
    const rightDown = keys.has("ArrowDown");
    state.paddles.right.vy = (rightDown ? PADDLE_SPEED : 0) - (rightUp ? PADDLE_SPEED : 0);
  } else if (!state.aiControl) {
    driveAi();
  }
}

function driveAi() {
  state.aiSamples.push({ y: state.ball.y, t: state.simTime });
  state.aiSamples = state.aiSamples.filter((s) => state.simTime - s.t <= 0.25);
  const delayed = state.aiSamples.find((s) => state.simTime - s.t >= 0.12) ?? state.aiSamples[0];
  const target = state.ball.vx > 0 && delayed ? delayed.y : 360;
  const dy = target - state.paddles.right.cy;
  state.paddles.right.vy = Math.abs(dy) <= 10 ? 0 : Math.sign(dy) * AI_SPEED;
}

function stepOne() {
  if (state.screen !== "countdown" && state.screen !== "playing") return;
  state.simTime += DT;
  setPaddleVelocityFromInput();
  for (const paddle of [state.paddles.left, state.paddles.right]) {
    paddle.cy = clamp(paddle.cy + paddle.vy * DT, PADDLE_HALF, H - PADDLE_HALF);
    if ((paddle.cy === PADDLE_HALF && paddle.vy < 0) || (paddle.cy === H - PADDLE_HALF && paddle.vy > 0)) paddle.vy = 0;
  }

  if (state.screen === "countdown") {
    state.countdown -= DT;
    if (state.countdown <= 0) launchServe();
    return;
  }

  const b = state.ball;
  if (!b.held) {
    const s = speed(b);
    if (s > 0 && b.spin !== 0) {
      const nx = -b.vy / s;
      const ny = b.vx / s;
      b.vx += nx * b.spin * DT;
      b.vy += ny * b.spin * DT;
      const ns = speed(b);
      b.vx = (b.vx / ns) * s;
      b.vy = (b.vy / ns) * s;
      b.spin *= Math.pow(0.5, DT / 0.8);
      if (Math.abs(b.spin) < 0.01) b.spin = 0;
    }
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    resolveCollisions();
    b.trail.push({ x: b.x, y: b.y, t: state.simTime });
    b.trail = b.trail.filter((p) => state.simTime - p.t <= 0.15);
  }
}

function resolveCollisions() {
  const b = state.ball;
  if (b.y - BALL_R < 0) {
    b.y = BALL_R;
    b.vy = Math.abs(b.vy);
    blip("bounce");
  } else if (b.y + BALL_R > H) {
    b.y = H - BALL_R;
    b.vy = -Math.abs(b.vy);
    blip("bounce");
  }

  for (const obs of [
    { x: 490, y: 220, hw: 10, hh: 70 },
    { x: 790, y: 500, hw: 10, hh: 70 },
  ]) {
    resolveRectCollision(obs.x - obs.hw, obs.y - obs.hh, obs.hw * 2, obs.hh * 2, null);
  }

  resolveRectCollision(48, state.paddles.left.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, "left");
  resolveRectCollision(1216, state.paddles.right.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, "right");

  if (b.x + BALL_R < 0) scorePoint("right");
  if (b.x - BALL_R > W) scorePoint("left");
}

function resolveRectCollision(rx: number, ry: number, rw: number, rh: number, paddleSide: Side | null) {
  const b = state.ball;
  const cx = clamp(b.x, rx, rx + rw);
  const cy = clamp(b.y, ry, ry + rh);
  const dx = b.x - cx;
  const dy = b.y - cy;
  if (dx * dx + dy * dy > BALL_R * BALL_R) return;
  if (paddleSide === "left" && b.vx <= 0) {
    paddleBounce("left");
    return;
  }
  if (paddleSide === "right" && b.vx >= 0) {
    paddleBounce("right");
    return;
  }
  if (paddleSide) return;

  const leftPen = Math.abs((rx - BALL_R) - b.x);
  const rightPen = Math.abs(b.x - (rx + rw + BALL_R));
  const topPen = Math.abs((ry - BALL_R) - b.y);
  const bottomPen = Math.abs(b.y - (ry + rh + BALL_R));
  const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
  if (minPen === leftPen) {
    b.x = rx - BALL_R;
    b.vx = -Math.abs(b.vx);
  } else if (minPen === rightPen) {
    b.x = rx + rw + BALL_R;
    b.vx = Math.abs(b.vx);
  } else if (minPen === topPen) {
    b.y = ry - BALL_R;
    b.vy = -Math.abs(b.vy);
  } else {
    b.y = ry + rh + BALL_R;
    b.vy = Math.abs(b.vy);
  }
  blip("bounce");
}

function paddleBounce(side: Side) {
  const b = state.ball;
  const p = state.paddles[side];
  const offset = clamp((b.y - p.cy) / PADDLE_HALF, -1, 1);
  const theta = (offset * 55 * Math.PI) / 180;
  const nextSpeed = Math.min(speed(b) * 1.04, SPEED_CAP);
  const dir = side === "left" ? 1 : -1;
  b.x = side === "left" ? 48 + PADDLE_W + BALL_R : 1216 - BALL_R;
  b.vx = dir * nextSpeed * Math.cos(theta);
  b.vy = nextSpeed * Math.sin(theta);
  b.spin = clamp(b.spin + p.vy * 0.85, -900, 900);
  blip("paddle");
}

function scorePoint(side: Side) {
  if (side === "left") state.score.p1 += 1;
  else state.score.p2 += 1;
  blip("score");
  const lead = Math.abs(state.score.p1 - state.score.p2);
  if ((state.score.p1 >= 11 || state.score.p2 >= 11) && lead >= 2) {
    state.winner = state.score.p1 > state.score.p2 ? "left" : "right";
    state.screen = "matchover";
    state.overIndex = 0;
    state.ball.held = true;
    state.ball.vx = 0;
    state.ball.vy = 0;
    return;
  }
  state.serveTarget = side === "left" ? "right" : "left";
  spawnCountdown();
}

function snapshot() {
  return {
    version: 1,
    screen: state.screen,
    mode: state.mode,
    score: { ...state.score },
    winner: state.winner,
    muted: state.muted,
    paddles: {
      left: { cy: state.paddles.left.cy, vy: state.paddles.left.vy },
      right: { cy: state.paddles.right.cy, vy: state.paddles.right.vy },
    },
    ball: {
      x: state.ball.x,
      y: state.ball.y,
      vx: state.ball.vx,
      vy: state.ball.vy,
      speed: speed(),
      spin: state.ball.spin,
      held: state.ball.held,
    },
    simTime: state.simTime,
  };
}

function enterDriverControl() {
  if (!state.driverControl) {
    state.paddles.left.vy = 0;
    state.paddles.right.vy = 0;
  }
  state.driverControl = true;
  state.aiControl = false;
}

function onKeyDown(code: string) {
  ensureAudio();
  if (keys.has(code)) return;
  keys.add(code);
  if (code === "Backquote") state.debug = !state.debug;
  if (code === "KeyM") state.muted = !state.muted;
  if (state.screen === "title") menuInput(code, ["SOLO", "VERSUS", "HOW TO PLAY"]);
  else if (state.screen === "howto") {
    if (["Enter", "Space", "Escape"].includes(code)) state.screen = "title";
  } else if (state.screen === "paused") pauseInput(code);
  else if (state.screen === "matchover") overInput(code);
  else if (["countdown", "playing"].includes(state.screen) && (code === "Escape" || code === "KeyP")) {
    state.previousScreen = state.screen;
    state.screen = "paused";
    state.pauseIndex = 0;
  }
}

function menuInput(code: string, items: string[]) {
  if (code === "ArrowUp" || code === "KeyW") state.menuIndex = (state.menuIndex + items.length - 1) % items.length;
  if (code === "ArrowDown" || code === "KeyS") state.menuIndex = (state.menuIndex + 1) % items.length;
  if (code === "Enter" || code === "Space") {
    if (state.menuIndex === 0) startMatch("solo");
    else if (state.menuIndex === 1) startMatch("versus");
    else state.screen = "howto";
  }
}

function pauseInput(code: string) {
  if (code === "ArrowUp" || code === "KeyW") state.pauseIndex = (state.pauseIndex + 2) % 3;
  if (code === "ArrowDown" || code === "KeyS") state.pauseIndex = (state.pauseIndex + 1) % 3;
  if (code === "Escape") state.screen = state.previousScreen;
  if (code === "Enter" || code === "Space") {
    if (state.pauseIndex === 0) state.screen = state.previousScreen;
    if (state.pauseIndex === 1) startMatch(state.mode);
    if (state.pauseIndex === 2) state.screen = "title";
  }
}

function overInput(code: string) {
  if (code === "ArrowUp" || code === "KeyW" || code === "ArrowDown" || code === "KeyS") state.overIndex = 1 - state.overIndex;
  if (code === "Escape") state.screen = "title";
  if (code === "Enter" || code === "Space") {
    if (state.overIndex === 0) startMatch(state.mode);
    else state.screen = "title";
  }
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  drawField();
  if (state.screen === "title") drawTitle();
  if (state.screen === "howto") drawHowto();
  if (["countdown", "playing", "paused", "matchover"].includes(state.screen)) drawHud();
  if (state.screen === "countdown") drawCountdown();
  if (state.screen === "paused") drawPause();
  if (state.screen === "matchover") drawMatchOver();
  if (state.debug) drawDebug();
}

function glow(color: string, blur: number) {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
}

function drawField() {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#151d2b";
  ctx.lineWidth = 2;
  for (let y = 0; y <= H; y += 40) {
    ctx.globalAlpha = y % 120 === 0 ? 0.25 : 0.11;
    line(0, y, W, y);
  }
  for (let x = 0; x <= W; x += 40) {
    ctx.globalAlpha = x % 120 === 0 ? 0.25 : 0.11;
    line(x, 0, x, H);
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([18, 18]);
  ctx.strokeStyle = COLORS.net;
  ctx.lineWidth = 5;
  line(640, 24, 640, 696);
  ctx.setLineDash([]);

  roundedRect(480, 150, 20, 140, 9, COLORS.obstacle, 18);
  roundedRect(780, 430, 20, 140, 9, COLORS.obstacle, 18);
  roundedRect(48, state.paddles.left.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, 8, COLORS.p1, 18);
  roundedRect(1216, state.paddles.right.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, 8, COLORS.p2, 18);
  drawTrail();
  glow(COLORS.ball, 18);
  ctx.fillStyle = COLORS.ball;
  ctx.beginPath();
  ctx.arc(state.ball.x, state.ball.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function drawTrail() {
  const trail = state.ball.trail;
  if (trail.length < 2 || state.ball.held) return;
  for (let i = 1; i < trail.length; i++) {
    const a = trail[i - 1];
    const b = trail[i];
    const age = clamp((state.simTime - b.t) / 0.15, 0, 1);
    ctx.strokeStyle = `rgba(242,245,247,${(1 - age) * 0.55})`;
    ctx.lineWidth = 2 + (1 - age) * 17;
    ctx.lineCap = "round";
    ctx.shadowColor = COLORS.ball;
    ctx.shadowBlur = (1 - age) * 16;
    line(a.x, a.y, b.x, b.y);
  }
  ctx.shadowBlur = 0;
}

function drawHud() {
  text(`${state.score.p1}`, 520, 34, 76, COLORS.text, "center", "top");
  text(`${state.score.p2}`, 760, 34, 76, COLORS.text, "center", "top");
  text(state.mode.toUpperCase(), 30, 28, 18, COLORS.dim, "left", "top");
  text(state.muted ? "MUTED" : "SOUND", 1250, 28, 16, COLORS.dim, "right", "top");
}

function drawTitle() {
  veil(0.5);
  text("CAROM", 640, 152, 112, COLORS.text, "center", "middle", 18, COLORS.p1);
  text("NEON PADDLE DUEL", 640, 238, 24, COLORS.dim, "center", "middle");
  drawMenu(["SOLO", "VERSUS", "HOW TO PLAY"], state.menuIndex, 640, 330);
}

function drawHowto() {
  veil(0.65);
  text("HOW TO PLAY", 640, 96, 48, COLORS.text, "center", "middle");
  const lines = [
    "SOLO: W/S OR ARROWS MOVE LEFT PADDLE",
    "VERSUS: W/S LEFT, ARROWS RIGHT",
    "ESC OR P PAUSES  |  M MUTES",
    "HIT NEAR PADDLE ENDS TO CHANGE ANGLE",
    "MOVE WHILE STRIKING TO ADD SPIN",
    "BANK SHOTS AROUND THE GOLD OBSTACLES",
    "FIRST TO 11, WIN BY 2",
  ];
  lines.forEach((l, i) => text(l, 640, 178 + i * 44, 24, i < 3 ? COLORS.text : COLORS.dim, "center", "middle"));
  text("ENTER / SPACE / ESC", 640, 620, 20, COLORS.p1, "center", "middle");
}

function drawCountdown() {
  const n = Math.max(1, Math.ceil(state.countdown));
  text(`${n}`, 640, 360, 96, COLORS.text, "center", "middle", 20, COLORS.ball);
  text("SERVE", 640, 438, 22, COLORS.dim, "center", "middle");
}

function drawPause() {
  veil(0.58);
  text("PAUSED", 640, 198, 56, COLORS.text, "center", "middle");
  drawMenu(["RESUME", "RESTART", "QUIT TO MENU"], state.pauseIndex, 640, 300);
}

function drawMatchOver() {
  veil(0.6);
  const winner = state.winner === "left" ? "PLAYER ONE WINS" : state.mode === "solo" ? "AI WINS" : "PLAYER TWO WINS";
  text("MATCH OVER", 640, 142, 42, COLORS.dim, "center", "middle");
  text(winner, 640, 220, 54, COLORS.text, "center", "middle", 18, state.winner === "left" ? COLORS.p1 : COLORS.p2);
  text(`${state.score.p1}  -  ${state.score.p2}`, 640, 292, 52, COLORS.text, "center", "middle");
  drawMenu(["PLAY AGAIN", "MENU"], state.overIndex, 640, 390);
}

function drawDebug() {
  const s = snapshot();
  ctx.fillStyle = "rgba(0,0,0,0.72)";
  ctx.fillRect(18, 70, 430, 196);
  const rows = [
    `screen=${s.screen} mode=${s.mode} muted=${s.muted}`,
    `score ${s.score.p1}-${s.score.p2} sim=${s.simTime.toFixed(3)}`,
    `ball x=${s.ball.x.toFixed(1)} y=${s.ball.y.toFixed(1)}`,
    `ball vx=${s.ball.vx.toFixed(1)} vy=${s.ball.vy.toFixed(1)}`,
    `ball speed=${s.ball.speed.toFixed(1)} spin=${s.ball.spin.toFixed(1)} held=${s.ball.held}`,
    `left cy=${s.paddles.left.cy.toFixed(1)} vy=${s.paddles.left.vy.toFixed(1)}`,
    `right cy=${s.paddles.right.cy.toFixed(1)} vy=${s.paddles.right.vy.toFixed(1)}`,
  ];
  rows.forEach((r, i) => text(r, 32, 86 + i * 24, 17, COLORS.text, "left", "top"));
}

function drawMenu(items: string[], selected: number, x: number, y: number) {
  items.forEach((item, i) => {
    const yy = y + i * 58;
    const active = i === selected;
    if (active) {
      ctx.strokeStyle = item === "VERSUS" ? COLORS.p2 : COLORS.p1;
      ctx.lineWidth = 2;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 16;
      ctx.strokeRect(x - 180, yy - 24, 360, 46);
      ctx.shadowBlur = 0;
    }
    text(item, x, yy, 28, active ? COLORS.text : COLORS.dim, "center", "middle");
  });
}

function veil(alpha: number) {
  ctx.fillStyle = `rgba(11,14,20,${alpha})`;
  ctx.fillRect(0, 0, W, H);
}

function roundedRect(x: number, y: number, w: number, h: number, r: number, color: string, blur: number) {
  glow(color, blur);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function line(x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function text(
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: CanvasTextAlign,
  baseline: CanvasTextBaseline,
  blur = 0,
  glowColor = color,
) {
  ctx.font = `${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillStyle = color;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = blur;
  ctx.fillText(value, x, y);
  ctx.shadowBlur = 0;
}

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = `${W * scale}px`;
  canvas.style.height = `${H * scale}px`;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
}

function frame(now: number) {
  const elapsed = Math.min(0.08, (now - lastFrame) / 1000);
  lastFrame = now;
  if (state.autoStep) {
    accumulator += elapsed;
    while (accumulator >= DT) {
      stepOne();
      accumulator -= DT;
    }
  }
  draw();
  requestAnimationFrame(frame);
}

window.addEventListener("resize", resize);
window.addEventListener("keydown", (event) => {
  if (["ArrowUp", "ArrowDown", "Space"].includes(event.code)) event.preventDefault();
  onKeyDown(event.code);
});
window.addEventListener("keyup", (event) => {
  keys.delete(event.code);
});

window.__carom = {
  version: 1,
  reset(options) {
    state = makeState(options?.seed ?? 12345);
    state.autoStep = false;
    keys.clear();
  },
  step(ticks) {
    if (!Number.isInteger(ticks) || ticks < 0) throw new Error("step(ticks) requires a non-negative integer");
    state.autoStep = false;
    for (let i = 0; i < ticks; i++) stepOne();
    draw();
  },
  setAutoStep(enabled) {
    state.autoStep = Boolean(enabled);
    accumulator = 0;
    lastFrame = performance.now();
  },
  snapshot,
  startMatch(mode) {
    if (mode !== "solo" && mode !== "versus") throw new Error('startMatch(mode) expects "solo" or "versus"');
    startMatch(mode);
  },
  serve() {
    if (state.screen === "playing") spawnCountdown();
    if (state.screen === "countdown") launchServe();
  },
  setScore(p1, p2) {
    state.score.p1 = p1;
    state.score.p2 = p2;
  },
  setPaddle(side, patch) {
    if (side !== "left" && side !== "right") throw new Error('setPaddle side must be "left" or "right"');
    enterDriverControl();
    if (patch.cy !== undefined) state.paddles[side].cy = clamp(patch.cy, PADDLE_HALF, H - PADDLE_HALF);
    if (patch.vy !== undefined) state.paddles[side].vy = patch.vy;
  },
  setBall(index, patch) {
    if (index !== 0) throw new Error("Carom has one ball at index 0");
    enterDriverControl();
    Object.assign(state.ball, patch);
    state.ball.held = false;
    state.screen = state.screen === "countdown" ? "playing" : state.screen;
  },
  setAiControl(enabled) {
    state.aiControl = state.mode === "solo" ? Boolean(enabled) : false;
  },
  keyDown(code) {
    onKeyDown(code);
  },
  keyUp(code) {
    keys.delete(code);
  },
  press(code) {
    onKeyDown(code);
    keys.delete(code);
  },
};

resize();
draw();
requestAnimationFrame(frame);
