## UI/UX Design Standard Ñ Definition of Pretty

### Core philosophy

Pretty software is intentional, refined, distinctive, coherent, and effortless to use. A beautiful interface is not merely visually appealing; it demonstrates exceptional attention to detail in layout, typography, interaction, motion, and usability.

Aim for the craftsmanship of native macOS applications, the visual precision of Linear, and the distinctive identity of independently designed premium software.

Do not confuse minimalism with emptiness, complexity with sophistication, or decoration with design.

### 1. Visual hierarchy

- Every screen must have a clear visual hierarchy.
- Primary actions should be immediately recognizable without competing for attention.
- Secondary information should remain accessible but visually subordinate.
- Use typography, contrast, spacing, and alignment to communicate importance before introducing additional containers or colors.
- Avoid making every element equally prominent.

### 2. Layout and spacing

- Maintain a consistent spacing system.
- Align elements precisely along intentional visual axes.
- Use whitespace purposefully, not as a substitute for composition.
- Prefer compact, information-dense layouts that remain comfortable to read.
- Avoid oversized components, excessive padding, and unnecessarily large headers.
- Balance the visual weight of every screen.
- Group related elements through proximity before resorting to borders and cards.

### 3. Typography

- Typography must contribute to the product's identity.
- Establish a deliberate hierarchy of font sizes, weights, and line heights.
- Avoid excessive font weights and unnecessarily small secondary text.
- Use appropriate letter spacing and optical alignment.
- Use tabular numerals for timers, statistics, and numerical interfaces where appropriate.
- Do not rely on oversized typography to make an otherwise uninteresting interface appear designed.

### 4. Color and surfaces

- Establish a restrained, coherent color palette.
- Prefer neutral foundations with deliberate accent colors.
- Use color to communicate meaning, state, hierarchy, or personality.
- Maintain sufficient contrast and accessibility.
- Use subtle tonal differences to distinguish surfaces.
- Shadows, gradients, transparency, blur, and glow must have an identifiable purpose.
- Avoid excessive glassmorphism, neon accents, and arbitrary decorative gradients.
- Dark mode must be intentionally designed, not simply color-inverted light mode.

### 5. Components

- Components must belong to the same visual language.
- Maintain consistent corner radii, border weights, icon styles, spacing, and interaction states.
- Choose corner radii based on component size and context rather than rounding everything indiscriminately.
- Prefer subtle separators over unnecessary container borders.
- Avoid nested cards and excessive visual containment.
- Every component must support appropriate hover, pressed, focused, selected, disabled, loading, and error states.
- Reuse existing design primitives before introducing new ones.

### 6. Icons and visual identity

- Use consistent, optically balanced iconography.
- Maintain coherent stroke widths, sizes, and alignment.
- Do not use emojis as replacements for functional interface icons.
- Prefer custom visual assets when they meaningfully strengthen the product's identity.
- Illustrations, pixel art, procedural graphics, and 3D elements should have a deliberate artistic direction.
- Avoid generic AI-generated imagery and decorative assets that feel disconnected from the product.

### 7. Motion and animation

Motion is part of the interface, not an afterthought.

- Animations should communicate relationships, hierarchy, continuity, and changes in state.
- Use natural easing and spring physics where appropriate.
- Transitions must remain smooth, interruptible, and responsive.
- Preserve spatial continuity between interface states.
- Avoid unnecessary entrance animations and repetitive decorative motion.
- Provide subtle, satisfying microinteractions.
- Never make users wait for an animation to finish before accepting their next action.
- Target smooth frame delivery without compromising responsiveness or battery efficiency.
- Respect reduced-motion preferences.

### 8. Interaction design

- Every interaction must provide immediate, understandable feedback.
- Frequently performed actions should require minimal effort.
- Prefer direct manipulation where appropriate.
- Support keyboard navigation and meaningful shortcuts.
- Avoid unnecessary confirmation dialogs, modal windows, and intermediate screens.
- Use progressive disclosure to expose complexity only when relevant.
- Preserve user context when navigating between screens.
- Make destructive actions deliberate and recoverable where possible.
- Design for repeated daily usage, not merely an impressive first impression.

### 9. Native craftsmanship

Respect the conventions and capabilities of the target platform.

For desktop applications, prioritize:

- Precise pointer interactions.
- Keyboard-first workflows.
- Context menus.
- Appropriate window behavior.
- Native-feeling scrolling.
- Responsive resizing.
- Consistent focus management.
- Platform-appropriate shortcuts and feedback.

Do not blindly reproduce mobile or web interface patterns inside desktop applications.

### 10. Personality and originality

The product should be recognizable without its logo.

- Develop distinctive visual characteristics that are consistent throughout the experience.
- Introduce memorable details without compromising usability.
- Allow personality to emerge through typography, motion, composition, illustration, and interaction.
- Use references to understand design principles, not to clone existing products.
- Avoid generic templates and predictable AI-generated design patterns.

A product should feel designed by someone with a clear creative vision, not assembled from unrelated component libraries.

### 11. Explicit anti-patterns

Avoid the following unless specifically justified by the product's design direction:

- Generic SaaS dashboards.
- Excessive rounded cards.
- Cards inside cards.
- Arbitrary purple or blue gradients.
- Oversized headings and buttons.
- Unnecessary badges, pills, and labels.
- Decorative elements without functional or artistic purpose.
- Excessive borders and shadows.
- Empty whitespace masquerading as minimalism.
- Inconsistent iconography.
- Excessive explanatory copy.
- Gratuitous animations.
- Generic AI illustrations.
- Interfaces that resemble unmodified component-library demonstrations.
- Features added primarily to make a screen appear more populated.

### 12. Design process

Before implementing or modifying an interface:

1. Understand the user's actual workflow.
2. Inspect the existing application and its design system.
3. Identify the primary action and information hierarchy.
4. Determine what can be simplified, removed, or consolidated.
5. Establish the layout, typography, spacing, and component behavior.
6. Implement the interface using reusable, consistent primitives.
7. Inspect the rendered result at realistic window sizes.
8. Test actual interactions, including edge cases.
9. Refine visual inconsistencies and awkward transitions.

Do not consider an interface complete simply because its code compiles.

### 13. Acceptance criteria

Before declaring UI/UX work complete, verify:

- Is the visual hierarchy immediately understandable?
- Is the interface visually coherent?
- Is every element necessary or deliberately expressive?
- Does the product have a recognizable identity?
- Are spacing and alignment precise?
- Does the interface remain readable and accessible?
- Are interactions responsive and predictable?
- Are animations purposeful and smooth?
- Are empty, loading, error, and edge states designed?
- Does the experience remain comfortable after repeated daily use?
- Does the rendered implementation meet the intended design quality?

When possible, inspect actual screenshots and interact with the running application. Do not claim visual quality or interaction correctness based solely on source code.

If visual verification is unavailable, explicitly disclose that limitation.

### Final design principle

Complexity underneath. Simplicity on the surface.

Restrained, but not boring.
Dense, but not cluttered.
Animated, but not distracting.
Distinctive, but not gimmicky.
Minimal, but not empty.

Prioritize craftsmanship over decoration, usability over spectacle, and intentionality over convention.

The objective is not to produce an interface that looks acceptable. The objective is to produce software that feels exceptionally well made.