---
name: dashboard-motion
description: Improve server inventory dashboard responsiveness, accessible motion and data visualisation.
---

# Dashboard motion

Use existing React, Tailwind CSS, Recharts and React Flow before adding dependencies.

- Preserve API contracts, auth, data semantics and existing theme tokens.
- Use responsive grids, min-width zero, wrapped text and contained table scrolling.
- Prefer CSS transform and opacity for short entrance animations, and animate only meaningful state changes.
- Respect prefers-reduced-motion; avoid continuous decorative motion.
- Keep metrics accurate; never fabricate chart values or status indicators.
- Use GSAP for complex timelines or SVG choreography only when native CSS is insufficient.
- Consider Motion for React-specific layout transitions only when justified.
- Consult upstream guidance at https://gsap.com/docs/v3/ and https://motion.dev/docs.
- Review and pin any new dependency before installation.
- Run the frontend build and lint and test mobile, tablet and desktop layouts, keyboard navigation and reduced motion before merging.
