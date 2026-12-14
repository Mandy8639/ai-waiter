# Design system

AI Waiter should feel like **a premium restaurant experience with a waiter in it**: calm, food-first
and quiet. It shouldn't look like a generic AI SaaS app. This document records the tokens and rules the
frontend uses. The source of truth is `src/app/globals.css`; the shared components live in
`src/components/ui/` and `src/components/customer/`.

**v2 — Riviera Blue & Rose Sand (Dec 13, 2026).** The colour and type system is the Riviera package
adopted by the founder on Dec 13, 2026 (tokens: `riviera-design-system/tokens.json` in the audit
archive; the end-state spec amendment governs). DM Sans is the UI face, Bodoni Moda is editorial
only, IBM Plex Mono carries numbers and the kitchen-ticket motif.

## Principles

1. **Food first, chrome last.** A dish name must always be the strongest thing on its card. UI
   furniture (borders, badges, icons) stays one step quieter than content.
2. **The waiter is a capability, not a widget.** The AI is introduced in words ("Ask the waiter"),
   gets its own accent colour, and its answers link back to real dishes.
3. **Trust is visible.** Allergens are stated "as listed by the restaurant", never implied safe.
   Nothing on screen is invented: no fake popularity, ratings or metrics.
4. **One thing first.** Every screen answers: what should I notice first, second, and what do I do?
5. **Restraint.** No gradients, glass, glows or giant shadows. Premium comes from spacing,
   typography and consistency.

## Colour

All colours are semantic tokens, defined on `:root` (light) and `.dark` in `globals.css`.
Components never use raw palette colours like `green-700`. Values are the Riviera hex tokens.

| Token                              | Role                                                             | Light                             |
| ---------------------------------- | ---------------------------------------------------------------- | --------------------------------- |
| `background` / `foreground`        | Page and body text: Linen and Deep Ink                           | `#F7F5F0` / `#233039`             |
| `card`                             | Raised surfaces (Porcelain)                                      | `#FEFDFB`                         |
| `muted` / `muted-foreground`       | Quiet fills and secondary text                                   | `#EFEEE8` / `#5F6C75`             |
| `primary` / `primary-foreground`   | Riviera Blue: the brand and the main action (hover `#1D384A`)    | `#27465B` / `#FEFDFB`             |
| `secondary`                        | Coastal Mist: selections, chips, chart support                   | `#B8CDD7` (text `#27465B`)        |
| `accent`                           | Rose Sand: a HIGHLIGHT only, always with dark text, never white  | `#E8C4B8` (text `#27465B`)        |
| `success` (+ `-foreground`)        | Vegetarian/vegan, "paid", "ready"                                | `#38634D`                         |
| `warning` (+ `-foreground`)        | Needs attention: pending bookings, unconfirmed data              | `#805520`                         |
| `info` (+ `-foreground`)           | Neutral information                                              | `#365B73`                         |
| `destructive`                      | Errors and irreversible actions only (not allergens)             | `#A1303D`                         |
| `spice`                            | Spice indicator                                                  | `#805520`                         |
| `ai` / `ai-soft` / `ai-foreground` | The waiter's identity: info blue, its bubble fill and text       | `#365B73` / `#E4EEF3` / `#27465B` |
| `border` / `input`                 | Decorative borders / control borders (controls use the stronger) | `#DEDCD5` / `#78868E`             |
| `sidebar`                          | Riviera Blue with Porcelain text; Rose Sand is the active accent | `#27465B` / `#FEFDFB`             |

Riviera rules (binding): Rose Sand never carries white text. Statuses use explicit text plus
colour, never colour alone. `success`/`destructive` are semantic only, never decoration.
No gradients anywhere.

Allergens use **`warning` tones, not `destructive`**. "Contains milk" is information a diner needs to
see, not an error. The word "Contains" carries the meaning (WCAG 1.4.1).

Dark-mode tokens are defined (derived from the Riviera hues) but not applied anywhere. Turning
dark mode on is a product decision, not something this pass does silently.

