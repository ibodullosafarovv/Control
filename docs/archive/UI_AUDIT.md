# Control Electron UI/UX audit — Phase 1

25 November 2026

## Scope and method

Electron is the only implementation evaluated. The standalone `ControlSwift/` implementation is frozen, ignored, and removed from the Git index; it was not inspected, modified, built, tested, or audited. The Electron-shipped `macos/ControlWidgets/` remains tracked. The requested cross-implementation comparison is superseded by the explicit freeze instruction.

I opened the existing `release/mac-arm64/Control.app` and captured transient screenshots of the light appearance at a large window size: Focus idle, empty Tasks, empty Planner day view, empty Notes, Stats, and Settings General. I inspected the accessibility tree and relevant Electron renderer, theme, and window source. Screenshots were observed during the audit but are not saved as repository artifacts; they may show local activity data. The existing bundle was inspected before this audit's required rebuild, so it is not independently proven to match the exact current source. Source-only findings are identified below.

Benchmarks are principles: Things' clear task hierarchy, Linear's restrained density and predictable controls, Raycast's keyboard discoverability, and macOS conventions for window controls, accessibility and preferences. These are quality references, not a proposal to copy their interfaces. No comparative usability study was performed.

**Severity:** High = blocks a core workflow for a meaningful group or risks an unintended outcome; Medium = material friction or ambiguity; Low = polish or situational friction. **Complexity:** S = localized, M = multiple components/states, L = cross-cutting or substantial interaction redesign. Objective findings describe observable behavior or code; aesthetic findings are design judgments to validate with users.

## What works and should remain

- Focus presents a prominent timer and a single **Start Focus** action. `ui/src/components/FocusLauncher.tsx:81` calls the start handler directly; the normal path does not require a configuration form. Preserve one-click starting and the default duration. Long sessions can still prompt, and blocking can involve system setup (`ui/src/App.tsx:639` onward), so immediacy depends on circumstances.
- Tasks has an immediately visible composer and a plain-language empty state. Primary actions are distinct from quieter secondary actions.
- Native traffic lights are retained via `hiddenInset` (`services/electron/appMain.ts:323`). The header uses named navigation and Search/Settings buttons, with shortcut hints in accessible help (`ui/src/components/Header.tsx:19`).
- Semantic colors, spacing and type tokens exist (`ui/src/styles/themes.ts:24`, `ui/src/index.css:7`); the app includes visible focus styling and reduced-motion rules (`ui/src/index.css:568`, `:897`). These are a foundation to consolidate, not discard.
- The Stats heatmap exposes date and minute labels to accessibility tools, and the Tasks composer and Focus duration have accessible names. Settings supports Escape in source (`ui/src/App.tsx:85`).

## Findings

### 1. Planner grid is pointer-dependent

- **Location/evidence:** Day timeline rows at `ui/src/components/PlannerView.tsx:1493–1517` are clickable `div` elements; creating by drag begins with `onPointerDown`. The inspected accessibility tree exposed time text but no actionable time slots. Week slots should be checked separately (`:1896`).
- **Impact:** Keyboard and assistive-technology users cannot discover or activate the same core scheduling gesture through those rows. **Objective; High; M.**
- **Recommendation:** Provide a keyboard-reachable “New block” action with date/time fields and a navigable grid or equivalent. Announce time and selected date, restore focus after editing, and retain click/drag for pointer users.

### 2. Note cards are not keyboard-operable in grid view

- **Location/evidence:** `ui/src/components/NotesView.tsx:303–324` attaches `onClick` and drag behavior to a `div` without button semantics, keyboard handler or tab stop. List view has a separate edit button (`:347`).
- **Impact:** Opening a note from the default grid is unavailable by normal keyboard navigation; the card's drag affordance also lacks an obvious keyboard alternative. **Objective from source; High; M.**
- **Recommendation:** Use a real button/link for opening each note, keep drag separate, and offer a keyboard-accessible Move to folder action. Verify both views with VoiceOver and keyboard.

### 3. Focus duration looks like static text

- **Location/evidence:** The idle Focus screenshot shows “20:00” as a large unadorned display. Only the minute digits are an input (`ui/src/components/FocusLauncher.tsx:52`); its edit hint is a title and focus/hover style (`ui/src/index.css:1072–1095`). Invalid input silently reverts on blur (`FocusLauncher.tsx:29–34`).
- **Impact:** Users may not discover duration editing; a mistyped value can revert without explaining why. **Observed affordance; Medium; S.**
- **Recommendation:** Add a quiet, persistent “20 min” edit affordance or pencil and an inline validation message for 1–1440 minutes. Keep Start Focus immediately available, use the current valid duration, and do not insert a setup step.

### 4. Blocking state and starting consequences are easy to misread

- **Location/evidence:** The Focus screenshot shows a shield-only toggle beside Start, plus a separate “Blocking / Default / ON” card. `FocusLauncher.tsx:86–91` gives the icon a title and accessible name; the visible toggle does not explain its scope. The rules summary displays recognizable brand icons and “+4.”
- **Impact:** The shield's action and whether the displayed rules apply to this session require inference, especially without hover. Starting may cause blocking or system prompts depending on setup. **Observed ambiguity; Medium; S–M.**
- **Recommendation:** Add a concise visible “Blocking on/off” label or clear status beside the action, explain unavailable state inline, and relate the rule summary to this session. Preserve the optional toggle and direct start; do not add a compulsory confirmation.

