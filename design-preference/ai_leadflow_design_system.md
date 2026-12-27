---
name: "AI LeadFlow"
description: "Refined, high-clarity B2B SaaS design system for AI LeadFlow, balancing Linear-inspired typographic precision with Attio-grade CRM data density."
---

## Overview

AI LeadFlow is a multi-tenant B2B SaaS platform for lead management, AI prospect qualification, personalized follow-up generation, and human-in-the-loop workflow automation. The interface is built to feel like a mature, dependable enterprise product—quiet, structured, and information-rich without decorative noise.

The visual language combines **Minimalism** and **Corporate / Modern** precision: crisp 1px borders (`#E8EAF0`) replace heavy drop shadows, tabular numerals align financial and scoring metrics, and a restrained cobalt-blue primary accent (`#4263EB`) directs attention solely to primary actions and active navigation states.

### Do's and Don'ts
- **Do** use crisp 1px borders (`#E8EAF0`) on pure white (`#FFFFFF`) cards over the `#F8F9FB` canvas to define hierarchy.
- **Do** apply `tabular-nums` to all AI scores, conversion rates, counts, and timestamps.
- **Do** keep AI qualification and approval interfaces analytical and structured—never conversational chatbot bubbles.
- **Don't** use purple or blue gradient backgrounds, neon accents, glowing effects, glassmorphism, or decorative AI illustrations.
- **Don't** use overly rounded cards (keep card radii at `8px` and control radii at `6px` or `4px`).
- **Don't** use heavy drop shadows or oversized hero statistics.

## Colors

The palette is anchored in cool, low-saturation neutrals so data tables, AI qualification reasoning, and approval editors remain effortless to scan over long sessions.

- **Primary (`#4263EB`):** Reserved for primary CTAs, active navigation indicators, and focused interactive states.
- **Surfaces (`#F8F9FB` & `#FFFFFF`):** A cool off-white application canvas (`main-bg`) paired with pure white (`surface`) cards, sidebar, and table containers.
- **Text (`#17191F` & `#777E8B`):** Deep slate ink for primary content and muted slate for secondary metadata, paired with `#585F6B` (`muted`) where AA body contrast is required.
- **Semantic States:** Restrained `#16A36A` (Success / Hot / Approved), `#E5A000` (Warning / Warm / Pending), and `#DC5252` (Danger / Cold / Failed) with soft tinted containers.

```yaml
colors:
  main-bg: "#F8F9FB"
  sidebar-bg: "#FFFFFF"
  primary-text: "#17191F"
  secondary-text: "#777E8B"
  muted: "#585F6B"
  border-subtle: "#E8EAF0"
  outline: "#E8EAF0"
  outline-variant: "#D0D5E0"
  surface: "#FFFFFF"
  on-surface: "#17191F"
  surface-container-low: "#F8F9FB"
  surface-container: "#F1F3F7"
  primary: "#4263EB"
  on-primary: "#FFFFFF"
  primary-container: "#F0EFFF"
  on-primary-container: "#002388"
  success: "#16A36A"
  on-success: "#282828"
  success-container: "#ECFDF5"
  on-success-container: "#065F46"
  warning: "#E5A000"
  on-warning: "#17191F"
  warning-container: "#FEF9C3"
  on-warning-container: "#854D0E"
  danger: "#DC5252"
  on-danger: "#181818"
  danger-container: "#FFEDEA"
  on-danger-container: "#93000A"
```

## Typography

**Inter** serves as both the `headline` and `body` typeface for its clean geometric proportions, tall x-height, and crisp rendering at small UI sizes (`12px`–`14px`). **Source Code Pro** (`mono`) is used for keyboard shortcut hints, webhook/API identifiers, and execution IDs. Headings stay restrained (`20px`–`24px`, weight `600`) rather than oversized.

```yaml
typography:
  headline-lg:
    fontFamily: "Inter"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.3px
  headline-sm:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.2px
  title-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.1px
  title-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.4px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop-first responsive shell targeting `1440 × 900`: a fixed `240px` left sidebar (`#FFFFFF`) paired with a `56px` sticky top header bar and a fluid main content workspace (`#F8F9FB`) with `24px` outer padding and `16px`–`24px` grid gutters on a strict `4px` / `8px` base grid. Below `1024px`, the sidebar collapses behind a header toggle and multi-column grids stack cleanly.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy relies on **Low-contrast outlines** and subtle tonal contrast rather than shadows. Cards and tables sit on `#FFFFFF` separated from the `#F8F9FB` canvas by `1px solid #E8EAF0`. Floating menus and modals use a crisp `1px` border with a minimal, neutral ambient shadow (`0 4px 12px rgba(23, 25, 31, 0.06)`).

## Shapes

Controlled, functional radii keep the interface crisp and software-native. Cards and panels use `8px` (`DEFAULT`), interactive controls (buttons, inputs, sidebar items) use `6px` (`sm`), and compact badges/tags use `4px` (`xs`) or `9999px` (`full`) only for status pills and avatars.

```yaml
rounded:
  xs: 4px
  sm: 6px
  DEFAULT: 8px
  md: 10px
  lg: 12px
  full: 9999px
```

## Motion & Micro-interaction

Transitions are crisp and immediate (`100ms`–`150ms`), using `ease-out` for hover, focus, and tab switches. Nothing bounces, pulses decoratively, or animates layout geometry.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Direct, analytical, and calm. State facts and next actions plainly without hype ("Lead score 91 — strong buying intent" rather than "Amazing hot lead ready to close!").
- **Capitalisation:** Sentence case for headings, descriptions, table cells, and notifications; concise Title Case or verb-first phrases for primary buttons (`Add Lead`, `Approve & Send`, `Create Automation`).
- **Terminology:** Consistently use *Lead*, *AI Score*, *Qualification*, *Approval Queue*, and *Workflow* across all views.
- **Numbers & Dates:** Format counts with commas (`1,284`), percentages to one decimal (`18.6%`), and dates concisely (`Dec 18, 2026` or `14m ago`) with `tabular-nums`.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
