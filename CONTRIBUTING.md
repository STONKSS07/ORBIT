# Contributing to ORBIT

Thank you for your interest in **ORBIT**.

## Licensing Notice

ORBIT is publicly visible for inspection and personal use/evaluation, **but no open-source license is currently granted**. Please read the Copyright & Usage Rights section in [README.md](./README.md#copyright--usage-rights) before submitting substantial changes or redistributing code.

## Reporting Bugs & Suggesting Improvements

Open an issue on [GitHub Issues](https://github.com/KelvinStonks/ORBIT/issues) with:
1. ORBIT version (see **Settings → About ORBIT**)
2. Runtime (Windows desktop installer vs browser)
3. Windows version and language (`en` or `pt-MZ`)
4. Steps to reproduce and expected vs actual behavior
5. Screenshots **with personal data removed or redacted**

## Local Development Workflow

See [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) for setup prerequisites. Before proposing changes, make sure all checks pass:

```bash
npm run typecheck
npm run lint
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run e2e
```
