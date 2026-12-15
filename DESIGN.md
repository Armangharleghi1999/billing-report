---
name: Pots
description: A personal budget in monthly pots, printed like a banknote.
colors:
  paper: "#f4eee0"
  paper-deep: "#ebe3d0"
  paper-card: "#fbf7ee"
  intaglio-violet: "#2e2744"
  violet-ink: "#efe8d8"
  violet-mist: "#bdb3d6"
  violet-raised: "#453b66"
  ink: "#221d2e"
  ink-soft: "#4d4659"
  ink-faint: "#645d6e"
  hairline: "#d6ccb6"
  hairline-soft: "#e4dcc9"
  selected-paper: "#ece2cc"
  over-crimson: "#b0123b"
  in-teal: "#13735c"
  link-violet: "#3b2f86"
  pot-1-violet: "#5b3d8a"
  pot-2-teal: "#1f6680"
  pot-3-rust: "#a4501c"
  pot-4-olive: "#7a6a12"
  pot-5-slate: "#4f5a6e"
  uv-paper: "#0d0b14"
  uv-ink: "#ece8f7"
  uv-act: "#b991ff"
  uv-over: "#ff5582"
  uv-in: "#52f5b0"
typography:
  page-title:
    fontFamily: "Bodoni Moda Variable, Bodoni Moda, Didot, serif"
    fontSize: "36px"
    fontWeight: 500
    lineHeight: 1.05
    fontVariation: "'opsz' 11"
  figure:
    fontFamily: "Bodoni Moda Variable, Bodoni Moda, Didot, serif"
    fontSize: "36px"
    fontWeight: 600
    lineHeight: 1.1
    fontVariation: "'opsz' 11"
  panel-title:
    fontFamily: "Bodoni Moda Variable, Bodoni Moda, Didot, serif"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: 1.2
    fontVariation: "'opsz' 11"
  body:
    fontFamily: "Instrument Sans Variable, Instrument Sans, system-ui, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "'tnum', 'lnum'"
  label:
    fontFamily: "Instrument Sans Variable, Instrument Sans, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    letterSpacing: "0.12em"
  micro:
    fontFamily: "Instrument Sans Variable, Instrument Sans, system-ui, sans-serif"
    fontSize: "10.5px"
    fontWeight: 600
    letterSpacing: "0.14em"
rounded:
  r: "3px"
  dialog: "4px"
  pill: "99px"
spacing:
  page-x: "40px"
  page-x-phone: "16px"
  panel-x: "18px"
  panel-y: "16px"
  grid-gap: "16px"
components:
  button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "0 15px"
    height: "38px"
  button-primary:
    backgroundColor: "{colors.intaglio-violet}"
    textColor: "{colors.paper}"
    rounded: "{rounded.r}"
    padding: "0 15px"
    height: "38px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.pill}"
    padding: "4px 12px"
  chip-on:
    backgroundColor: "{colors.intaglio-violet}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    padding: "4px 12px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "0 11px"
    height: "38px"
  panel:
    backgroundColor: "{colors.paper}"
    padding: "16px 18px"
  sidebar:
    backgroundColor: "{colors.intaglio-violet}"
    textColor: "{colors.violet-ink}"
    width: "248px"
  status-over:
    backgroundColor: "{colors.over-crimson}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
---

# Design System: Pots

## Overview

**Creative North Star: "Banknote"**

Pots is printed, not rendered. Every screen is a sheet of cream security paper engraved in intaglio violet: hairline rules instead of shadows, guilloche bands behind page titles, each pot set out as a small note with its own serial number and ink. Money gets the gravity of a banknote: figures are set in Bodoni Moda at its small optical size, sturdy enough to read at a glance, while everything you read and press is in Instrument Sans.

The system is simple on purpose, because the budgeting it supports is simple. One palette, used the same way everywhere. Bars show progress and pies show composition, never the other way round. No sentence repeats what a figure, bar or label on the same screen already says. Night mode is the same banknote under UV light: the same roles, with the inks glowing on near-black.

The look rejects the generic fintech dashboard: no gradients, no glassy cards, no drop shadows on resting surfaces, no rounded-everything, and no confetti greens and reds beyond the two status roles.

**Key Characteristics:**
- Cream paper, violet intaglio, five pot inks; crimson only for over, teal only for in and saved.
- Bodoni Moda figures (opsz 11, weight 600) with Instrument Sans for the interface; minus and plus signs set in the sans.
- Hairline borders and tonal paper steps instead of elevation.
- The engraved bar for a pot's progress; the month rosette appears once, on Pots.
- Three platforms with one look: web on a desktop, web on a phone, and the native iPhone app with widgets.

