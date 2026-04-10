# Diagnosis Memo: Publication Platform

## 1. Architecture Sketch

```
┌─────────────────────────────────────────────────────────┐
│                    Turborepo Monorepo                    │
│                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │  apps/admin   │  │  apps/site   │  │   apps/api   │  │
│  │  Next.js 14   │  │  Next.js 14  │  │   NestJS     │  │
│  │  :3000        │  │  :3002       │  │   :3001      │  │
│  │  App Router   │  │  App Router  │  │              │  │
│  │  (all client) │  │  (all client)│  │  In-memory   │  │
│  └──────┬───────┘  └──────┬───────┘  │  storage     │  │
│         │                 │          └──────┬───────┘  │
│         └────────┬────────┘                 │          │
│                  │  HTTP (fetch)             │          │
│                  └──────────────────────────►│          │
│                                                         │
│  ┌──────────────────┐                                   │
│  │ packages/shared   │  ← shared types (partially used) │
│  └──────────────────┘                                   │
└─────────────────────────────────────────────────────────┘
```

### API Internal Structure — The Real Picture

```
AppModule
├── PagesModule
│   └── PagesService (671 lines) ← THE GOD SERVICE
│       Contains: page CRUD, lead storage, email templating,
│       analytics buffering, autosave, slug management
├── BrandsModule ← simple CRUD, works fine
├── LeadsModule
│   └── LeadsController → uses PagesService (NOT LeadsService)
│   └── LeadsService ← ORPHANED, never called
├── EmailModule
│   └── EmailService ← UNUSED, duplicates PagesService logic
└── AnalyticsModule
    └── AnalyticsService ← INCOMPLETE, parallel implementation in PagesService
```

**Key observation:** The module boundaries are a facade. `PagesService` is effectively the entire application — leads, email, analytics, and pages all live in one 671-line service. Three of the five modules (`Leads`, `Email`, `Analytics`) have services that are either unused or orphaned.

---

## 2. Likely Hotspots

### Hotspot #1: `apps/api/src/pages/pages.service.ts`

The gravity well. All business logic accumulates here. Any bug report almost certainly traces back to this file. It owns page CRUD, lead management, email rendering, analytics tracking, autosave throttling, and slug indexing.

### Hotspot #2: `apps/admin/src/app/pages/[id]/page.tsx`

The page editor. Bypasses the API client in 3 places with hardcoded `http://localhost:3001` fetch calls (lines 61, 77, 119). Has a silent `catch { /* ignore */ }` at line 66. Mixes concerns (editing, cloning, lead viewing, publishing).

### Hotspot #3: The API contract layer

`packages/shared` defines an `ApiResponse<T>` wrapper (line 74-78) that is **never used anywhere**. Controllers return raw objects. Both frontends use `any` types pervasively. The type system provides almost no safety.

---

## 3. Suspected Root Causes

### Bug: "Page published" analytics events never fire

- **Location:** `pages.service.ts:153-156`
- **Mechanism:** Classic order-of-operations bug. The status is assigned on line 153 (`page.status = dto.status`), then the condition on line 156 checks `dto.status === 'published' && page.status !== 'published'` — but at this point they're always equal. The "was it just published?" check needed to capture the old status *before* the assignment. This is a confirmed logic error.

### Bug: Orphaned lead data

- **Mechanism:** `LeadsService` maintains its own lead storage array, but `LeadsController` calls `PagesService` instead. If anything ever calls `LeadsService.create()`, those leads exist in a separate store invisible to the rest of the system. Two parallel data stores for the same domain concept.

### Bug: Email template property mismatch

- **Location:** `pages.service.ts:431-432`
- **Mechanism:** The Brand interface uses `primaryColor` (camelCase), but the email template expects `primary_color` (snake_case). The code uses `(brand as any).primary_color` — which will always be `undefined` since Brand objects are created with camelCase — then falls back to `brand.primaryColor`. It works by accident, but the `as any` cast defeats type checking and masks the confusion.

### Issue: Hardcoded URLs in admin

- **Mechanism:** Three fetch calls in the page editor bypass the centralized `api.ts` client and hardcode `localhost:3001`. This means: (a) they won't work in any deployed environment, (b) they skip the shared error handling, and (c) the API abstraction can't be trusted as the single source of truth.

---

## 4. Risk Areas — What Could Break Next

### XSS via stored content (HIGH)

`SectionRenderer.tsx:54` renders `section.content.body` with `dangerouslySetInnerHTML` and no sanitization. The API's `utils.ts` has a TODO comment about using DOMPurify instead of regex. Any admin user (and remember, there's no auth) can inject arbitrary HTML/JS into public pages.

### Email template injection (MEDIUM-HIGH)

`pages.service.ts:445-467` interpolates user-supplied `lead_name`, `lead_message`, and `lead_email` directly into HTML strings. A lead submission with `<script>` tags in the name field would produce a malicious email.

### Data loss on restart (STRUCTURAL)

All storage is in-memory Maps and Arrays. No database, no persistence. Every server restart loses everything. This is likely intentional for the assessment, but it means any test of durability-dependent features (analytics buffering, redirect maps, notification queues) is meaningless.

### Memory leaks under sustained use

- `_slugRedirects` Map grows unbounded as pages are renamed (line 134-136)
- `_autosaveTimers` Map entries persist even after timers clear (line 513-534)
- `_analyticsBuffer` retries failed events infinitely by prepending them back (line 505-508)

### No auth anywhere

No guards, no middleware, no session handling. The admin app, API endpoints, and all CRUD operations are completely open. Adding auth later will require touching every module boundary.

### SSR/SEO gap on public site

Both `apps/site` pages are `'use client'` with `useEffect` data fetching. Search engines won't see any content. The `SEOHead` component tries to render `<title>` and `<meta>` tags from a client component, which won't work with Next.js 14's metadata system.

### Inconsistent form props

`InquiryForm.tsx` accepts `showPhone` and `requireMessage` props but never uses them in the JSX. Phone always renders. Message is never required. The validation logic references these props, creating a mismatch between what the form shows and what it validates.

---

## 5. Summary

The core problem is **a god-service architecture masquerading as a modular one**. NestJS modules exist on paper, but `PagesService` absorbed all the real logic. The dedicated `LeadsService`, `EmailService`, and `AnalyticsService` are vestigial — they exist but aren't wired in. This creates:

1. **Data duplication risk** — two lead stores, two email renderers, two analytics implementations
2. **False modularity** — developers think they're editing a bounded module but are actually modifying a monolith
3. **Type safety theater** — shared types exist but `any` is used pervasively across both frontends

The most urgent *correctness* bug is the status-update logic (line 153-156) where published events silently never fire. The most urgent *security* issue is the unsanitized `dangerouslySetInnerHTML` on the public site.
