# Carom

Carom is a neon top-down paddle duel that runs entirely in the browser. Two paddles fight across a fixed 1280 x 720 field while one ball ricochets off the walls and two mid-field obstacles. Paddle motion at impact adds spin, curving the ball after contact.

## Install

```bash
npm ci
```

## Development

```bash
npm run dev
```

Open the local Vite URL shown in the terminal.

## Production Build

```bash
npm run build
```

The static site is written to `dist/` with `dist/index.html` as the entry point.

## Controls

- Menus: `Up`/`Down` or `W`/`S` moves selection, `Enter` or `Space` confirms, `Esc` goes back.
- Solo: left paddle uses `W`/`S` or `ArrowUp`/`ArrowDown`.
- Versus: left paddle uses `W`/`S`; right paddle uses `ArrowUp`/`ArrowDown`.
- Match controls: `Esc` or `P` pauses, `M` toggles mute.
- Debug overlay: backtick toggles the read-only simulation overlay.

The game exposes `window.__carom` for deterministic automation and debugging.
