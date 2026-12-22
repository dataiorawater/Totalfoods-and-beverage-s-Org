# DESIGN.md — TOTAL Solution Design System (Stripe + Linear Hybrid)

> Portable design system specification for **TOTAL Solution** (Enterprise Sales, Billing, Logistics, Fleet & Online Customer Operations Platform).
> Aesthetic direction: **Stripe + Linear Hybrid** preserving the brand's **Executive Navy (`#12376A`)** & **Warm Amber Gold (`#C98A2E`)** identity.

---

## 1. Visual Theme & Atmosphere

- **Core Aesthetic**: Crisp, high-clarity enterprise operations interface combining **Stripe's trustworthy light surfaces, clear visual hierarchy, and precision micro-shadows** with **Linear's compact table density, hairline dividers, and fast keyboard-friendly workflows**.
- **Field + Office Dual-Context**: High contrast for outdoor mobile visibility (sales reps & delivery drivers) paired with dense, scannable data grids for back-office desktop operators.
- **Brand Preservation**: Executive Navy (`#12376A`) anchors the persistent navigation shell, Action Navy (`#1D5297`) drives primary interactive actions, and Warm Amber Gold (`#C98A2E`) marks active focus & brand accents with strict restraint.

---

## 2. Color Palette & Roles (60-30-10 Discipline)

### Light Mode (Default — Outdoor & Office Optimal)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--app-bg-secondary` | `#F6F8FB` | Dominant cool-alabaster workspace canvas (60%) |
| `--app-bg-primary` | `#FFFFFF` | Primary card, table, and modal surface (30%) |
| `--app-surface-subtle` | `#F8FAFC` | Table headers, secondary panels, subtle row stripes |
| `--app-surface-muted` | `#EEF2F7` | Segmented control tracks, subtle hover fills |
| `--app-border-hairline` | `#E2E8F0` | Standard 1px crisp structural border |
| `--app-border-strong` | `#CBD5E1` | Input borders, interactive hover borders |
| `--app-text-primary` | `#0F2747` | Primary headings & data values (WCAG AAA) |
| `--app-text-secondary` | `#475569` | Body labels & secondary metadata (WCAG AA) |
| `--app-text-muted` | `#64748B` | Captions, timestamps, helper text |
| `--app-brand-navy` | `#12376A` | Sidebar chrome & brand authority surface |
| `--app-accent-primary` | `#1D5297` | Primary CTA buttons, focus rings, active links (10%) |
| `--app-accent-hover` | `#12376A` | Primary CTA hover / active press state |
| `--app-accent-gold` | `#C98A2E` | Active nav rail indicator & brand highlight |

### Executive Night Mode (`html.theme-dark`)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--app-bg-secondary` | `#081426` | Deep night-navy workspace canvas |
| `--app-bg-primary` | `#0F213B` | Card, table, and modal container surface |
| `--app-surface-subtle` | `#132744` | Table headers & recessed panels |
| `--app-border-hairline` | `#1E3658` | Crisp 1px dark hairline border |
| `--app-text-primary` | `#F1F5F9` | High-legibility optical white text |
| `--app-accent-primary` | `#2A69B8` | Elevated contrast action blue |
| `--app-accent-gold` | `#D99B3E` | Luminous gold accent on dark chrome |

### Semantic Status Colors (Always Paired with Text Label or Icon)
- **Success / Completed**: Text `#15803D`, Surface `#ECFDF5`, Border `#A7F3D0` (Dark text `#6EE7B7`)
- **Warning / Pending**: Text `#B45309`, Surface `#FFFBEB`, Border `#FDE68A` (Dark text `#FCD34D`)
- **Danger / Urgent / Destructive**: Text `#BE123C`, Surface `#FFF1F2`, Border `#FECDD3` (Dark text `#FDA4AF`)
- **Info / In Progress**: Text `#1D5297`, Surface `#EFF6FF`, Border `#BFDBFE` (Dark text `#7BB5F8`)

---

## 3. Typography & Tabular Discipline

- **Display & UI Sans**: `Prompt` (weights 400, 500, 600, 700) — clean Thai geometric clarity for headings, navigation, buttons, and KPI figures.
- **Dense Body Sans**: `Sarabun` (weights 400, 500, 600) — fallback & long-form readability for notes and addresses.
- **Data & Code Monospace**: `IBM Plex Mono` (weights 400, 500, 600) — order numbers, case IDs, timestamps, vehicle plates, and financial figures.
- **Mandatory Tabular Numerals**: All `<table>`, `<th>`, `<td>`, KPI counters, currency amounts, and dates enforce `font-variant-numeric: tabular-nums` so numeric columns align vertically with zero jitter.
- **Type Scale**:
  - Page / Header Title: `15px–18px`, `font-semibold` (`600`), tight tracking (`-0.015em`).
  - Section Title: `14px–16px`, `font-semibold` (`600`).
  - Table Cell / Form Control: `12.5px–13.5px`, `font-normal` / `font-medium`.
  - Metadata & Timestamps: `11px–12px`, muted slate, unboxed inline text separated by `·`.