### 5. Planner's empty state hides date and creation guidance

- **Location/evidence:** The inspected empty day view showed a large blank timeline with Day/Week and Backlog controls, but no visible selected-date heading or instruction for creating a block. Slot creation is implemented on click/drag (`PlannerView.tsx:660`, `:1504`). The date is managed in state (`:148`) and mini-calendar is behind Backlog (`:1196`).
- **Impact:** A first-time user must infer both which day is displayed and that empty time is actionable. **Observed usability issue; Medium; M.**
- **Recommendation:** Keep the selected date and Today/navigation visible in the calendar header; add a restrained empty-state hint and accessible New block action. Preserve direct manipulation once learned.

### 6. Notes empty state points to an unspecified shortcut

- **Location/evidence:** The empty screen says “Use the global shortcut to capture one” (`ui/src/components/NotesView.tsx:472–473`), without showing the shortcut, despite prominent Quick Note and New Note buttons. A disabled “Sync 0 to Obsidian” also occupies its own row.
- **Impact:** The instruction makes the next step less obvious and competes with the actual on-screen actions. **Observed; Medium; S.**
- **Recommendation:** Invite “Create your first note” and point to New Note; show the actual shortcut only when available, with a discoverable fallback. Hide or explain disabled sync until relevant.

### 7. Modal focus behavior needs a consistent contract

- **Location/evidence:** Settings is rendered as an `aria-modal` dialog in `ui/src/App.tsx:1785–1786`, and Escape is handled at `:85`; the inspected accessibility snapshot initially retained focus on the underlying Settings button. No focus containment/restoration is evident in that wrapper. The note editor has dialog semantics and autofocus (`ui/src/components/NotesView.tsx:739–766`); Planner overlays have separate implementations (`PlannerView.tsx:2108`, `:2299`).
- **Impact:** A modal that leaves focus behind or lets it escape can disorient keyboard and screen-reader users. This is a **source-backed risk, not a complete runtime proof**. **High if reproduced; M.**
- **Recommendation:** Use one accessible dialog primitive with initial focus, focus containment, Escape where safe, labelled title, and return focus. Verify nested dialogs and unsaved changes with keyboard and VoiceOver.

### 8. Primary navigation and back arrows express conflicting hierarchy

- **Location/evidence:** Notes and Stats are top-level navigation destinations, yet their headers include “Back to Tasks” (`ui/src/components/NotesView.tsx:377–380`, `ui/src/components/HistoryView.tsx:212`). These arrows appeared after navigating directly from the toolbar.
- **Impact:** A fixed destination masquerades as history; users may expect Back to return to the actual previous screen. **Observed ambiguity; Medium; S.**
- **Recommendation:** Remove the back arrow from top-level destinations or implement genuine navigation history and label it accordingly. Keep a back action for genuine nested views.

### 9. Visual hierarchy and density vary substantially between screens

- **Location/evidence:** In the captured large window, Focus and Tasks use a centered narrow content column, Notes and Stats use much wider content, and Planner uses the entire canvas. The Focus timer card consumes a large amount of vertical space; the empty Stats heatmap is left-aligned while month controls sit far right. Compare `ui/src/index.css:90`, `:1027–1051`, `ui/src/components/NotesView.tsx:365` and `ui/src/components/HistoryView.tsx:200`.
- **Impact:** The shifting alignment and oversized empty areas weaken spatial continuity and make related controls feel disconnected. **Visual judgment; Medium; M.**
- **Recommendation:** Define shared maximum widths and alignment rules by content type, with a deliberate full-width exception for the calendar. Reduce empty hero padding at large sizes; keep the timer visually dominant and generous.

### 10. Typography and muted color are inconsistent and sometimes fragile

- **Location/evidence:** Tokens specify 12–15px caption/body (`ui/src/index.css:15–19`), while Notes repeatedly uses 10–12px monospace (`ui/src/components/NotesView.tsx:280–320`, `:472`) and the heatmap uses 10px labels (`ui/src/index.css:718`). Light `textMuted` is `#94a3b8` against `#f8fafc` (`ui/src/styles/themes.ts:28–34`), approximately 2.5:1 for normal text; the empty Notes instruction uses this color. Dark muted `#64748b` on `#08090e` is approximately 4:1. Actual rendered combinations require measurement.
- **Impact:** Small, low-contrast instructional text is harder to read, and monospace metadata introduces an unrelated visual voice. **Objective contrast calculation plus aesthetic judgment; Medium; M.**
- **Recommendation:** Define semantic text roles and contrast targets; raise secondary instructional text to at least 4.5:1 on its actual surface, reserve monospace for data that benefits from it, and verify both themes and disabled states. Do not rely on color alone.

### 11. Design tokens coexist with one-off visual treatments

