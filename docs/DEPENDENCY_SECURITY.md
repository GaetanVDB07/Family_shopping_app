# Dependency security review for 1.13.0

The release lockfile passed both `npm audit` and `npm audit --omit=dev`.
The runtime now uses Zod 4 and compatible Drizzle validation. Removed unused
UI primitives, session middleware, and local build tools. Vercel selects
its Node builder through `vercel.json`. Local builds use esbuild and the
TypeScript API entry. The hosted builder has its own dependency lifecycle
and is outside this lockfile audit.

CI checks every pull request for high or critical production advisories.
Dependabot proposes weekly npm and GitHub Actions updates against develop.
Review major versions separately and run the local release suite before
merging. Only Dependabot-authored update branches skip the app version
increment. Publish app changes on a versioned feature branch.
