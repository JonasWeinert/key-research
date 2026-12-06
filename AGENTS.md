# AGENTS.md

Guidance for AI agents working in this repository.

- The app's rules (theming, icons, logo, motion, build gotchas, documents) are in
  `apps/key-office/CLAUDE.md`. Read it before changing anything under `apps/key-office` or
  `plugins`.
- The design system is `DESIGN.md`; product scope is `PRODUCT.md` and `PHILOSOPHY.md`; measured
  UI rules are `docs/design/ui-standards.md`.
- Icons, logo and motion: `assets/icons/README.md` and `assets/logo/README.md` say how to draw
  and where the sources are. One icon, one meaning; new icons go in the JSON sources and are
  generated with `node apps/key-office/scripts/build-icons.mjs`. Waits and progress come from
  the motion set, never a stylesheet spinner.
- Colours are `--kx-*` tokens only; the accent is Key Teal.