## Colors

A printed palette: one violet ink on warm paper, five pot inks, and two status colours that mean exactly one thing each.

### Primary
- **Intaglio Violet** (#2e2744): the sidebar, the phone's top bar, primary buttons, chosen chips and segments. Night: #b991ff for actions, #08070d for the sidebar.
- **Link Violet** (#3b2f86): links and focus rings. Night: #c3a6ff.

### Pot inks
- **Pot 1 Violet** (#5b3d8a), **Pot 2 Teal** (#1f6680), **Pot 3 Rust** (#a4501c), **Pot 4 Olive** (#7a6a12), **Pot 5 Slate** (#4f5a6e). Night: #b991ff, #5ec9ff, #ffa24d, #dcf25c, #c9cfe4.
- A pot's ink follows its place in the order the user drags the pots into, so the same pot has the same ink on every screen, the iPhone and the widget.

### Status
- **Over Crimson** (#b0123b, night #ff5582): over budget, and negative money. Nothing else is crimson.
- **In Teal** (#13735c, night #52f5b0): money in and money saved. Nothing else is teal.

### Neutral
- **Paper** (#f4eee0): the page and panels. **Paper Card** (#fbf7ee): iPhone list cells. **Paper Deep** (#ebe3d0): drop zones and code. **Selected Paper** (#ece2cc): the selected and hovered row.
- **Ink** (#221d2e): text and figures. **Ink Soft** (#4d4659): secondary text. **Ink Faint** (#645d6e): labels, meta and axes, which pass 4.5:1 on every paper.
- **Hairline** (#d6ccb6) and **Hairline Soft** (#e4dcc9): every border and rule.

### Named Rules
**The One Meaning Rule.** Crimson means over and teal means in. A colour that means something is never used for decoration.

**The Repeat Rule.** Past the fifth pot the inks repeat, and the repeat is always marked: a dashed outline on the key, and a lighter block with a dashed edge in stacked bars.

## Typography

**Display font:** Bodoni Moda (variable, opsz 11), falling back to Didot and serif. It's used for page titles, panel titles, pot names and every figure.
**Interface font:** Instrument Sans (variable), falling back to system-ui. It's used for everything read and pressed, with tabular lining numbers throughout.
**iPhone and widgets:** New York (`design: .serif`) for titles, pot names and figures, and SF Pro for the interface, so Dynamic Type works for free.

### Hierarchy
- **Page title** (Bodoni 500, 36px, line-height 1.05): one per page, on the guilloche band.
- **Figure** (Bodoni 600, 36px on pot notes, 52pt on the iPhone's pot detail): the answer to "what's left?".
- **Panel title** (Bodoni 500, 20px): every panel header and dialog title.
- **Body** (Instrument Sans 400, 14.5px, 15px on a phone, line-height 1.45).
- **Label** (Instrument Sans 600, 11px, tracking 0.12em, uppercase, Ink Faint): table heads and field labels.
- **Micro** (Instrument Sans 600, 10.5px, tracking 0.14em, uppercase): sidebar groups and the rosette's "Left of".

### Named Rules
**The Sturdy Figure Rule.** Figures use Bodoni at opsz 11 and weight 600; nothing at a display optical size, where Bodoni turns to hairlines. Minus and plus signs are set in Instrument Sans 600 (`.mn`).

## Layout

- **Desktop:** a 248px violet sidebar (sticky, full height) beside the content. The page header holds the title, subtitle and actions on a guilloche band. Content padding is 24px top and 40px either side.
- **Pots:** the rosette (300px) beside the overview, then pot notes in an auto-fill grid (at least 196px each, 16px gap).
- **Two columns** for working pages: the main table on the left and its editor or summary panel on the right (Labelling › Rules, Merchants, Budgeting, Setup).
- **Phone (700px and under):** the sidebar becomes a violet top bar with a full-height menu, tables become card lists, and dialogs become bottom sheets. Controls grow to 44px, and on touch screens every small text control has an invisible 44px hit area.
- **Rhythm:** 16px between panels; panel padding 16px by 18px; table cells 11px by 14px.

## Elevation & Depth

Flat, layered by tone and line. Resting surfaces have no shadow: panels are paper with a hairline border, and pot notes are a double frame (an Ink Faint outer line, a hairline inner line, 4px apart).

**Shadow Vocabulary**
- **Pop** (`0 14px 34px rgba(0,0,0,.18)`, night `0 14px 40px rgba(0,0,0,.7)`): only for things that float above the page, such as dialogs, sheets, popovers and toasts, over a scrim (`rgba(13,11,20,.42)`).

**The Paper Rule.** If it isn't floating, it has no shadow.

## Shapes

Nearly square: a 3px radius on buttons, fields and segments, and 4px on dialogs. Pills (99px) only for chips, tags, status stamps and the To review badge. Pot keys are 13px circles. Guilloche bands and the rosette are drawn from sine waves; the engraved bar is drawn as wavy lines clipped to the spent length.

## Components

### Buttons
Engraved outline by default: 38px tall (44px on a phone), a 1px Ink Soft border, Instrument Sans 600 at 14px. **Primary** fills with Intaglio Violet (`act`) on paper text. **Ghost** has no border. **Danger** is crimson text and border. Hover fills with Selected Paper (primary brightens instead); disabled is 45% opacity.

### Chips and segments
Filter chips are hairline pills (13px) that fill violet when on. Segmented controls (`.seg`) sit in an Ink Faint frame with 3px padding; the chosen segment fills violet.

### Pot note (signature)
Each pot is a small banknote: a double frame, a guilloche band in the pot's ink with the serial number (01, 02…), the pot name in Bodoni, what's left as the figure, "left of £x", the engraved bar, a status stamp, and one line for pending or paid back. Over budget turns the outer frame crimson. Hold and drag to reorder: a grip appears on hover, the keyboard works too, and moves are announced.

### Engraved bar (signature)
Spent is engraved (wavy lines in the pot's ink), pending is hatched, and what's left is blank. A crimson segment shows anything past the budget, and a small notch marks today. Upfront payments sit before the notch, so pace is judged on the rest. It draws in over 320ms, and appears at once with Reduce Motion.

### Month rosette (signature)
Pots only: what's left this month in the centre, the spent share as a ring of rosette waves drawn in over 600ms, and a notch for today.

### Status stamps
**On pace:** a thin Ink Faint pill. **Ahead of the month:** a double-ruled ink pill. **Over budget:** a solid crimson pill. A **Live** or **Connected** stamp is a teal outlined pill with a tick.

### Inputs
38px (44px and 16px text on a phone), a 1px Ink Faint border, paper background. Focus gives a 2px link-violet outline. Invalid turns the border crimson. Money fields carry a £ prefix; percentage fields a % suffix.

### Tables
Ruled, not boxed: uppercase label heads over an Ink Faint rule, hairline rows, and Selected Paper for hover and selection. On a phone they become card lists.

### Navigation
A violet sidebar with groups **Live pots** (Pots, To review with a badge, Setup & accounts) and **History** (Dashboard, Upload, Transactions, Budgeting, Labelling, Settings). The current page sits on a raised violet (#453b66). On the iPhone: a tab bar with Pots, To review (with a badge) and Settings.

### Dialogs and sheets
Paper with an Ink Faint border and the Pop shadow, with a sticky header and footer. They stack, and only the top one answers Escape. On a phone they rise as bottom sheets with a grab handle.

## Do's and Don'ts

### Do:
- **Do** set every figure in Bodoni Moda at opsz 11, weight 600, with the sign in Instrument Sans.
- **Do** give each pot its ink by its place in the user's order (`var(--p1)` to `var(--p5)`), and mark repeats past the fifth with a dashed outline.
- **Do** use bars for progress and pies only for composition (Budgeting's planned against actual).
- **Do** keep crimson (#b0123b) for over and teal (#13735c) for in and saved, and nothing else.
- **Do** keep the words: Pots, In, Out, Left, Saved, Over budget, Ahead of the month, On pace, To review, Asked every time, Apple Pay tap, Pending.
- **Do** honour Reduce Motion: bars (320ms) and the rosette (600ms) appear at once.

### Don't:
- **Don't** add shadows to resting surfaces, gradients, or rounded cards larger than 4px.
- **Don't** write a sentence that repeats what a figure, bar or label on the same screen already says.
- **Don't** draw the rosette anywhere but Pots, or use a pie to show a pot's progress.
- **Don't** put real financial data in mocks, tests or screenshots; use synthetic GBP data.
- **Don't** commit Apple's fonts; they stay in the git-ignored `design-packs/.local-fonts/`.
