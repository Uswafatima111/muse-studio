# Muse Studio

**Your imagination, in motion.** Muse Studio is a local-first creative workspace with a conversational fal Agent workflow and an optional keyless Pollinations Classic text-to-image provider.

## Version 1

- Conversational creative workspace with responsive sidebar and example prompts
- fal Agent requests, streaming snapshots, and rendering for media artifacts the Agent actually returns
- Real SDK snapshot streaming with activity states and inline image/video results
- Follow-up turns tied to the previous fal response
- Reference image upload to fal storage and `input_image` context
- Browser-local conversation history, including media URLs
- Download links, error feedback, loading states, and retry affordance
- Warm espresso and coffee interface with electric-blue interactive accents
- Explicit provider selection, saved appearance preferences, conversation export and clear-history confirmation
- Media library derived from generated media already present in saved conversations
- About view with provider acknowledgements and capability notes
- Butter cream and golden cream theme options, warm local artwork studies, and responsive reference-image previews
- Local display-name profile (not authentication); no passwords are collected or stored
- Approximate prompt, response, conversation, and session token estimates; provider token usage is not exposed by the current UI integration

## Version 2

- User authentication and cloud-synced conversations
- Saved creative skills
- Advanced model selection
- Batch generation
- Audio and 3D generation
- Collaborative workspaces

## Stack

- Next.js App Router, React, TypeScript
- Tailwind CSS v4 (via `@tailwindcss/postcss`)
- `@fal-ai/client@1.11.0-alpha.4` Agent SDK
- Lucide React
- Designed for Vercel deployment

## Architecture

The client UI lives in `app/page.tsx`. It stores conversation state and appearance preferences in `localStorage`. The provider choice defaults to the existing fal Agent route at `app/api/agent/route.ts`. The Agent route keeps `FAL_KEY` server-side, uploads optional reference images through fal storage, invokes `agent.stream()`, and resumes pending answers through the SDK. Snapshots are relayed over Server-Sent Events.

The separate Pollinations Classic provider lives in `app/providers/pollinations-classic.ts`, behind `app/api/image/route.ts`. It is used only after the user explicitly selects **Pollinations image · keyless** in the composer. It calls `https://image.pollinations.ai/prompt/{encoded_prompt}?width=768&height=768`, validates that the HTTP response is an image, and returns its URL for the image card and download link. It does not use fal or an API key. Availability, access terms, and rate limits are controlled by Pollinations and may change.

fal artifacts may expire under account retention settings; Pollinations links may also become unavailable. The Media Library reflects these saved conversation URLs and is not cloud storage. fal Agent is alpha and model runs may incur charges. The app does not claim video generation is working; it can render actual video artifacts if the Agent returns them.

## Installation

Use Node.js 22.22 or later (the verified environment was Node 24.15.0).

```bash
npm install
```

Create `.env.local` from `.env.example`, then set:

```env
FAL_KEY=your_fal_agent_api_key
```

Create a fal API key with the **AGENT** permission preset. Keep the key only in `.env.local` locally and in Vercel project environment variables when deployed. Never prefix it with `NEXT_PUBLIC_`.

## Local development

```bash
npm run dev
```

Visit `http://localhost:3000`.

```bash
npm run typecheck
npm run build
npm start
```

## Deployment

Import the repository into Vercel, add `FAL_KEY` to the project’s environment variables for the deployment environments you use, then deploy with the default Next.js build settings. The Agent stream runs in the Node.js route runtime. Keep the API key server-side.

## Known limitations

