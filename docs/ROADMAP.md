# Roadmap

Rough priority order. This is a personal tool – no outside contributions; fork it if you need something different.

## Consistency strategy

**Today:** one character sheet per character (or per variant: age, outfit) goes to the edit model with every panel, together with location/object images (or their variants), the previous panel for continuity and up to 3 style reference images.

**Next: LoRA per character (hybrid).**

1. Before training anything, compare base models for black-and-white manga: send the same ~5 manga prompts without a LoRA to 2–3 candidates (e.g. FLUX 3 Klein, Qwen Image, FLUX.2) and train only on the winner. LoRAs don't transfer between base models, and the FLUX/Qwen families lean towards color and photorealism.
2. Per character, generate 25–40 strictly curated black-and-white images (poses, angles, expressions) with the good image model and train a LoRA on fal (roughly $1.50–4.30 per run depending on the base model).
3. Single-character panels then use the LoRA (≈ 1–4 ¢ per image); multi-character panels and repairs keep using the edit model with references.

## Backlog

1. **LoRA pipeline**
   - "Dataset" view per character: generate and curate images, build the ZIP, start the fal trainer (e.g. `blackforestlabs/flux-3/klein/base/trainer` or `fal-ai/qwen-image-2512-trainer`).
   - Store LoRA URL and trigger word on the character.
   - In `panelGen`, choose the endpoint per panel: exactly one character with a LoRA → LoRA endpoint, otherwise Nano Banana edit.
2. **Character state per chapter** (injuries, temporary changes) as overrides that feed into panel prompts. Ages and outfits are covered by variants.
3. **System window styles** – more frame designs (e.g. quest, appraisal) chosen per window; optional per-project default.
4. **Pan and zoom the image inside a panel** (currently always "cover", centered).
5. **Speech bubble tail direction** per bubble (currently points roughly to the panel center); vertical text option.
6. **Page thumbnails** in the page list; drag and drop for pages.
7. **Multiple projects** instead of one.
8. **Cancel running jobs** (AbortSignal to `fal.subscribe` / `/api/llm`); parallelization with a limit.
9. **Real costs** from fal responses instead of the per-image estimate.
10. **Spread export** as PDF or CBZ.
11. **Structured outputs** for the Claude backends (`--json-schema` for the CLI, `output_config.format` for the API) to remove JSON parse failures.
12. **Clean up orphaned image files** (images that are no longer referenced after deletes/undo).
13. **More interface languages** (see "Languages" in the README).
14. **More MCP tools**, e.g. running the in-app impact check or exporting pages.

## To verify against real models

- Image quality and consistency of Nano Banana 2 in black-and-white style.
- Completeness of LLM answers for large chapters.
- Whether `anthropic/claude-sonnet-5.5` is a valid model ID via fal `openrouter/router`.
