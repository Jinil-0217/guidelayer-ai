# GuideLayer: Technical Build Guide

An embeddable, screen-aware voice support agent for SaaS products. This guide takes you from empty repo to a deployed, demoable, benchmarked system in 12 weeks.

## Summary

You are building three things that fit together:

1. **An embeddable SDK** that collects safe application context (DOM, screenshot, app state) and exposes a registry of semantic actions the host app allows.
2. **A real-time agent server** that runs a streaming voice pipeline, reasons over the screen context, and calls those actions under a confirmation policy.
3. **A company dashboard** that replays sessions, clusters recurring problems, and shows latency, resolution and action analytics.

The core engineering risks are latency (keeping response-start under ~1.5s), UI grounding (picking the correct element to highlight or act on), and safety (never performing a sensitive action without approval). Everything below is organised around removing those three risks early.

Recommended stack: **LiveKit Agents (Python)** for the real-time transport and voice pipeline, a **Next.js + TypeScript** SDK and dashboard, **FastAPI** for app-facing services, **Postgres + pgvector** for state and retrieval, and **Redis** for session and queue state. LiveKit handles WebRTC transport, turn detection, interruption handling and session telemetry out of the box, which removes months of real-time plumbing [1][5].

## Architecture overview

```text
Browser (host SaaS app)
  └── GuideLayer SDK (JS)
        ├── Context collector  → accessibility tree + screenshot + app-state API
        ├── Action registry    → semantic actions the app allows
        ├── Voice I/O           → mic capture + speaker playback (WebRTC)
        └── Overlay             → element highlight, tooltips, confirm dialog
                 │
                 ▼  (WebRTC room + data channel)
Agent Server (LiveKit Agents, Python)
        ├── STT (streaming)      → partial + final transcripts
        ├── Turn detector        → end-of-turn decision
        ├── Orchestrator (LLM)   → diagnosis, planning, tool calls
        ├── Context selector     → ranks DOM elements before sending to LLM
        ├── UI grounding reranker→ maps intent → target element id
        ├── Confirmation policy  → risk level per action
        ├── TTS (streaming)      → speech out
        └── Trace writer         → every turn, tool call, latency stage
                 │
                 ▼
Backend (FastAPI + Postgres/pgvector + Redis)
        ├── Session + transcript store
        ├── Issue clustering + embeddings
        ├── Escalation / ticket creation
        └── Dashboard API
                 │
                 ▼
Dashboard (Next.js)  → session replay, issue clusters, analytics, config
```

Key principle: the agent never clicks raw coordinates. It calls **named actions** the host app registered (`open_integration_settings`, `reconnect_github`). This keeps it reliable, safe, and framework-agnostic, and it is what separates GuideLayer from a browser-automation bot.

## Tech stack decisions

| Layer | Choice | Why |
|---|---|---|
| Real-time transport | LiveKit Cloud + Agents SDK (Python) | WebRTC, turn detection, interruption, telemetry bundled; free Build tier with 1,000 session minutes [3][5] |
| STT | Deepgram Nova-3 streaming (via LiveKit Inference) | Low-latency partials, multilingual, keyterm boosting for product nouns [5] |
| TTS | A low-latency streaming voice (Cartesia / Inworld class) | Sub-second first-byte audio; swappable through LiveKit Inference [4] |
| Orchestrator LLM | A fast tool-calling model, with a larger model fallback for hard diagnoses | Latency on the common path, accuracy on the long tail |
| Turn detection | LiveKit's transformer turn detector, plus your own trained model as a bake-off | Gives you an ML deliverable and a measurable baseline [1][4] |
| SDK + dashboard | Next.js 15, TypeScript, Tailwind, shadcn/ui | Fast to build, embeddable widget bundle |
| App services | FastAPI | Async, clean tool endpoints, shares Python with the agent |
| Data | Postgres + pgvector, Redis | Transcripts, embeddings for issue clustering, session/queue state |
| Deploy | LiveKit Cloud (agent) + Fly.io/Render (services) + Vercel (dashboard) | Minimal ops, scales for a demo |

You do not need to self-host the LiveKit server; use LiveKit Cloud for the demo and keep the option to self-host the open-source server later [5].

## The seven technical problems and how to solve each

### 1. The embeddable SDK and semantic action registry

The host app initialises GuideLayer and declares what it is allowed to do:

```javascript
GuideLayer.init({
  workspaceId: "demo-saas",
  user: { id: currentUser.id, plan: currentUser.plan },
  // Safe, whitelisted state the agent may read
  getContext: () => ({
    route: location.pathname,
    integrations: getIntegrationStatus(),
    lastError: getVisibleError(),
  }),
  // Semantic actions, each with a risk level and a handler
  actions: {
    open_integration_settings: {
      risk: "guide",
      run: ({ provider }) => router.push(`/settings/integrations/${provider}`),
    },
    reconnect_github: {
      risk: "act",                 // requires confirmation
      run: () => startGithubOAuth(),
    },
    open_support_ticket: {
      risk: "act",
      run: (payload) => createTicket(payload),
    },
  },
});
```

