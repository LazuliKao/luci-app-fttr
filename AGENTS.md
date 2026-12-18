# LuCI FTTR Development Notes

- Use pnpm only (`pnpm@10.12.4`); keep `package.json` and `pnpm-lock.yaml` in sync. Do not add npm/yarn lockfiles.
- Build LuCI views as TSX with `@lazulikao/luci-types` automatic JSX runtime. Never create elements with `E()` or React/DOM APIs; use `class`, not `className`.
- The repository root is the frontend project (`src/`, `package.json`, Rsbuild and TypeScript configs). `package/luci-app-fttr/` contains package metadata (`root/`, `po/`) while `package/luci-app-fttr/htdocs/` is local build output ignored by Git.
- Do not edit generated `package/luci-app-fttr/htdocs/` output directly. Use Rsbuild (`pnpm build`). After `pnpm check`, `pnpm package:generate` stages the complete OpenWrt package in `dist/package/`. CI publishes it to the generated-only `package` branch; main keeps sources and the Makefile template. Tagged releases archive that same complete package.
- Keep `dev:remote` configuration in the ignored local `.env`; never add live host credentials, passwords, API keys, or private-key material to tracked files. `.env.example` contains placeholders only.
- For `dev:remote`, ensure the local watched output paths and router installation paths remain pairwise aligned. Restart/reload rpcd when changing its executable, ACL, or menu metadata.
- Verify the RPCD method list and ACL whenever adding backend methods. The owner-approved HL202 console may send arbitrary shell strings through the existing authenticated LuCI write ACL to fttrctl for execution on the selected MQTT sub-gateway. Treat scripts as JSON/file data on the router; never evaluate them in the router shell. Do not add a command allowlist, separate login, or generic output redactor to this console.
- Verify OMCI readback, real GEM data, and CWMP RPC independently; they are not interchangeable.
- 避免硬编码颜色与无意义后备值：所有颜色与调色盘变量必须直接使用 CSS 主题变量（如 `var(--fttr-surface)`、`var(--fttr-border)`、`var(--fttr-text)`、`var(--fttr-inset)`），严禁提供硬编码颜色后备值（如 `#ffffff`、`#f8fafc`），确保 OpenWrt 全局调色盘（包括 Bootstrap、Argon、Fluent、Vantage 等）亮色与暗色模式 (Light/Dark Mode) 自然与精准适配。
- Do not commit or push unless the user explicitly requests it; do not overwrite live credentials or configuration.
