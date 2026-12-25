<p align="center">
  <img src="public/brand/byte-kitsune-glyph-silver.svg" width="96" alt="Byte Kitsune" />
</p>

<h1 align="center">Manga Studio</h1>

<p align="center">
  Develop your own manga or webtoon with AI – story, characters, world, storyboards and finished pages.<br/>
  A <strong>Byte Kitsune</strong> project · free for personal, noncommercial use
</p>

---

Manga Studio is a local web app for people who have a manga story in their head but can't draw. You keep a story bible, characters and world entries, let an LLM draft chapters as storyboards, generate consistent panels with image models, and export real manga pages – speech bubbles, SFX and layout are rendered by the app itself, so the image models never have to draw text.

- **Black and white or colour** – per project: ink and grayscale, or full colour.
- **Speaker markers** – drag a marker onto each speaking character; bubble tails and thought circles point at them, in any direction. Someone alone in the panel gets a plain bubble without a tail.
- **Bubble chains** – two connected bubbles of the same speaker for longer sentences (⛓ in the panel inspector).
- **Layout sketches** – rough pencil sketches of panels on a cheap model (FLUX.2 [klein] 9B, ≈ $0.006 each) to check composition before paying for real images. They are for planning only and never sent to the image model.
- **Consistency first** – every character gets a character sheet that is sent as a reference with every panel, together with the location/object images, the previous panel and optional style reference images.
- **Variants** – characters (ages, outfits, forms) and objects (e.g. potion grades) can have variants with their own reference images; a variant is drawn from the base image so the design stays the same, and each panel picks the look it shows.
- **Status windows** – status snapshots per character (levels, attributes, skills, hidden fields) and a *system window* element that the app draws as a game-UI frame, for LitRPG/isekai stories.
- **Arcs and world structure** – chapters belong to arcs with an in-story time frame; world entries can be nested (village → kingdom → continent).
- **The story doesn't have to be finished** – work chapter by chapter along a rough arc; “What happens next?” suggests directions.
- **Impact check** – change something on a page and the AI proposes adjustments to the following panels and later chapter goals; accept each one individually.
- **Webtoon or pages** – per project: a vertical scroll strip (panel shape, white space for pacing, slanted edges; bubbles can sit in the gaps; exported as 800 px slices) or printed-style pages with layouts focused on large, full-width panels, slanted dividers, full-bleed splashes and small insets (right-to-left or left-to-right). Draggable speech bubbles, PNG/ZIP export.
- **Works with Claude Code** – an MCP endpoint lets Claude develop the story with you and maintain characters, world, storyboards and images directly in the app.

## Quick start

### Docker (recommended)

```bash
cp .env.example .env        # optional: tokens/keys, see below
docker compose up -d --build
```

Open <http://localhost:5173>, go to **Settings**, enter your [fal.ai](https://fal.ai) key (stored on the server, or set `FAL_KEY` in `.env`) and pick a story AI backend.

Useful commands: `npm run docker:logs`, `npm run docker:down`, and `npm run docker:dev` for a hot-reloading dev container.

### Without Docker

Requires Node.js ≥ 22.18.

```bash
npm install
npm run dev                 # dev server with backend API on http://localhost:5173
# or
npm run build && npm start  # production server
```

Data is stored in `./data` (override with `DATA_DIR`).

```bash
```

## AI backends

Images go through **fal.ai** (default: Nano Banana 2, with up to 14 reference images) or, if you pick it in **Settings → Image models**, through a **local ComfyUI** with FLUX 3 Klein (see below). For the story AI (chapter drafts, page rewrites, impact check, summaries, fleshing out characters and world) you choose in **Settings → Story AI**:

