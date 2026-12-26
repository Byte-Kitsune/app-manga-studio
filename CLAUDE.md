# Manga Studio – notes for Claude Code

Public, source-available repo (Byte Kitsune), license PolyForm Noncommercial 1.0.0. Personal tool: no outside contributions are merged. Everything – code, comments, commit messages, docs – is in **English**.

## Commands

- `npm run dev` – Vite dev server incl. backend API (`/api/*` via plugin in `vite.config.ts`)
- `npm run typecheck` – app (`tsconfig.json`) and server (`tsconfig.server.json`)
- `npm run build` / `npm start` – production build (Vite + esbuild bundle of `server/` to `dist-server/`) / Node server
- `docker compose up -d --build` – production container; `compose.dev.yaml` for hot reload

## Conventions

- **No hard-coded UI strings.** Use `t('namespace.key')` from `src/i18n`. Add the English text to `src/i18n/locales/en/<ns>.ts` and the German one to `locales/de/<ns>.ts` (same shape; tsc enforces it). Labels for code-defined IDs go through `src/i18n/labels.ts`.
- **Prompts to models stay English** (`src/lib/prompts.ts`) and must not depend on the UI language. The story's own language is `project.story.language`.
- **Architecture:** the server owns all data (`server/storage.ts`, `$DATA_DIR`). The app keeps a working copy and syncs with revisions + SSE (`src/store.tsx`); concurrent changes are merged with `src/lib/merge.ts`. Server-side changes go through `mutateProject()` so the app updates live.
- **Shared code** in `src/lib` (prompts, imageJobs, sanitize, layouts, migrate, i18n) is used by the app *and* the server – keep it free of browser-only APIs at import time.
- **MCP tools** live in `server/mcp.ts`. When adding app features that Claude should use, add a tool there too.
- Data model changes: bump `Project.version` and add a step to `src/lib/migrate.ts` (applied when the server loads the project and on backup import).
- Deleting characters, world entries, variants, status snapshots or arcs goes through `src/lib/projectOps.ts` (app and MCP), so panel references (`variantIds`, system window status refs, `parentId`, `arcId`) stay consistent. The look of a character/world entry in a panel comes from `characterLook()` / `worldLook()` there.
- `project.story.format`: `webtoon` (chapter = one vertical strip, pages are its sections, per-panel `strip` settings in `src/lib/strip.ts`) or `pages` (layouts in `src/lib/layouts.ts`). Rendering, image aspect ratio, export and LLM rules depend on it.
- `project.story.palette`: `bw` or `color`. Image prompts (`imageRules()` in `src/lib/prompts.ts`) and the renderer's grayscale filter depend on it.
- Image backends (`settings.imageBackend`, per-request `backend`): `fal` (`server/fal.ts`, Nano Banana) or `comfyui` (`server/comfy.ts`, local FLUX 3 Klein, free). Klein draws every sentence literally, so `buildImageJob(…, 'klein')` uses `kleinPanelPrompt()` (short, scene first, `story.localArtStyle`) `kleinSheetPrompt()` / `kleinWorldPrompt()` for reference images, and `kleinRefTags()` (`<ref_image_N>` instead of "reference image N+1"). Panels of things and places (`detail`/`establishing` without characters) get the style without its sentences about faces, otherwise Klein draws eyes into them. Docker reaches the host's ComfyUI only with `compose.comfy.yaml` (host network).
- Prompt rewriting (`settings.promptRewrite`, per-request `rewrite`): before an image job is built, `server/promptWriter.ts` lets the story AI turn the user's texts (any language, often complaints) into concrete English picture descriptions; for a refine it also sees the current image. It works on a copy of the project, never changes stored texts, and falls back to the original text on errors. MCP calls pass `rewrite: false`, because Claude already writes image-model English.
- Speakers get an open mouth: `speakingRule()` in `src/lib/prompts.ts` adds it to new panel prompts from the dialogue (skipped when the description mentions the mouth or a view from behind).
- Performance: thumbnails load `/api/images/<id>?thumb` (480 px WebP, cached in `$DATA_DIR/thumbs`); only canvases, the lightbox and the main gallery image load originals. After a remote change `reuseUnchanged()` (`src/lib/merge.ts`) keeps unchanged objects, so canvases depend on `page`, `project.story` and `project.characters`, never on the whole `project`.
- Page canvases (editor and reader) get their images and context from `src/views/pageDrawing.ts`: images appear one by one, failed ones are retried (`imageElement()` never caches a failure), and the canvas lives in main memory (`willReadFrequently`), because a full or reset graphics card – normal while ComfyUI runs – empties GPU canvases.
- Reading mode (`src/views/Reader.tsx`): read-only endless scroll over all chapters whose panels all have an image; draws sections with the export renderer (`editorMarks: false`) only near the screen.
- Image models must never render text: speech bubbles, SFX and system windows are drawn by `src/lib/render.ts`.
- Layout sketches (`Panel.sketch`, `buildSketchJob` in `src/lib/imageJobs.ts`, `runSketchJob` in `server/fal.ts`) run on `settings.sketchModel` with FLUX-style `image_size`. They are shown in the editor only (never exported) and are **never** sent to the image model – as a reference they pulled the art towards their own detailed storybook style. Content changes go through `markVisualChange()` (projectOps) so image and sketch get marked outdated.
- Speaker markers (`Panel.speakerPos`, character ID → 0..1 position in the panel) are dragged in the editor (`PageCanvas`, only on the selected panel) and never exported. `drawBubble` aims speech tails and thought circles at the marker and auto-placed bubbles sit next to it. Without a marker, the only person in a panel gets a plain bubble (no tail), and a speaker who is not in the panel points at the nearest side edge.
- Bubble chains (`Dialogue.chain`): a bubble joined to the previous one of the same speaker and kind – placed below it, connected by a bridge (speech) or a small circle (thought), never with its own tail. Use them for longer natural sentences instead of chopping lines into fragments.
- Brand colors live as CSS variables at the top of `src/styles.css`.

## Claude CLI backend

`server/claudeCli.ts` runs `claude -p --output-format json --system-prompt-file … --tools "" --safe-mode --strict-mcp-config --no-session-persistence --max-turns 1` in an empty temp dir, prompt via stdin. Never use `--bare` (it ignores OAuth/subscription login). Note that `--safe-mode` also disables MCP servers. `ANTHROPIC_API_KEY` is stripped from its env on purpose.
