# Contributing to Control

Control is proprietary software provided free of charge, not an open-source project. See [LICENSE](../LICENSE). This guide describes the development and review process; it does not grant additional rights to modify or redistribute the software.

## For authorized development

- Read [repository instructions](../AGENTS.md) and [architecture](../docs/architecture.md).
- Use a focused branch and keep generated build outputs outside commits.
- Run the relevant automated checks and record actual results.
- Complete the required arm64 macOS package and signature verification before merging changes to main.
- Do not publish a release or handoff without the required approval.

Documentation-only changes can be prepared and checked independently, but they do not bypass the repository's native verification gate.

For public feedback, use the issue tracker or the support route on the [official website](https://control.ibodullo.dev). Provide reproducible steps and remove private information from attachments.