| Backend | What you need | Billing |
|---|---|---|
| **Claude CLI** | [Claude Code](https://code.claude.com) installed and logged in with your Claude subscription | your subscription |
| **Claude API** | an Anthropic API key (in the browser or as `ANTHROPIC_API_KEY` on the server) | per token |
| **fal / OpenRouter** | only the fal key | per token via fal |

All AI calls run through the app's Node backend, so the app needs `npm run dev`, `npm start` or Docker – not a static file host. API keys never reach the browser.

### Local images with ComfyUI

With **Settings → Image models → ComfyUI local** images and sketches run on your own GPU with FLUX 3 Klein and cost nothing (about 15–30 s per image on an RTX 3080). You need a running [ComfyUI](https://github.com/comfyanonymous/ComfyUI) (0.42 or newer) with these files in its `models/` folders (names can be changed in the settings): `diffusion_models/flux3-image-klein-int8-convrot.safetensors`, `text_encoders/qwen3vl_4b_int8_convrot.safetensors`, `vae/flux2-vae.safetensors`. The settings page checks the connection and the files.

Klein draws every sentence literally, so it gets its own short prompt: scene first, the characters tied to their sheets (`<ref_image_N>`), and the **short art style** from the story bible instead of the long one. Keep that short style free of mood phrases like "speed lines in action moments" – Klein puts them into every picture. MCP image tools take `backend: "fal" | "comfyui"` to override the setting per call.

ComfyUI usually listens on `127.0.0.1` only, which a container cannot reach. Start Docker with the host network override (the app then binds to `127.0.0.1` itself):

```bash
docker compose -f compose.yaml -f compose.comfy.yaml up -d --build
# or COMPOSE_FILE=compose.yaml:compose.comfy.yaml in .env
```

### Claude CLI in Docker

The image ships with Claude Code. Log it in once, either way works:

1. **Token (recommended):** run `claude setup-token` on your machine and put the token into `.env` as `CLAUDE_CODE_OAUTH_TOKEN=…`, then `docker compose up -d`.
2. **Interactive:** `docker compose exec app claude`, then `/login`. The login is kept in the `claude-config` volume.

The CLI runs with a custom system prompt, without any tools, plugins, MCP servers or `CLAUDE.md`, in an empty temporary directory, so it only generates text. If `ANTHROPIC_API_KEY` is set, it is deliberately hidden from the CLI so it doesn't switch to API billing (opt in with `CLAUDE_CLI_USE_API_KEY=1`).

> **Personal use only.** The Claude CLI backend uses *your* subscription. Run the app for yourself – don't host it for other people. That's also why the server only listens on localhost by default.

### Costs

Costs are tracked per project (top right). Images are estimated from the price per image in the settings (local ComfyUI images count as $0); text costs come from the API usage or the list price reported by the CLI. Rough numbers from real planning: setting up three characters plus the style ≈ $25–40 once, a 20-page chapter (~100 panels) ≈ $30 with Nano Banana 2.

## Workflow

1. **Story** – title, story language, premise, rough arc and art style. None of it has to be final.
2. **Characters** – describe the appearance as concretely as possible (or let the AI flesh out a rough idea), then **generate a sheet** (turnaround + expressions). Mark the best version as main sheet (★); **Refine** edits the main sheet. You can also upload your own images.
3. **World** – locations, factions, objects, creatures, lore and rules. Visual entries can get a reference image.
4. **Chapters** – write a goal and let the AI **draft the chapter as a storyboard**: pages with panels (description, shot, characters, locations, dialogue, SFX).
5. **Chapter editor** – click a panel to open the inspector: edit content, generate 1–4 image variants with all references, refine, pick a variant. Drag speech bubbles on the page. **Check impact** compares the chapter with the last sync and proposes follow-up changes. Panels whose content changed after their image was generated get an orange corner.
6. **Export** – a single page as PNG or the whole chapter as ZIP (1200 × 1700 px).

### Writing for the image model

You can type descriptions and **Refine** wishes in any language and simply say what bothers you ("she smiles, that doesn't fit"). Before every image the story AI turns your text into an exact English picture description; for a refine it also looks at the current image. Your own texts stay unchanged. This takes a few seconds per job and can be turned off in **Settings → Image models**. If the story AI is not available, your original text is used and the image note says so.

### Reading mode

**📖 Read** in the top bar shows all finished chapters (every panel has an image) as one endless scroll without any editing tools. It remembers where you stopped; Esc closes it.

## Working with Claude Code (MCP)

Manga Studio exposes an [MCP](https://modelcontextprotocol.io) endpoint at `/mcp`. Connect Claude Code once:

```bash
claude mcp add --transport http manga-studio http://localhost:5173/mcp
```

(The exact command for your setup is shown under **Settings → Claude Code (MCP)**.)

Then just talk to Claude, e.g. *"Let's develop the main cast together and put them into Manga Studio"*, *"Draft chapter 2 as a storyboard with 6 pages"* or *"Generate sheets for all characters and show them to me"*. Claude can:

- read and edit the story bible, characters, world entries, chapters, pages and panels,
- generate character sheets, world images and panel images – and look at the results (`view_image`) to judge consistency,
- pick main sheets and selected panel images.

Changes show up live in an open app tab. If you edit the same project in the browser at the same time, both sides' changes are merged (three-way merge per field and per list item).

Image generation via MCP costs money just like in the app (≈ $0.08 per image at 1K). Long jobs such as `generate_missing_panel_images` can take several minutes.

## Data & privacy

- Project, images, generation settings and API keys live on the server in `data/` (Docker: the `manga-data` volume) and are saved automatically. Several browser tabs and MCP clients can work on the project at the same time.
- **Settings → Download backup** creates a ZIP with `project.json` and all images. Back up the volume or make ZIP backups regularly.
- API keys are stored in `data/secrets.json` (or come from environment variables) and are never sent to the browser or included in backups.
- The server listens on localhost only. Anyone who can reach it can use your keys and Claude login – don't expose it to a network.

## Languages

- **Interface:** English and German, switchable in the settings (default: browser language).
- **Story:** independent of the interface – set the *story language* in the story bible and the AI writes descriptions, dialogue and summaries in it. Prompts to the models are always English.

Adding an interface language: copy `src/i18n/locales/en` to `src/i18n/locales/<code>`, translate the strings and register the locale in `src/i18n/index.ts`. TypeScript reports missing or extra keys at build time.

## Project structure

| Path | Content |
|---|---|
| `src/types.ts` | Data model: project → characters / world / chapters → pages → panels → dialogue; settings |
| `src/store.tsx` | State, sync with the server (revisions, live updates, merge), undo, jobs |
| `src/i18n/` | Translations and the `t()` helper |
| `src/lib/api.ts`, `llm.ts` | Client for the backend API |
| `src/lib/merge.ts` | Three-way merge used when the project changed elsewhere |
| `src/lib/prompts.ts` | All prompts and the chapter diff for the impact check |
| `src/lib/imageJobs.ts` | Builds image jobs: prompt + references (sheets, location image, previous panel) |
| `src/lib/layouts.ts`, `strip.ts`, `render.ts` | Page layouts, webtoon strip geometry and the canvas renderer for pages, strips, bubbles and SFX |
| `src/lib/migrate.ts` | Upgrades older projects and backups |
| `server/` | Node backend: storage, sync events, image generation (fal, local ComfyUI), story AI (fal / Anthropic SDK / Claude CLI), backups, MCP server |
| `Dockerfile`, `compose*.yaml` | Production and dev containers |

`npm run typecheck` checks both the app and the server. See [docs/ROADMAP.md](docs/ROADMAP.md) for planned features such as LoRA training per character.

## Branding

The UI uses the Byte Kitsune “Digital Ice” palette (base `#0B0B0F`, silver accent `#94A3B8`, cyan glow `#22D3EE`) with Space Grotesk and JetBrains Mono, all self-hosted. Rebranding a fork means changing the variables at the top of `src/styles.css` and replacing `public/brand/` and `public/favicon.svg`.

## Contributing

This is a personal tool that is built exactly the way I need it, so **pull requests and feature requests are not accepted**. If you want something different, fork it and make it yours – that's what the license is for.

## License

[PolyForm Noncommercial 1.0.0](LICENSE) – source-available, not open source in the OSI sense.

- ✅ Use it privately, for hobby projects, research or at noncommercial organizations.
- ✅ Fork and modify it, and share your fork for noncommercial purposes (keep the license and the `Required Notice` line).
- ❌ Any commercial use – selling it, offering it as a paid service, or using it in a company. For anything else, ask.

The **Byte Kitsune** name and logo (`public/brand/`, `public/favicon.svg`) are not licensed for reuse – see [public/brand/NOTICE.md](public/brand/NOTICE.md). Please replace them in forks that you publish.

Fonts: Space Grotesk, JetBrains Mono, Bangers and Comic Neue under the SIL Open Font License 1.1 (via Fontsource).