- **Location/evidence:** `ui/src/index.css:7–31` defines spacing, typography and radii, while individual screens use arbitrary sizes, inline colors, utility classes and differing card treatments, e.g. `NotesView.tsx:309–320`, `PlannerView.tsx:1478–1509`, and `index.css:522–539`. The inspected screens combine rounded floating toolbars, large cards, dashed empty states, and colored metric tiles.
- **Impact:** Repeated decisions drift and the visual system feels less coherent. The amount of decoration is a design judgment rather than a proven usability failure. **Medium; L.**
- **Recommendation:** Establish a small shared set of buttons, fields, cards, empty states, dialogs and semantic surface/typography tokens. Adopt incrementally by workflow; define hover, pressed, selected, disabled, focus, loading and error states for each.

### 12. Stats overemphasizes dashboard decoration before useful context

- **Location/evidence:** The captured empty Stats screen uses four large colored metric cards beneath a heatmap with zero activity. “History & Stats,” “Today's Control,” “Total Deep Work,” and “Distraction Autopsy” use several different terms (`ui/src/components/HistoryView.tsx:212`, `:438`, `:506`).
- **Impact:** Empty metrics occupy considerable space while terminology makes the relation between sessions, focus, and blocking less immediate. **Visual/content judgment; Low; M.**
- **Recommendation:** Use consistent “focus” terminology, compact the empty summary, and add a useful first-session explanation. Preserve the labelled heatmap and avoid removing meaningful data.

### 13. Narrow-window behavior is under-verified

- **Location/evidence:** Electron enforces an 820×620 minimum (`services/electron/appMain.ts:317–318`); navigation labels are hidden below 760 CSS pixels (`ui/src/index.css:170`), while dialogs and layouts contain independent breakpoints (`:988`, `:1011`). No resized runtime capture was obtained.
- **Impact:** At minimum size, large controls, the Planner and preferences may compete for space; hidden navigation labels would reduce discoverability if reachable through scaling or a different viewport. **Risk, not a confirmed defect; Medium; M.**
- **Recommendation:** Test at minimum and intermediate sizes, enlarged text/zoom, fullscreen and split view. Ensure no toolbar collisions, clipped controls or unreachable actions; preserve labels where space permits and provide accessible names throughout.

### 14. Error, loading and focus states are not yet a verified system

- **Location/evidence:** Focus supplies “Starting…” and disables its controls (`FocusLauncher.tsx:81–91`); a global focus-visible rule and reduced-motion overrides exist (`ui/src/index.css:568`, `:897`). The Settings loading fallback was briefly observed in the accessibility tree. Several bespoke overlays and screen-level buttons are implemented independently.
- **Impact:** The code demonstrates some states, but does not establish consistent feedback or focus across workflows; failures can leave users uncertain about what happened. **Audit gap, not a claim all states are broken; Medium; M.**
- **Recommendation:** Inventory every interactive component and test hover, keyboard focus, pressed/selected, disabled with explanation, loading, empty, success and recoverable error in both appearances. Include blocking permission failures and sync errors; keep feedback near the initiating action.

## Prioritized improvement roadmap

1. **Design system — P0/P1:** Fix keyboard semantics and dialog focus contracts; define accessible text and surface contrast. Then standardize buttons, fields, dialog, empty/error/loading states and focus rings on existing tokens. Measure both appearances and reduced motion.
2. **Application shell — P1:** Clarify top-level navigation versus back history, align content widths by screen type, and validate toolbar/traffic-light spacing at minimum window size. Preserve shortcuts and named controls.
3. **Individual screens — P1:** Make Planner date and block creation discoverable and keyboard accessible; make note cards operable by keyboard; improve Notes empty state. On Focus, reveal duration editing and blocking status without adding a start step. P2: simplify Stats hierarchy and align terminology.
4. **Interactions — P1:** Establish initial/return focus, Escape and keyboard alternatives for drag; show inline validation and actionable errors. Test session start, pause, finish and interruption end to end, including blocking unavailable and long-session paths.
5. **Visual identity — P2:** Choose a restrained accent, surface, radius and shadow hierarchy; normalize typography and spacing while retaining Control's approachable colors and timer emphasis. Validate aesthetic choices with representative users rather than treating them as objective defects.
6. **Quality assurance — P0 onward:** Build a repeatable Electron visual and interaction matrix: populated/empty, light/dark, minimum/default/large window, keyboard/VoiceOver, reduced motion, loading/error/disabled, and real integration permissions. Capture privacy-safe screenshots and check contrast on actual rendered surfaces. Add focused accessibility and workflow regression tests after behavior is agreed.

## Verification limits

Only the screens and light idle/empty states listed above were visually inspected. I did not visually verify dark appearance, resized windows, hover and full keyboard traversal, VoiceOver, active/completed focus, onboarding, populated task/note/planner flows, sync, blocking setup, errors, or every modal. I did not start a session or alter the user's data/settings during inspection. The transient screenshots are not attached. No claim of comprehensive accessibility conformance, user research, or benchmark-app inspection is made. The app's controls and styles should be rechecked after any design change on real macOS hardware.
