# Chapter OS design system

How Chapter OS looks, and the rules that keep every screen consistent. The values live in
[globals.css](src/app/globals.css); this file explains them. If the two ever disagree, the CSS is
right and this file needs updating.

**Who it is for:** chapter leaders and members, mostly on phones, often at a meeting, sometimes on
slow mobile data. The interface should feel calm, trustworthy and quick, and stay out of the way.

**Status:** navy and gold are working brand colours until the chapter supplies its official ones.

## Colour

| Token                         | Value                           | Use                                                     |
| ----------------------------- | ------------------------------- | ------------------------------------------------------- |
| `brand-600`                   | `#1f4b94`                       | Main buttons, links, current selection                  |
| `brand-700`                   | `#183c79`                       | Hover on main buttons; text on pale navy                |
| `brand-800` to `brand-950`    | `#12305f`, `#0e2549`, `#0a1a35` | Navigation, login and welcome backgrounds, dialog shade |
| `brand-50` to `brand-300`     | `#eef3fb` to `#8cabdc`          | Hover, selected and information backgrounds             |
| `gold-300`, `gold-500`        | `#e9c877`, `#c9972f`            | The logo and moments of welcome                         |
| `gold-700` on `gold-100`      | `#7d5810` on `#f8ecd0`          | Gold text, the only readable pairing on a light page    |
| `canvas`, `surface`           | `#f4f6fa`, `#ffffff`            | Page background; cards, fields, dialogs                 |
| `ink`, `ink-muted`            | `#141c2b`, `#556074`            | Text; secondary text                                    |
| `line`, `control`             | `#dfe4ec`, `#7f8a9e`            | Dividers and card edges; outlines of things you can use |
| `good`, `warning`, `critical` | `#1b7340`, `#8a5600`, `#b92323` | Status. Each has a `-soft` background and a `-line`     |
| `series-1`, `series-2`        | `#257de0`, `#f47230`            | Charts only                                             |

- Navy means "you can act here" or "you are here". Do not use it as decoration.
- Gold is for the chapter's identity. It is never a button, and never a warning.
- Status colour always comes with a word. Colour alone is not enough.
- Text needs at least 4.5:1 contrast and control outlines 3:1. Every pair above passes.
- In code, use the tokens (`bg-good-soft`), not Tailwind's own colours (`bg-green-50`). The names
  shadcn/ui and ReUI use (`primary`, `muted`, `border` and so on) point to these same tokens.

Light mode only for now. Components support a `.dark` class, but dark colours are not chosen yet.

## Type

One family, **Chapter Sans**: Onest with a cedi sign (₵) added. It covers Twi, Ga and Ewe letters,
so names are never shown in a mismatched fallback font. See
[the font's notes](src/fonts/README.md).

| Role                 | Class                                   | Size                               |
| -------------------- | --------------------------------------- | ---------------------------------- |
| Page title           | `text-2xl font-semibold tracking-tight` | 24px                               |
| Dialog title         | `text-lg font-semibold`                 | 18px                               |
| Card title           | `text-base font-semibold`               | 16px                               |
| Body, tables, labels | `text-sm`                               | 14px                               |
| Text in fields       | set by the component                    | 16px on phones, 14px with a mouse  |
| Small print          | `text-xs`                               | 12px, never for anything essential |

- Sentence case everywhere: titles, buttons, table headings, statuses. No all-capitals labels.
- Use `tabular-nums` for columns of numbers, so digits line up.

## Space, shape and depth

- Spacing follows Tailwind's 4px steps: 6px label to field, 12–16px inside a group, 20–24px between
  sections.
- Corners: 10px for controls (`rounded-lg`), 14px for cards (`rounded-xl`), 20px for dialogs
  (`rounded-2xl`), fully round for statuses.
- `shadow-card` for cards at rest, `shadow-float` for anything above the page. Nothing else.
- Do not put a card inside a card.

## Controls

Import from `@/components/ui`. Do not style a raw `<button>`, `<input>`, `<select>` or `<textarea>`
on a page.

| Need                           | Use                                                              |
| ------------------------------ | ---------------------------------------------------------------- |
| An action                      | `Button`: one `primary` per view; `secondary`, `ghost`, `danger` |
| Text, numbers, dates           | `Input` (a date gets the calendar), `Textarea`, `PasswordInput`  |
| One choice from a list         | `Select`                                                         |
| Switching between views        | `Segmented`                                                      |
| Label, hint and error          | `Field` around the control                                       |
| A status                       | `StatusBadge`, `DuesStatusBadge`, `TicketStatusBadge`            |
| Loading, nothing there, failed | `Skeleton`, `EmptyState`, `ErrorNote`                            |
| A short task over the page     | `Dialog`: a bottom sheet on phones                               |
| The logo                       | `Logo` from `@/components/brand`                                 |

- Controls are 44px tall for a finger and 40px for a mouse. The browser reports which is in use, so
  a tablet gets finger sizes.
- Phones use their own option picker; computers show ours.
- Every control needs hover, keyboard focus, disabled, loading and error states.

New components come from shadcn/ui or ReUI (`pnpm dlx shadcn@latest add <name>` or
`@reui/<name>`, run in `apps/web`). They land in `src/components/ui` and `src/components/reui`.
Match their sizes to this file.

## Motion

100–250ms, and only to show that something changed: a dialog arriving, a menu opening, a button
pressed. No page-load animation. The device's "reduce motion" setting turns it off.

## Words

Plain and direct. Buttons say what they do ("Record payment"). Errors say what happened and what to
do next.

## The logo

`public/icon.svg` is a temporary mark. To use the official logo, replace that file with a square SVG
and increase the version in `public/sw.js`, so returning visitors get the new one.