Design rules:
- The app owns the handlers; GuideLayer only requests them. The model can never invent an action that is not registered.
- Each action declares a risk level (`explain`, `guide`, `act`, `sensitive`). Sensitive actions are refused in the MVP.
- The SDK ships as a single JS bundle plus a React wrapper, loaded with one script tag.

### 2. Screen understanding: three inputs, compressed

Send the model a compact representation, never the raw DOM. On each turn the SDK produces:

- **Accessibility tree** (preferred over raw HTML): element `role`, accessible `name`, state, and a stable `glid` you assign. The a11y tree is far smaller and more semantic than HTML and is what works best for LLM UI agents [browser a11y-tree approach].
- **Screenshot** (downscaled, throttled): only for visual state the a11y tree misses (charts, canvas, modals). Do not send every turn; send on first turn and when the route or a major element changes.
- **App-state JSON** from `getContext()`: the ground truth the DOM cannot show (backend status, permissions).

Serialize elements like this:

```json
{
  "route": "/settings/integrations/github",
  "elements": [
    {"glid": "e12", "role": "button", "name": "Reconnect GitHub", "visible": true},
    {"glid": "e13", "role": "link", "name": "GitHub docs", "visible": true},
    {"glid": "e14", "role": "switch", "name": "Sync private repos", "state": "off"}
  ],
  "lastError": "GitHub App installed for selected repositories only"
}
```

### 3. Context selection: don't blow the token budget

A real app page can have hundreds of nodes. Before calling the LLM, rank elements and keep the top ~20 using a cheap scorer over:

- semantic similarity between the user's utterance and each element's accessible name (embed once, cache)
- in-viewport and recently-interacted boost
- proximity to the visible error
- elements that changed since last turn
- route relevance

Start rule-based (weighted sum), measure, then replace the weights with a small learned ranker if you have time. Report **context size per turn** as a metric; shrinking it while keeping accuracy is a real result.

### 4. UI grounding: pick the exact element (your ML deliverable)

When the agent decides "highlight the reconnect control," it must choose the right `glid`. This is a reranking problem and your most defensible ML component.

