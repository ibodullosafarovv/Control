# Security reporting

Please report potential security or privacy issues through a private maintainer contact listed on the [official website](https://control.ibodullo.dev), or GitHub private vulnerability reporting if enabled. Do not post credentials, private calendar contents, or sensitive reproduction details in public issues.

Include the affected version, operating system, component, impact, and a minimal reproduction using test data. Ordinary UI problems can be reported through the public issue tracker.

Control includes native operating-system access, local persistence, optional Google OAuth and an analytics backend. Security reviews should preserve narrow IPC boundaries and avoid exposing private workspace data.

See [architecture](../docs/architecture.md), [Google sync](../docs/google-calendar-setup.md) and [analytics backend documentation](../services/backend/README.md). This policy does not promise a response deadline or a bug bounty.