### Dashboard shell (Phase 3, Riviera brief Amendment 2)

- Sidebar: Riviera Blue. Inactive items Porcelain at 75%, icons Coastal
  Mist (`--color-secondary`), group headings Porcelain at 55%. The
  ACTIVE item is Rose Sand (`--sidebar-primary`) with Riviera Blue
  text — never the dark-blue hover surface; its hover deepens to
  `--color-accent-hover` (#DEB4A6).
- Status pills are the deep tone on its pale tint, never opacity
  fakes: `--color-success-bg` #E4EEE5, `--color-warning-bg` #F8EBD7,
  `--color-danger-bg` #F8E4E4, `--color-info-bg` #E4EEF3. Solid danger
  actions hover to `--color-destructive-hover` #81232E. With these six
  tokens the full 22-colour Riviera palette is in the token system.
- Overview composition: greeting heading, one Coastal Mist stat card,
  and the incomplete setup checklist is the Rose Sand featured card.

## Typography

DM Sans throughout for UI; Bodoni Moda (500/600) for editorial headlines only (marketing and
restaurant names — never UI or data); IBM Plex Mono for prices, times, quantities, order numbers
and ticket text. Roles are Tailwind utilities defined with `@utility` in `globals.css`, so every
screen uses the same scale.

| Utility         | Use                                           | Size / line-height           | Weight | Tracking        |
| --------------- | --------------------------------------------- | ---------------------------- | ------ | --------------- |
| `type-display`  | Restaurant name in the hero, landing headline | 2rem / 1.1 (2.5rem on `sm+`) | 650    | -0.03em         |
| `type-title`    | Page title (h1)                               | 1.5rem / 1.2                 | 600    | -0.025em        |
| `type-heading`  | Section heading (h2)                          | 1.125rem / 1.3               | 600    | -0.015em        |
| `type-dish`     | Dish name on cards (h3)                       | 1rem / 1.3                   | 600    | -0.01em         |
| `type-body`     | Paragraphs, chat                              | 0.9375rem / 1.55             | 400    | 0               |
| `type-body-sm`  | Descriptions, secondary text                  | 0.875rem / 1.5               | 400    | 0               |
| `type-caption`  | Metadata, helper text                         | 0.8125rem / 1.4              | 400    | 0               |
| `type-label`    | Form labels, chip text                        | 0.8125rem / 1.3              | 500    | 0.005em         |
| `type-overline` | Small section eyebrows                        | 0.6875rem / 1.2, uppercase   | 600    | 0.08em          |
| `type-price`    | Every price                                   | inherits size                | 600    | tabular numbers |

Rules:

- A dish name is always `type-dish` or larger, and its description is always `type-body-sm`
  `muted-foreground`, so the two never compete.
- Prices are always right-aligned or trailing, `type-price` with tabular numbers, and formatted in
  **the restaurant's currency** via `formatPrice()` (`src/lib/format/price.ts`), never a
  hard-coded USD.

## Spacing and layout

- A 4 px base. The rhythm steps are **4, 8, 12, 16, 24, 32, 48**.
- Page gutter: 16 px on phones, 24 px from `sm`.
- Within a card: 12–16 px. Between cards: 12 px. Between page sections: 24–32 px.
- Diner pages are a single, phone-first column up to `max-w-2xl`. The menu grid becomes two columns
  from `md`.
- Dashboard: a 248 px sidebar from `lg`, content capped at `max-w-6xl`.

## Radius

`--radius: 1rem` (16 px) is the base (Riviera ladder: 6 / 10 / 16 / pill).

| Surface            | Radius               |
| ------------------ | -------------------- |
| Inputs and buttons | `rounded-lg` (10 px) |
| Cards and sheets   | `rounded-xl` (16 px) |
| Chips and pills    | `rounded-full`       |
| Dish thumbnails    | `rounded-lg`         |

Nothing goes beyond `rounded-2xl`.

## Elevation

| Token          | Use                                                                               |
| -------------- | --------------------------------------------------------------------------------- |
| `shadow-card`  | Resting cards: hairline plus a 1 px soft shadow. Mostly the border does the work. |
| `shadow-float` | Things above the page: the bottom dock, sheets, popovers                          |

There are no other shadows.

## Motion

| Token             | Value                            | Use                          |
| ----------------- | -------------------------------- | ---------------------------- |
| `--ease-out`      | `cubic-bezier(0.23, 1, 0.32, 1)` | Everything entering          |
| `--ease-out-soft` | `cubic-bezier(0.2, 0, 0, 1)`     | Legacy component transitions |
| fast              | 150 ms                           | Hover, press, chip toggle    |
| base              | 220 ms                           | Cards, reply arrival         |
| slow              | 320 ms                           | Sheets, marketing reveals    |

- Chat replies fade and rise 4 px as they arrive. Sheets slide from the bottom on phones.
- The add-to-cart confirmation: on a successful add the submit button turns Rose Sand with a
  check and "Added to your order" for ~1.2 s (150 ms colour transition), the dock's count badge
  pulses once (220 ms), and the cart total rolls to its new value on the odometer. All three run
  concurrently off the cart mutation, never the click alone; reduced motion makes them instant.
- The dish photo morph: tapping a menu card sends its photo travelling into the dish page
  (React `<ViewTransition>`, 320 ms on `--ease-out`, `dish-photo-<id>` names passed only by the
  menu card and the dish page — a name must be unique on the page). No photo, no morph; browsers
  without the API navigate plainly; reduced motion is instant.
- Dialogs and sheets: centred dialogs (including alert dialogs) open at 220 ms on `--ease-out`
  and close at 150 ms; sheets and the dashboard drawer open at 320 ms on `--ease-drawer`
  (cubic-bezier(0.32, 0.72, 0, 1)) and close at 220 ms; backdrops fade 220 ms in, 150 ms out.
  Exits run at roughly two-thirds of the entrance, per the motion rules above.
- `prefers-reduced-motion: reduce` collapses all animations and transitions to near-instant
  (global rule in `globals.css`), and every decorative animation also uses `motion-safe:`.

### Kitchen (Phase 4)

- Tickets read at distance: order number 18px semibold, item lines
  18px, modifiers and special requests 14px (requests semibold — they
  change how a dish is made), table label 16px, card padding 16px.
- Colour moves only with time, on the elapsed pill: quiet under 8
  minutes, warning tone on its tint from 8 minutes, danger tone on
  its tint once the order is late by the restaurant's own
  `kitchen_delay_minutes` rule. The words stay on the pill either way.
- Bump targets: the primary status action and the station-done
  button are at least 64px tall.
- Open items (flagged, not built): a dark KDS theme and an allergen
  band. Allergen data does not currently reach the kitchen feed at
  all — the allergy hold lives in the guest waiter — so the band
  needs a data change first, not a styling change.

## The Chef

Where `CHEF_RESTAURANTS` lists a restaurant (or is `*`), the AI waiter appears as **the Chef**: a
small illustrated character, titled "Chef · AI menu guide". It's the face of the guidance layer and
nothing else. The restaurant stays the brand, the food stays the thing being sold, and every fact
still comes from the menu data.

- **Where it appears:**
  - the "Not sure what to order?" card (Curious, about 56px) and the bottom dock (neutral face,
    28px), both with "Ask the Chef";
  - the chat header (neutral, 40px);
  - one moment at a time inside the chat, chosen by `chefMoment()` in `src/lib/chef/core.ts`:
    - welcome: Hello, with one wave;
    - waiting: Thinking, with a slow sway while a reply is on its way;
    - the newest dish cards: Found it, with one nod per dish added;
    - an error, or a reply the waiter couldn't answer (one of its fixed fallbacks): Oops.
- **Never on** the restaurant header or hero, dish cards, allergen notes, money flows,
  "Call a waiter", low-rating feedback, or anything staff-facing. There's no face on every reply.
- **Safety beats delight.** If the diner asked about allergens or any diet (vegetarian and vegan included)
  (`isSafetyQuestion()`, decided on the server), or the question is unknown, the cards get the
  neutral Chef and no nod.
- **It never speaks for the results.** The line above the cards states only what's known
  ("2 dishes from the menu"). The words are the AI's own reply.
- **Always decorative** (`aria-hidden`, empty alt). Motions are defined only for people who haven't
  asked for reduced motion (`tests/unit/chef-motion-css.test.ts`).
- **Art is a placeholder:** one WebP per pose in `public/chef/` (7–8 KB each), as a plain `<img>`: `next/image` would add about 7 KB of JavaScript to every diner page. It will
  be replaced by layered vector art.

## Components

| Component                      | File                               | Notes                                                                      |
| ------------------------------ | ---------------------------------- | -------------------------------------------------------------------------- |
| `Button`                       | `ui/button.tsx`                    | `lg` is now 44 px tall for diner CTAs                                      |
| `FilterChip`                   | `customer/filter-chip.tsx`         | A link chip with `aria-current` / `aria-pressed` semantics                 |
| `DietBadges`                   | `customer/diet-badges.tsx`         | Veg / vegan / spicy from menu flags only                                   |
| `AllergenNote`                 | `customer/allergen-note.tsx`       | Warning-toned "Contains …, as listed by the restaurant"                    |
| `MenuItemCard`                 | `customer/menu-item-card.tsx`      | Text-first row; the photo slot appears only when a photo exists            |
| `RestaurantHero`               | `customer/restaurant-hero.tsx`     | Name, description, logo/cover when present; nothing invented               |
| `AskWaiterCard`                | `customer/ask-waiter-card.tsx`     | Introduces the AI with real starter prompts                                |
| `DinerDock`                    | `customer/diner-dock.tsx`          | Sticky bottom bar: "Ask the waiter" + cart summary                         |
| `ChatMessage` / `ChatMarkdown` | `customer/chat-markdown.tsx`       | Safe markdown subset rendered as React elements (no HTML injection)        |
| `RecommendationCard`           | `customer/recommendation-card.tsx` | Dish card from structured data returned by the server                      |
| `EmptyState`                   | `ui/empty-state.tsx`               | Title + reason + action, used by diner and dashboard                       |
| `StatCard`, setup checklist    | `app/dashboard/page.tsx`           | Overview building blocks; real data only (`src/lib/dashboard/overview.ts`) |
| `MobileNav`                    | `dashboard/mobile-nav.tsx`         | Base UI drawer for the dashboard nav below `lg`                            |
| `DialogSheetContent`           | `ui/dialog.tsx`                    | Bottom sheet on phones, corner panel from `sm` (the waiter)                |

## Brand mark

The Tableside logo (the Riviera dining mark, Dec 2026) lives in `public/brand/` as transparent PNGs
prepared from the master artwork in `brand-source/`, and renders through
`src/components/brand/tableside-logo.tsx`. Horizontal lockup for navigation (marketing header and
footer, the guest "Powered by" sign-off), stacked on login, the icon alone in the dashboard sidebar
and the kitchen header. The dark variant's Porcelain wordmark is its own artwork — never a CSS
filter, never the master PNG pasted onto the blue sidebar. The favicon, Apple touch icon and PWA
icons are full-bleed crops of the icon. On guest surfaces the restaurant's own name and logo always
lead; Tableside only signs the foot of the page.

## Iconography

`lucide-react` only, at 16 px (inline) or 20 px (standalone), stroke 2. Icons support a label; they
never replace one. Every icon-only button has an `aria-label`.

## Copy

Warm, brief and specific, like a good host. No "AI-powered", no "revolutionary", no exclamation
marks, no "the future of". Tell people what happens and what to do next ("Add your first dish to
start your menu").

Progress text must be true. The chat only knows that a request is in flight, not which tool is
running, so it says "Your waiter is thinking…" and later "Still working on it…". It never says
"Checking the menu…" unless the server actually reports that stage.
