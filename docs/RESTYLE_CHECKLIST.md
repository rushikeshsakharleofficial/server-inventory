# Frontend restyle checklist (Linear / Vercel references)

Rule: one page per commit, deploy after each, verify live before the next.

## Rollback

- Git tag `pre-restyle-20261204-1622` marks the state before restyling.
- Docker images `server-inventory-frontend:rollback-20261204-1622` and `server-inventory-backend:rollback-20261204-1622`.
- Worktree patch of uncommitted work: `/root/pre-restyle-20261204-1622-worktree.patch`.
- Undo one page: `git revert <sha>` then `docker compose up -d --build frontend`.
- Undo everything fast: `docker tag server-inventory-frontend:rollback-20261204-1622 server-inventory-frontend:latest` then `docker compose up -d frontend`.

### Already done
- [x] Login (be156d7, session guard bffd0ec)

## Every page (copy this block into the commit message review)

### Before
- [ ] Baseline screenshot saved (before.png)
- [ ] Working tree clean for this page's files, so the commit holds only this page

### Pass order: spacing, color, icons, copy, type, layout, details, visuals, motion
- [ ] Spacing: every value on the 4px scale; equal things equal size; page padding 24
- [ ] Color: tinted neutrals only; one accent; no gradients, glows or colored shadows
- [ ] Icons: one set, 16px, 1.5 stroke, text-role color; no emoji
- [ ] Copy: no exclamation marks, no trailing period on short strings, no greeting headline, no hype words
- [ ] Type: weights 400 and 500 only; sentence case labels; tabular-nums on figures
- [ ] Layout: sections and order unchanged; app proportions kept
- [ ] Details: nested radii add up; one hover and one focus-visible state; keycaps for shortcuts
- [ ] Motion: no looping or bouncy motion; named transitions only (transition-colors)

### Must not break
- [ ] Every action still present (buttons, filters, bulk actions, export)
- [ ] Permission-gated controls still hidden or disabled the same way
- [ ] Empty, loading and error states still render
- [ ] Narrow window (about 1024px) has no horizontal overflow

### Ship
- [ ] `npx tsc --noEmit -p frontend` clean
- [ ] `docker compose up -d --build frontend`, then open the page logged in
- [ ] After screenshot compared with before.png
- [ ] Commit: `style(<page>): <what changed>`
- [ ] Rollback noted: `git revert <sha>` then rebuild


## Pages

### [x] Shell
- File: `frontend/src/components/app-shell.tsx (sidebar, top bar)`
- Page-specific: Sidebar rows 32-36px, section labels 24 above / 8 below, one icon set, active = surface step
- [ ] Common checklist above done

### [x] Shared
- File: `frontend/src/components/ui-bits.tsx PageHeader, SmartTable, advanced-filter`
- Page-specific: Header weight 500 and no doubled spacing; shared table row height, header and hover states; affects every page, so do it before the lists
- [ ] Common checklist above done

### [x] Setup
- File: `frontend/src/routes/setup.tsx`
- Page-specific: Same single-column treatment as login
- [ ] Common checklist above done

### [x] Dashboard (4a04fb0)
- File: `frontend/src/routes/_app.dashboard.tsx`
- [ ] Common checklist above done

### [x] Servers
- File: `frontend/src/routes/_app.servers.tsx`
- Page-specific: Dense table, filter bar, status pill
- [ ] Common checklist above done

### [x] Server detail
- File: `frontend/src/routes/_app.server-detail.$id.tsx`
- Page-specific: Header, tabs, key-value blocks, SSH panel
- [ ] Common checklist above done

### [x] Server groups
- File: `frontend/src/routes/_app.server-groups.tsx`
- [ ] Common checklist above done

### [x] IPs
- File: `frontend/src/routes/_app.ips.tsx`
- Page-specific: Mono, tabular figures
- [ ] Common checklist above done

### [x] Databases
- File: `frontend/src/routes/_app.databases.tsx`
- [ ] Common checklist above done

### [x] Block storages
- File: `frontend/src/routes/_app.block-storages.tsx`
- [ ] Common checklist above done

### [x] Object storages
- File: `frontend/src/routes/_app.object-storages.tsx`
- [ ] Common checklist above done

### [x] Kubernetes
- File: `frontend/src/routes/_app.kubernetes.tsx`
- [ ] Common checklist above done

### [x] Domains
- File: `frontend/src/routes/_app.domains.tsx`
- [ ] Common checklist above done

### [x] Domain credentials
- File: `frontend/src/routes/_app.domain-credentials.tsx`
- [ ] Common checklist above done

### [x] Cloud providers
- File: `frontend/src/routes/_app.cloud-providers.tsx`
- Page-specific: Provider logos stay; no colored tiles behind them
- [ ] Common checklist above done

### [x] Provider credentials
- File: `frontend/src/routes/_app.provider-credentials.tsx`
- Page-specific: Never show secret values; keep masking
- [ ] Common checklist above done

### [x] SSH keys
- File: `frontend/src/routes/_app.ssh-keys.tsx`
- Page-specific: Never show private key content
- [ ] Common checklist above done

### [x] Sync
- File: `frontend/src/routes/_app.sync.tsx`
- Page-specific: Live status via WebSocket stays intact
- [ ] Common checklist above done

### [x] Crons
- File: `frontend/src/routes/_app.crons.tsx`
- [ ] Common checklist above done

### [x] Discovery
- File: `frontend/src/routes/_app.discovery.tsx`
- [ ] Common checklist above done

### [x] Resource map
- File: `frontend/src/routes/_app.resource-map.tsx + components/resource-map-view.tsx + lib/resource-map-layout.ts`
- Page-specific: Graph canvas: touch colors and chrome only, not layout logic
- [ ] Common checklist above done

