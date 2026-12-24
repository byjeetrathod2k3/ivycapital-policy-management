# IVY Capital IBOS — Enterprise Design System

## 1. Design Philosophy
IVY is an enterprise Insurance Business Operating System (CRM, ERP, Policy Administration, Renewals, Claims, and Financial Operations).
Its visual language communicates **enterprise credibility, financial accuracy, operational precision, and calm clarity**:
- **Restrained & High-Contrast**: Neutral slate surfaces (`#F8FAFC` canvas, `#FFFFFF` cards) paired with crisp 1px borders (`#E2E8F0`) and high-legibility ink (`#0F172A`).
- **One Choice Per Axis**: Unified radius scale (`rounded-lg` for controls, `rounded-xl` for containers, `rounded-md` for status badges), unified icon family (`lucide-react`), and unified interactive accent (`#1D4ED8` Royal Blue, with `#0F766E` Teal for Telecalling and `#D61F26` Ivy Crimson reserved for brand identity & critical alerts).
- **Data-Dense Yet Breathable**: Tabular numerals (`tabular-nums`) for all financial amounts, dates, and counters; right-aligned currency columns; left-aligned text; consistent 36px (`h-9`) form controls.

---

## 2. Design Tokens (`apps/web/src/app/globals.css`)

### Colors
| Token | Value | Usage |
|---|---|---|
| `--ivy-bg` | `#F8FAFC` | Application canvas background |
| `--ivy-surface` | `#FFFFFF` | Cards, tables, sidebar, header, modals |
| `--ivy-surface-subtle` | `#F1F5F9` | Table headers, filter bars, subtle fills |
| `--ivy-ink` | `#0F172A` | Primary headings, body text, values |
| `--ivy-ink-secondary` | `#334155` | Table cells, secondary labels |
| `--ivy-muted` | `#64748B` | Captions, metadata, helper text, icons |
| `--ivy-brand` | `#D61F26` | Brand mark, unread badge, critical brand accent |
| `--ivy-accent` | `#1D4ED8` | Primary buttons, active navigation, links, focus ring |
| `--ivy-accent-hover` | `#1E40AF` | Primary button hover |
| `--ivy-teal` | `#0F766E` | Telecalling desk CTA, operational positive accent |
| `--ivy-border` | `#E2E8F0` | Standard card, table, and divider borders |
| `--ivy-border-strong` | `#CBD5E1` | Form input and secondary button borders |

### Typography
- **Font Family**: `Inter` (`next/font/google`, `display: 'swap'`)
- **Page Title (`h1`)**: `20px–24px` (`text-xl sm:text-2xl font-semibold tracking-[-0.015em]`)
- **Section Title (`h2`)**: `16px` (`text-base font-semibold tracking-[-0.01em]`)
- **Card Title (`h3`)**: `14px` (`text-sm font-semibold`)
- **Body / Table Cell**: `13px–14px` (`text-[13px] sm:text-sm leading-5`)
- **Table Header / Group Label**: `11px` (`text-[11px] font-semibold uppercase tracking-[0.05em]`)
- **Helper / Metadata**: `12px` (`text-xs`)
- **Numeric Data**: Always apply `.tabular-nums` to currency, counts, percentages, and dates.

### Spacing & Dimensions
- **Base Grid**: 4px / 8px (`gap-2`, `gap-3`, `gap-4`, `p-4`, `p-5`, `p-6`)
- **Header Height**: `3.5rem` (`56px`, `--ivy-header-h`)
- **Sidebar Width**: `16rem` (`256px`, `--ivy-sidebar-w`) expanded; `4.25rem` (`68px`, `--ivy-sidebar-collapsed-w`) collapsed
- **Control Heights**: `h-9` (`36px`) standard inputs/selects/buttons; `h-8` (`32px`) compact toolbar actions; `h-10` (`40px`) primary auth/hero CTAs
- **Container**: Fluid `w-full max-w-[1600px] mx-auto`

### Radii & Elevation
- **Containers (Cards, Tables, Modals)**: `rounded-xl` (`12px`)
- **Controls (Buttons, Inputs, Selects, Nav Items)**: `rounded-lg` (`8px`)
- **Status Badges**: `rounded-md` (`6px`)
- **Card Shadow**: `var(--ivy-shadow-card)` (`0 1px 2px 0 rgba(15, 23, 42, 0.04)`)
- **Popover/Dropdown Shadow**: `var(--ivy-shadow-popover)`

---

## 3. Shared Component Architecture (`apps/web/src/components/ui/`)
- **`AppShell.tsx`**: Persistent collapsible desktop sidebar, mobile navigation drawer (`Escape` + backdrop dismissal), sticky global header with route breadcrumbs, global search (cases, customers, policies, assets), Telecalling quick-launch, and Notifications badge.
- **`Primitives.tsx`**:
  - Layout: `PageHeader`, `SectionCard`, `FilterBar`, `KpiCard`
  - Data: `DataTable` (desktop structured table + mobile compact record cards), `PaginationBar`, `StatusBadge`, `EmptyState`, `ErrorState`, `LoadingSkeleton`
  - Actions & Forms: `Button`, `Select`, `Input`, `FormField`, `Modal`, `Drawer`, `Tabs`, `ExportExcelButton`, `DynamicFormRenderer`
  - Formatters: `formatINR`, `formatDateIST`, `formatCalendarDuration`, `formatRelativeExpiry`

---

## 4. Responsive & Accessibility Standards
- **Breakpoints**: Mobile (`< 768px`, card-based records & slide-over nav drawer), Tablet (`768px–1023px`, structured tables & drawer nav), Desktop (`>= 1024px`, persistent collapsible sidebar & multi-column grids).
- **Accessibility**: WCAG 2.2 AA contrast, `focus-visible` 2px blue ring, `aria-current="page"` on active nav, `aria-modal="true"` + `Escape` + focus restoration on modals/drawers, `prefers-reduced-motion` honored globally, minimum 40–44px touch targets on mobile icon buttons.
