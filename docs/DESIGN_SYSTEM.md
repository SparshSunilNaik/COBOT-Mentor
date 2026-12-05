# Design system — "Arc"

Inspiration: a cinematic laboratory intelligence (the JARVIS mood), executed as an original scientific instrument. Not a SaaS
dashboard, not an ERP, not a chat clone.

## Tokens

| Token | Hex | Use |
|---|---|---|
| `void` | `#05070A` | Page background |
| `hull` | `#0C1219` | Raised surfaces, panes |
| `hull-2` | `#121B25` | Inputs, nested surfaces |
| `arc` | `#F2B544` | Primary intelligence accent: core, focus, primary actions |
| `ember` | `#E07B24` | Heat: processing, warnings, attention |
| `signal` | `#5ED6E8` | Restrained cyan for live/system state only (online, synced, active session) |
| `ion` | `#E6EDF2` | Primary text |
| `slate` | `#8796A6` | Secondary text |
| `fault` | `#FF6159` | Errors |

Contrast: `ion` on `void` 17:1, `slate` on `void` 6.9:1, `arc` on `void` 11:1.

## Type

One family, **Saira** (variable, self-hosted via Fontsource — no third-party font requests). Personality comes from width and
weight: display text is set light and wide-tracked; body is regular at 15–16 px with 1.6 line height; figures use
`tabular-nums` for readouts. Sentence case everywhere; no all-caps eyebrow labels. Scale (1.25): 12 / 14 / 15 / 18 / 23 / 29 / 36 / 45 / 56.

## Layout

```
┌───────────────────────────────────────────────────────────────────────────┐
│ ◉ COBOT   Command  Faculty  Students  Projects        signal● Dr Rao  ⏻  │  command rail (horizontal nav)
├───────────────────────────────────────────────────────────────────────────┤
│   [ intelligence core ]   Greeting / state line                           │  one bold moment per page
│                           key readouts (real counts only)                 │
├──────────────────────────────┬────────────────────────────────────────────┤
│ primary pane (heavier frame) │ secondary panes (lighter frame)            │
└──────────────────────────────┴────────────────────────────────────────────┘
```

Student workspace (Phase 2): three columns — brief/roadmap/history | core + conversation | scope/decisions/questions.
On mobile the side columns become tabs below the core.

## Components

* **Pane**: hull surface, 1 px hairline, HUD corner brackets. Frame weight encodes hierarchy (primary panes get arc brackets).
* **Intelligence core**: R3F icosahedral lattice with orbital rings and neural sparks. States: `idle` (slow breathing),
  `processing` (rings accelerate, ember shift), `responding` (pulse outward, arc), `error` (fault tint, jitter, then settles).
  Fallback: CSS/SVG core when WebGL is unavailable or `prefers-reduced-motion` is set (static rings, state shown by colour).
* **Buttons**: primary = arc fill on void text; secondary = hairline; destructive = fault outline.
* **Readouts**: numbers in tabular figures with a plain-language label beneath.

## Motion

One orchestrated moment per page (core boot + rail reveal). UI motion only responds to user action (open, confirm, state
change). All motion respects `prefers-reduced-motion`.

## Voice

Plain, specific, sentence case. Errors state what happened and what to do. Empty states invite the next action.
