# Studio handoff

- Local build 2026.12.0-beta.51 adds live update notifications to open Mac panels. For the current version use `node -p "require('./manifest.json').version"`.
- Public prerelease and README downloads are on beta 51. The Windows CI smoke test passed. Recheck GitHub before publishing. Packaging does not publish or install.
- The shared designer supports fixed segment sources, fitted speakers and a desk. Keep monitor glow, downward speaker light and the flat desk surface. Simple mode prioritizes the preview. Stand controls belong in Layout.
- The reference images in `tests/visual` came from beta 50 with synthetic input on macOS Chrome. Source locations are in [the architecture map](docs/architecture.md).
- Remaining validation needs an interactive Windows PC for native display capture, WASAPI and device switching. See [hardware checks](docs/development.md). Live WLED output and update installation need separate end-to-end checks.
- Windows uses SDR. Preserve the existing macOS signing identity and capture permissions. Leave installed apps alone.
