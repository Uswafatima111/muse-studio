# Muse Studio

**Your imagination, in motion.** Muse Studio is a conversational creative workspace that turns natural language into generated images and video through the official fal Agent SDK.

## Version 1

- Conversational creative workspace with responsive sidebar and example prompts
- Natural-language image and video requests routed through fal Agent (the agent chooses the generation workflow)
- Real SDK snapshot streaming with activity states and inline image/video results
- Follow-up turns tied to the previous fal response
- Reference image upload to fal storage and `input_image` context
- Browser-local conversation history, including media URLs
- Download links, error feedback, loading states, and retry affordance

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

The client UI lives in `app/page.tsx`. It stores conversation state in `localStorage` and posts prompts to `app/api/agent/route.ts`. That Node.js route creates a server-side fal client with `FAL_KEY`, uploads optional reference images through fal storage, and invokes `agent.stream()` with the prompt and an optional `previous_response_id`. It relays full response snapshots to the browser over Server-Sent Events. The browser replaces its current assistant snapshot on each event and renders artifact file URLs as images or videos.

Generated files are hosted by fal and may expire under the account’s CDN retention settings. Conversation history is local to the browser and has no account sync. Video generation depends on the agent’s available models and account access. fal Agent is currently alpha; media generation may incur charges. The app does not call a model endpoint directly.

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
- The Agent SDK transport and response mapping have not been verified against a live request. No paid generation was submitted during implementation.
- Follow-ups use `previous_response_id` continuity. Conversations are not synced to fal account conversation records by the app.
- Reference image uploads are sent to fal CDN and are subject to fal retention policies. The app accepts images as `input_image`; editing quality and model availability need a live generation to verify.
- Saved media URLs can expire according to fal CDN retention.
- Video response rendering is implemented for artifacts whose MIME type is `video/*`; actual video generation depends on account model access and has not been verified.
- No user authentication, database, model picker, or shared workspace is included in Version 1.

## Zero-cost use

fal Agent access does not require a credit plan, but image and video model runs are billable. fal documents Agent reasoning and related non-generation features as free, and offers complimentary credits to select applicants; selection is not guaranteed. Do not add a key or submit generation requests if the budget must remain strictly zero. See [fal Agent access and pricing](https://fal.ai/docs/documentation/agent/access-and-pricing).

## Local verification

- `npm run typecheck` — passed.
- `npm run build` — passed.
- `npm test` — passed, 12 tests covering snapshot serialization, clarification rendering, approval payloads, answer-and-resume streaming, local history deletion and image-data exclusion, retry submission, and API error fallbacks.
- Tests use local fixtures and a mocked Agent client. They do not call fal and do not verify live image or video generation, actual SDK authentication, or model availability.

## SDK reference

Implementation follows fal’s [Agent SDK quickstart](https://fal.ai/docs/documentation/agent/sdk/quickstart), [SDK overview](https://fal.ai/docs/documentation/agent/sdk), [client configuration](https://fal.ai/docs/documentation/agent/sdk/configuration), [response methods](https://fal.ai/docs/documentation/agent/sdk/responses), [input guidance](https://fal.ai/docs/documentation/agent/sdk/inputs), and [media guidance](https://fal.ai/docs/documentation/agent/sdk/media). The SDK is alpha and currently documented as `@fal-ai/client@1.11.0-alpha.4`.