- A real image or video generation requires a valid fal API key with Agent permission and may incur model-run charges. The project does not enforce a zero-cost account cap, so keep `FAL_KEY` unset to prevent API use.
- Pollinations Classic is a separate keyless text-to-image endpoint. The current app applies an in-process per-IP cooldown of 45 seconds and reports upstream rate limits. Availability, access terms, and rate limits are controlled by Pollinations and may change.
- Pollinations Classic only returns images. It does not support video generation or reference-image editing. Video and reference-image workflows remain on the existing fal Agent route and are unverified without live requests.
- The Agent SDK transport and response mapping have not been verified against a live request. No paid generation was submitted during implementation.
- Follow-ups use `previous_response_id` continuity. Conversations are not synced to fal account conversation records by the app.
- Reference image uploads are sent to fal CDN and are subject to fal retention policies. The app accepts images as `input_image`; editing quality and model availability need a live generation to verify.
- Saved media URLs can expire according to fal CDN retention.
- Video response rendering is implemented for artifacts whose MIME type is `video/*`; actual video generation depends on account model access and has not been verified.
- No user authentication, database, model picker, or shared workspace is included in Version 1.
- The Account view is a local demo profile only. There are no login or sign-up credentials, server sessions, identity verification, or recovery. Adding genuine authentication requires selecting and configuring an authentication backend.
- Token counts use a rough local character-based estimate (about four characters per token). They are not provider usage metadata and should not be treated as exact billing counts.
- Reference image bytes are stored in this browser’s IndexedDB. Conversation text and attachment IDs and metadata are stored in localStorage; exports include attachment metadata but not image bytes. Existing inline image attachments are migrated to IndexedDB when conversations reopen. If browser storage is blocked, unavailable, or out of quota, an image may not persist and the app reports the problem; missing images are shown as unavailable.
- A failed fal status check is shown as unavailable, not as proof that `FAL_KEY` is missing. The composer lets requests proceed in this state, and the server still checks credentials before invoking the Agent.

## Zero-cost use

fal Agent access does not require a credit plan, but image and video model runs are billable. fal documents Agent reasoning and related non-generation features as free, and offers complimentary credits to select applicants; selection is not guaranteed. Do not add a key or submit generation requests if the budget must remain strictly zero. See [fal Agent access and pricing](https://fal.ai/docs/documentation/agent/access-and-pricing).

## Local verification

- `npm run typecheck` — passed.
- `npm run build` — passed.
- `npm test` — passed, 31 tests covering SDK snapshot and question handling, answer-and-resume streaming, retry and error behavior, local history, attachment migration and storage failures, reference-image request compression, preference normalization, derived library media, and mocked Pollinations URL, response, rate-limit, and failure handling.
- Tests use local fixtures and a mocked Agent client. They do not call fal and do not verify live image or video generation, actual SDK authentication, or model availability.

The exact supplied official camera emblem is stored at `public/muse-studio-logo.webp` and shown proportionally on a warm cream tile. Its source bytes are PNG, so Next serves this requested `.webp` path with the correct `image/png` response type without changing the image.

Pollinations Classic usage follows the [official Quick Start](https://gen.pollinations.ai/docs/tag/quick-start): the Classic endpoint is keyless and currently documents one new image per 45 seconds per IP.

## SDK reference

Implementation follows fal’s [Agent SDK quickstart](https://fal.ai/docs/documentation/agent/sdk/quickstart), [SDK overview](https://fal.ai/docs/documentation/agent/sdk), [client configuration](https://fal.ai/docs/documentation/agent/sdk/configuration), [response methods](https://fal.ai/docs/documentation/agent/sdk/responses), [input guidance](https://fal.ai/docs/documentation/agent/sdk/inputs), and [media guidance](https://fal.ai/docs/documentation/agent/sdk/media). The SDK is alpha and currently documented as `@fal-ai/client@1.11.0-alpha.4`.

The current interface samples the supplied emblem's dominant colors directly: butter #FFF2A7, center gold #E5D686, and olive-gold #7F6500. Main UI text uses a darker olive-brown for contrast. The opening screen uses the free Fredoka font for its MUSE STUDIO title, with rounded system fallbacks. The account entry is a local sign-in/profile demo toggle only; it stores a display name and signed-in display state, never a password, and provides no authentication.