---

## 4. Layout & Workspace Architecture

- **Desktop Left Sidebar (`>= 1024px`)**: Fixed/sticky Executive Navy rail (`240px` at `lg`, `252px` at `xl`, `76px` collapsed), tracked dynamically via `--app-sidebar-width` (`z-[4000]`) so workspace popups never overlap navigation.
- **Top Workspace Header**: Crisp single-row sticky bar (`h-14` mobile / `h-14 sm:h-[58px]` desktop) with active menu context on the left and essential utilities (Install PWA, Screen Capture, Notifications, User Profile) on the right.
- **Responsive Content Canvas**: Full-width flexible workspace (`main { min-width: 0; width: 100%; }`) with comfortable outer padding (`px-3.5 sm:px-6 lg:px-7 py-4 sm:py-6`) and safe-area insets on mobile.

---

## 5. Component Specifications

### Cards & Surfaces (Stripe Precision)
- Pure white `#FFFFFF` surface, `border: 1px solid var(--app-border-hairline)`, subtle two-layer micro-shadow (`0 1px 2px rgba(15, 39, 71, 0.04), 0 4px 12px -4px rgba(15, 39, 71, 0.06)`), radius `12px–16px` (`rounded-xl` / `rounded-2xl`).
- **Single-Elevation Rule**: Never stack bordered cards inside bordered cards; separate internal sections using hairline `1px` dividers (`border-slate-200/80`) and clean whitespace.

### Data Tables (Linear Density)
- Sticky table headers (`bg-slate-50/95` with 1px bottom hairline `#E2E8F0`), compact comfortable row height (`38px–44px`), subtle row hover (`bg-blue-50/35` light / `bg-[#162E50]` dark), right-aligned numeric/currency columns with `tabular-nums`, left-aligned text columns.

### Buttons & Interactive Controls
- **Primary Button**: Solid `#1D5297` (`hover:bg-[#12376A]`), white text, subtle elevation shadow, `rounded-xl`, `whitespace-nowrap`, `150ms` transition.
- **Secondary / Ghost Button**: `#FFFFFF` surface, `1px solid #CBD5E1`, `#1E293B` text, `hover:bg-slate-50 hover:border-slate-300`.
- **Segmented Filter Bar**: Compact recessed track (`bg-slate-100/90 p-1 rounded-xl`) with elevated white active tab (`bg-white text-slate-900 shadow-2xs`).
- **Inputs & Selects**: Crisp `1px` border (`#CBD5E1`), subtle focus halo (`box-shadow: 0 0 0 3px rgba(29, 82, 151, 0.14)` + `border-color: #1D5297`), never overflowing narrow phone viewports (`max-width: 100%; min-width: 0`).

### Popups, Modals & Save Confirmation Standard
- **Positioning**:
  - Desktop (`>= 1024px`): Strictly centered inside the right workspace (`left: var(--app-sidebar-width)`, `width: calc(100vw - var(--app-sidebar-width))`) — sidebar remains 100% uncovered and clickable; clicking any sidebar tab auto-closes open popups.
  - Mobile (`< 1024px`): Strictly centered vertically & horizontally (never pinned as bottom sheets) with `0.75rem` safe margins.
- **Content-Fit Sizing**: Compact dialogs (`ConfirmModal`, `SaveSuccessModal`, delete/move dialogs) use `w-fit min-w-[min(100%,300px)] max-w-[min(100%,460px)]` so popups hug content naturally with zero text truncation (`break-words`, `whitespace-nowrap` on action buttons).
- **Transaction Confirmation (`SaveSuccessModal`)**: Every data save operation displays a standardized centered confirmation popup showing the action status, detail summary, and exact Thai timestamp.

---

## 6. Design Guardrails (Do's & Don'ts)

### Do
- Keep primary canvas cool and clean (`#F6F8FB`) so pure white cards and Navy/Gold brand elements stand out clearly.
- Pair every status color with clear Thai text or an icon.
- Use `tabular-nums` and `IBM Plex Mono` for currency, counts, order numbers, case numbers, and dates.
- Keep routine UI feedback under `180ms` using `cubic-bezier(0.16, 1, 0.3, 1)`.
- Maintain `>= 40px` desktop / `>= 44px` mobile touch targets for field usability.

### Don't
- Do not use heavy drop shadows, neon gradients, or thick `border-l-4` callout bars.
- Do not wrap static metadata (dates, IDs, counts) in excessive pill capsules when clean inline text with `·` separators reads faster.
- Do not add decorative pulsing status dots or fake telemetry badges.
- Do not truncate Thai modal headings or button labels with `...`.
- Do not allow any overlay (including Lightboxes and Screen Capture preview) to overlap the left Sidebar on desktop.
