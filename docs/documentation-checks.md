# Documentation checks

The repository has a small dependency-free checker for local Markdown references.

```sh
npm run docs:test
npm run docs:check
```

The checker covers the maintained pages listed in `scripts/docs/scope.cjs`. It validates inline Markdown links and images, quoted HTML href and src attributes, local path casing, and supported Markdown heading anchors. It ignores code examples and external URLs; it does not perform network requests.

The dedicated Documentation checks workflow runs both commands independently of application builds. It requires Node 22 in CI and does not install application dependencies or use application credentials. Direct Node commands remain available if dependencies have not been installed.

## Updating documentation

Add a page to the scope after checking that its relative references resolve in a clean checkout. A document can refer to files outside its own directory, but targets must remain inside the repository.

When a check fails, use the reported file, line number, and target to locate the reference. Prefer correcting the reference over excluding the entire document.

The scanner is not a complete Markdown renderer. Reference-style links, complex nested link syntax and exact GitHub heading behavior for unusual markup are outside its initial coverage. Review those manually. Historical archives and the local-only frozen SwiftUI app are intentionally out of scope.