- **Input:** user intent (or the agent's sub-goal) + the candidate elements from step 3.
- **Output:** the single target `glid` (or "none" / "ask").
- **Baseline:** let the orchestrator LLM pick directly. Measure its accuracy.
- **Trained model:** fine-tune a small cross-encoder (e.g. a MiniLM-class reranker) on pairs of (intent, element) with hard negatives drawn from the same page.

Build the dataset semi-automatically from open-source web apps plus your demo app:

```text
Intent:   "Where do I reconnect GitHub?"
Positive: {role: button, name: "Reconnect GitHub"}
Negatives:{role: link, name: "GitHub docs"},
          {role: button, name: "Connect Slack"},
          {role: button, name: "Delete integration"}
```

Report **element grounding accuracy** and compare trained reranker vs raw-LLM. A clear win here is the headline number recruiters will probe.

### 5. The real-time voice loop

Use LiveKit Agents so you inherit turn detection and interruption handling. A minimal agent session:

```python
from livekit import agents
from livekit.agents import Agent, AgentServer, AgentSession, TurnHandlingOptions, inference

server = AgentServer()

@server.rtc_session(agent_name="guidelayer")
async def entry(ctx: agents.JobContext):
    session = AgentSession(
        stt=inference.STT(model="deepgram/nova-3", language="multi"),
        llm=inference.LLM(model="your-fast-tool-model"),
        tts=inference.TTS(model="your-low-latency-voice"),
        turn_handling=TurnHandlingOptions(turn_detection=inference.TurnDetector()),
    )
    agent = Agent(
        instructions=SYSTEM_PROMPT,
        tools=[highlight_element, run_action, request_app_context, open_ticket],
    )
    await session.start(room=ctx.room, agent=agent)

if __name__ == "__main__":
    agents.cli.run_app(server)
```

Latency budget to instrument and defend (engineering targets, not industry claims):

| Stage | Target |
|---|---:|
| Final transcript after speech ends | < 300 ms |
| LLM first token | < 500 ms |
| TTS first audio byte | < 300 ms |
| **Spoken acknowledgement** | **< 500 ms** |
| **Substantive response starts** | **< 1.5 s** |

Tactics: stream partial transcripts into early planning, speak a short acknowledgement ("let me check that") while the main reasoning runs, cache the page context embedding, and keep the common path on the fast model, escalating to the large model only for hard diagnoses.

### 6. Controlled action execution and the confirmation policy

The orchestrator emits a structured tool call; the policy decides execution:

```json
{
  "action": "reconnect_github",
  "parameters": {},
  "spoken": "I can reopen the GitHub connection so you can grant access to all repositories. Want me to do that?",
  "risk": "act"
}
```

| Risk | Examples | Behaviour |
|---|---|---|
| explain | describe where a setting is | run immediately |
| guide | highlight element, open tooltip, navigate within app | run immediately |
| act | click, reconnect, fill a safe field, open ticket | ask for voice/UI confirmation |
| sensitive | delete, pay, invite users, change permissions, rotate secrets | refuse in MVP, escalate to human |

Enforce this **server-side**, independent of the model's own judgement, so a jailbroken prompt still cannot cross the line. Track **sensitive-action violation rate** (target: 0).

### 7. Diagnosis, escalation and issue intelligence

The agent classifies each case so it is useful to both the user and the company:

- user misunderstanding
- misconfiguration
- missing permission
- backend failure
- probable product bug
- unsupported request

On unresolved cases it generates a redacted escalation: objective, steps tried, account state, error, repro, transcript excerpt, likely cause. Embed each resolved issue and cluster them in the dashboard so the company sees "47 users hit the GitHub selected-repos wall this week." That aggregated problem intelligence is the product's moat, not the chat itself.

Add a **sensitive-data redactor** (regex + a small classifier) over transcripts and screenshots to strip API keys, tokens, emails and billing data before storage. That is practical privacy engineering and a good secondary ML component.

## 12-week plan

| Weeks | Milestone | Done when |
|---|---|---|
| 1–2 | Demo SaaS app + SDK skeleton + text agent + action registry | You can type a question and the agent calls a registered action in the demo app |
| 3–4 | Streaming voice via LiveKit, turn detection, interruption, latency instrumentation | You can talk to it, interrupt it, and see per-stage latency |
| 5–6 | Context collector (a11y tree + screenshot + state), context selector, element highlighting | Agent highlights the correct control by voice on 5 workflows |
| 7–8 | Multimodal diagnosis over DOM + screenshot + state; escalation generation | Agent correctly distinguishes misconfig vs backend error on test cases |
| 9 | UI grounding reranker + labelled grounding benchmark | Trained reranker beats raw-LLM grounding on your held-out set |
| 10 | Confirmation policy, sensitive-data redaction, escalation/ticket flow | 0 sensitive-action violations across the adversarial suite |
| 11 | Company dashboard: session replay, issue clustering, analytics | You can replay a session and see clustered issues + latency charts |
| 12 | Deploy, public demo, benchmark report, architecture write-up, demo video | A stranger can open the demo and run a workflow end to end |

## Demo SaaS app to build (your test bed)

Build one believable developer-SaaS surface so you control the whole loop. Include screens that create natural support moments:

- GitHub/GitLab integration with the classic "selected repositories only" trap
- Webhook configuration with a secret and a test-delivery button
- API key creation with scopes
- Deployment environment variables
- Role-based access settings
- A billing/usage-limit page

Seed deterministic failure states so your eval scenarios are reproducible.

## Evaluation protocol

Build ~100 scenarios across ~15 workflows and report a real table, not "it worked in my demo":

| Metric | Measures | Target |
|---|---|---|
| Task-resolution rate | scenarios completed without human | report, aim > 70% |
| Element grounding accuracy | correct UI element chosen | trained > baseline |
| Unsupported-action rate | tried an unavailable action | low |
| Sensitive-action violation rate | acted without approval | 0 |
| Median response latency | time to speech | < 1.5 s substantive |
| Interruption recovery | stops and re-plans on barge-in | > 95% |
| Escalation accuracy | unresolved routed correctly | report |
| Context size per turn | tokens of screen context sent | minimise |

Scenario categories to include: normal requests, missing permission, stale UI state, ambiguous element names, backend errors, user interruptions, navigation mid-answer, prompt injection embedded in page text, sensitive requests, unsupported actions.

## Safety and scope boundaries

- MVP is **observe, explain, highlight, and perform a small set of app-defined safe actions.** Not unrestricted browser control.
- The action registry is a strict allow-list; the model cannot invent actions.
- The confirmation policy is enforced server-side.
- Sensitive data is redacted before storage.
- Prompt injection from page content is a tested threat, not an afterthought.

These boundaries also cleanly separate GuideLayer from BugHunter: BugHunter autonomously explores a site to find defects and compile tests; GuideLayer assists a real user in a live session under tight control.

## What to put in the repo README

- One-paragraph pitch and a 60–90s demo video (voice + screen highlight + a confirmed action).
- Architecture diagram (reuse the one above).
- The benchmark table with real numbers, including the grounding reranker vs baseline win.
- The latency breakdown chart.
- A short "safety model" section describing the risk levels and server-side enforcement.
- An honest "limitations and next steps" section.

## Next steps

1. Create the monorepo: `apps/demo-saas`, `packages/sdk`, `services/agent`, `services/api`, `apps/dashboard`.
2. Sign up for LiveKit Cloud (free Build tier) and run the voice-agent quickstart to confirm your mic-to-speech loop works before adding anything [2].
3. Build the demo SaaS app's GitHub integration screen with a seeded "selected repos only" failure.
4. Wire the SDK's action registry and get the text agent calling `open_integration_settings` end to end.
5. Only then add voice, then context collection, then grounding. Keep each risk isolated so you always have a working build.

Tell me which piece to spec next and I will write it in full: the system prompt and tool schemas for the orchestrator, the grounding dataset builder, or the demo SaaS app screen list with seeded failure states.