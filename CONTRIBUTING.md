# Contributing

Thanks for helping improve the mails.fit Node SDK.

## Setup

```sh
npm install
npm run lint     # biome + tsc
npm test         # vitest, against a local mock server (no network)
npm run build    # ESM + CJS + types into dist/
```

## Guidelines

- Keep the package free of runtime dependencies.
- The API reference is https://api.mails.fit/v1/openapi.json; request and response field names
  stay as the API spells them (snake_case).
- Add a test for every behavior change. Tests must not touch the real API.
- Use conventional commit messages (`feat:`, `fix:`, …) and add a CHANGELOG entry.

Report security issues privately through GitHub security advisories (Security tab, "Report a vulnerability"), not in a public issue.