### [x] Stats
- File: `frontend/src/routes/_app.stats.tsx`
- Page-specific: Chart rules: one accent, muted grid
- [ ] Common checklist above done

### [x] Event logs
- File: `frontend/src/routes/_app.event-logs.tsx`
- [ ] Common checklist above done

### [x] Policies
- File: `frontend/src/routes/_app.policies.tsx and _app.policies_.$slug.tsx`
- [ ] Common checklist above done

### [x] Users
- File: `frontend/src/routes/_app.users.tsx`
- [ ] Common checklist above done

### [x] Users ### [ ] Users & groups groups
- File: `frontend/src/routes/_app.users-groups.tsx`
- Page-specific: Permission matrix and LDAP mapping stay readable
- [ ] Common checklist above done

### [x] API keys
- File: `frontend/src/routes/_app.api-keys.tsx`
- Page-specific: One-time token reveal behavior unchanged
- [ ] Common checklist above done

### [x] Settings
- File: `frontend/src/routes/_app.settings.tsx`
- Page-specific: Branding upload and LDAP form still work
- [ ] Common checklist above done

## Verification log (logged-in browser run, 2026-12-04)

Method: throwaway Postgres + backend (port 8002) + vite dev server, seeded with 40 servers, real login through the UI, headless Chrome.

- [x] All 24 app pages load after login (no redirect to /login), 1440x900 screenshots taken
- [x] No uncaught JS errors on any page; only 404s for the unset logo and favicon
- [x] Horizontal overflow at 1024px: 0 on all pages (api-keys had 89px, fixed with `minmax(0,1fr)`)
- [x] Fixed while verifying: server names and region cells wrapping, tinted OS pills now quiet text, dashboard bars too thin
- [x] Baseline before-screenshots of all 24 pages (tag state plus saved worktree patch), after-screenshots, empty states (fresh DB) and API-error states (500 injected) captured
- [x] Found and fixed: failed queries rendered as an empty table; now a single toast ("Server unreachable" / "Could not load data")
- [x] Four parallel reviewer agents (shared, servers/storage, domains/credentials/sync, map/stats/admin) read every diff; findings applied: contrast tokens (muted-foreground, destructive, success, info), nav a11y (aria-expanded, inert, aria-current, active marker), WebSocket and session re-check on close, dead useRequireAuth removed, confirm before removing an object-storage user, visible trusted-device note on login, loopback and amber contrast, dot-grid gradient removed, textarea autocomplete off
- [ ] Not changed on purpose: dashboard donut and provider distribution card (removed in the earlier uncommitted work, not by the restyle), event-logs severity pie hues, `/servers?q=` URL sync, dark-mode contrast (not checked)

## Measured per-page audit (logged-in, 1440x900, computed styles on every visible element)

Checked on all 24 pages: font weight above 500, text under 11px, padding/gap values off the 2px grid, uppercase text, gradients, shadows, running animations.

- [x] Weight above 500: 0 on all pages (found and fixed: pagination active button, resource-map inline `fontWeight: 600`)
- [x] Text under 11px: 0 on all pages
- [x] Gradients: 0 on all pages (resource-map dot grid removed earlier)
- [x] Off-grid spacing: 0 on 23 pages; provider-credentials had 18 (arbitrary `[9px]`, `[3px]`, `[5px]` values), now 6 small nudges inside controls
- [x] Fabricated data: provider-credentials "Expiring passwords: 2" was a hardcoded placeholder with no data behind it; card removed
- [x] Shadows, animations, 16/22px radii seen on every page come from the TanStack devtools toolbar, which is dev-only and not in the production build
- [x] Dark mode: not applicable. There is no `.dark` token block and nothing sets the class, so no dark theme exists to check
- [x] Uppercase: only the two-letter avatar initials in the shell (kept)

## Per-page before/after comparison (side-by-side sheets, 1440x900, 24 pages)

Before = tag `pre-restyle-20261204-1622` plus the saved worktree patch. After = current branch. Same seeded data, same login.

- [x] Viewed side by side: dashboard, stats, servers, kubernetes, server-groups, ips, discovery, sync, crons, event-logs, domains, provider-credentials, cloud-providers, ssh-keys, api-keys, users-groups, policies, users, settings, resource-map
- [x] Not viewed individually (same table-page template as the ones above, covered by the measured audits on all 24): databases, block-storages, object-storages, domain-credentials
- [x] Every page: active nav item changed from a filled black pill to a quiet surface step plus a 2px marker; header 56px; rows and controls tighter; status text instead of tinted pills
- [x] Found in the comparison and fixed: servers table clipped its Actions column after the no-wrap change (table cell padding px-4 to px-3); event-logs "Recent activity" table clipped its Owner column (card now scrolls horizontally)
- [x] Measured: icon stroke unified to 1.5 (was 2 on pages, 1.5 in the shell), odd icon size 9px fixed, focus ring present on all sampled controls (0 missing on 24 pages), no `transition: all` anywhere, copy: removed a trailing period (sync empty state), chart labels no longer force-uppercased (dashboard)

## Final gaps closed

- [x] Viewed side by side: databases, block-storages, object-storages, domain-credentials (DNS providers). All 24 pages now compared one by one. Same result as the sibling table pages: quiet nav marker, 56px header, tighter rows, no clipping.
- [x] `users.totp_secret` width checked on the real DB: it was VARCHAR(64), but the app stores a Fernet-encrypted secret (about 120 chars), so MFA setup would fail with a "value too long" error. Fixed in `models.py` and in the startup migration (`ALTER COLUMN ... TYPE VARCHAR(255)`).
