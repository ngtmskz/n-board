# Changelog

All notable changes to N-Board are recorded here. Versions follow [Semantic Versioning](https://semver.org/).

- **Major** — changes you need to act on when updating (renamed settings, data that must be migrated, etc.)
- **Minor** — new features that work without any changes on your side
- **Patch** — bug fixes and small wording or layout fixes

## [Unreleased]

## [1.1.0] - 2026-12-21

### Added

- Shapes for flowcharts: rectangles, rounded rectangles, diamonds and circles in 8 colors. Type text inside, resize them freely, put them in sections and connect them with arrows. Press R (rectangle) or O (circle) to place one
- Nested sections: put a section inside another section. Moving a section moves everything inside it, including nested sections
- Elbow arrows: switch an arrow between a straight and an elbow line
- Pick which side (top, right, bottom, left) each end of an arrow connects to, and drag an arrow's ends to reconnect it. When several arrows meet on the same side, their ends are spread out, and arrows going back and forth between the same two things are drawn side by side
- Keyboard shortcuts common to whiteboard tools: S / T / Shift+S for the sticky note, text and section tools, arrow keys (Shift for 10 px) to move the selection, Enter to start editing, ⌘+ / ⌘− to zoom, Shift+0 for 100%, Shift+1 to fit the board and Shift+2 to fit the selection
- The user guide covers the new shapes, arrows and shortcuts

### Changed

- Stamps on a section now move with the section, and are moved to the nearest remaining parent when a section is deleted
- You can now draw another arrow between the same two things in the same direction (for example, a request and its reply)
- Resizing stops at the 5000 px limit set by the security rules, instead of snapping back when you let go
- The package manager is now pnpm instead of npm (`pnpm install`, `pnpm dev`, `pnpm run deploy`). Node.js and pnpm versions are pinned in `.tool-versions` and `package.json`
- Dependencies released less than 3 days ago aren't installed, and install scripts of dependencies don't run (see "Dependency safety" in the README)
- Dependencies updated

### Fixed

- CSV export now also prefixes `'` to text that starts with `-` (except plain numbers and a lone `-`), so spreadsheet apps such as Excel don't evaluate it as a formula. Bullet-style notes like `- idea` were shown as `#NAME?` in Excel before

## [1.0.0] - 2026-11-09

The first public release.

### Added

- Sticky notes in 7 colors, sections, plain text, and images (paste, drag and drop, or pick a file)
- Arrows that connect notes, text, images and sections, with optional labels and two-way arrows
- Realtime collaboration with a list of who's on the board
- Animated stamps based on Noto Emoji, plus a stamp with your profile photo
- A shared timer with a 3-second countdown, confetti and sound, and 4 looping background music tracks
- Comments on sticky notes
- Export to CSV, PNG and a single HTML file
- Copy and paste between boards
- Sharing with everyone in your organization who has the link, or only with invited people
- Sign-in limited to Google accounts in allowed domains, enforced by Firestore and Storage security rules
- English and Japanese UI
- Settings in `.env` for the app name, taglines, feedback contact and the "Powered by N-Board" line

[1.1.0]: https://github.com/ngtmskz/n-board/releases/tag/v1.1.0
[1.0.0]: https://github.com/ngtmskz/n-board/releases/tag/v1.0.0
