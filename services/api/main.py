from typing import Any, Literal

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field


ActionRisk = Literal["explain", "guide", "act", "sensitive"]
AgentIntent = Literal[
    "explain_issue",
    "show_fix",
    "request_action",
    "inspect_context",
    "fallback",
]


class ScreenViewport(BaseModel):
    width: int
    height: int


class ScreenAction(BaseModel):
    name: str
    description: str
    risk: ActionRisk


class ScreenElementRect(BaseModel):
    x: int
    y: int
    width: int
    height: int


class ScreenElement(BaseModel):
    id: str
    role: str
    name: str
    text: str
    action: str | None = None
    state: str | None = None
    tagName: str
    disabled: bool
    visible: bool
    occluded: bool = False
    rect: ScreenElementRect


class ScreenContext(BaseModel):
    workspaceId: str | None = None
    user: dict[str, Any] | None = None
    route: str
    title: str
    viewport: ScreenViewport
    app: dict[str, Any] = Field(default_factory=dict)
    actions: list[ScreenAction] = Field(default_factory=list)
    elements: list[ScreenElement] = Field(default_factory=list)


class AgentRespondRequest(BaseModel):
    question: str
    screenContext: ScreenContext


class AgentRespondResponse(BaseModel):
    message: str
    intent: AgentIntent
    highlightElementId: str | None = None
    requestedAction: str | None = None
    requiresConfirmation: bool = False
    confidence: float = Field(ge=0, le=1)
    reasoning: str


app = FastAPI(
    title="GuideLayer API",
    version="0.1.0",
    description="Backend API for the GuideLayer screen-aware support agent.",
    telemetry={
        "tracing": False,
        "metrics": False,
        "logs": False,
        "operation_spans": False,
        "auto_configure": False,
    },
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def read_root() -> dict[str, str]:
    return {
        "service": "guidelayer-api",
        "status": "ok",
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {
        "status": "healthy",
    }


@app.post("/agent/respond")
def respond_to_agent_request(
    request: AgentRespondRequest,
) -> AgentRespondResponse:
    question = normalize_question(request.question)
    github_context = read_github_context(request.screenContext)

    status = github_context.get("status", "unknown")
    available_repositories = to_int(
        github_context.get("availableRepositories"),
        default=1,
    )
    expected_repositories = to_int(
        github_context.get("expectedRepositories"),
        default=3,
    )
    missing_repositories = max(
        expected_repositories - available_repositories,
        0,
    )

    has_reconnect_action = has_action(
        request.screenContext,
        "reconnect_github",
    )
    has_reconnect_button = has_visible_element(
        request.screenContext,
        "github-reconnect-button",
    )
    has_warning = has_visible_element(
        request.screenContext,
        "github-access-warning",
    )

    if asks_to_show_fix(question):
        if status == "connected":
            return AgentRespondResponse(
                message=(
                    "The GitHub connection is already restored. I highlighted "
                    "the Reset demo control because there is no remaining "
                    "reconnect action."
                ),
                intent="show_fix",
                highlightElementId="reset-github-demo",
                requestedAction=None,
                requiresConfirmation=False,
                confidence=0.94,
                reasoning=(
                    "The user asked where to fix the issue, but the GitHub "
                    "context already reports a connected state."
                ),
            )

        return AgentRespondResponse(
            message=(
                "I highlighted Reconnect GitHub. That control starts the flow "
                "where you can grant the GitHub App access to all repositories."
            ),
            intent="show_fix",
            highlightElementId=(
                "github-reconnect-button" if has_reconnect_button else None
            ),
            requestedAction=None,
            requiresConfirmation=False,
            confidence=0.96,
            reasoning=(
                "The user asked where to fix the issue and the screen contains "
                "a visible reconnect control."
            ),
        )

    if asks_to_fix(question):
        if status == "connected":
            return AgentRespondResponse(
                message=(
                    "GitHub is already reconnected. All three expected "
                    "repositories are currently available."
                ),
                intent="request_action",
                highlightElementId="reset-github-demo",
                requestedAction=None,
                requiresConfirmation=False,
                confidence=0.95,
                reasoning=(
                    "The user asked to fix the issue, but the current app "
                    "context reports that the integration is already connected."
                ),
            )

        if not has_reconnect_action:
            return AgentRespondResponse(
                message=(
                    "I can see the GitHub access issue, but this screen has not "
                    "registered a reconnect action that I am allowed to run."
                ),
                intent="request_action",
                highlightElementId=(
                    "github-access-warning" if has_warning else None
                ),
                requestedAction=None,
                requiresConfirmation=False,
                confidence=0.88,
                reasoning=(
                    "The user asked for action, but the action registry did "
                    "not include reconnect_github."
                ),
            )

        return AgentRespondResponse(
            message=(
                "I found the registered reconnect action. It changes your "
                "GitHub connection, so I need your confirmation before running it."
            ),
            intent="request_action",
            highlightElementId=(
                "github-reconnect-button" if has_reconnect_button else None
            ),
            requestedAction="reconnect_github",
            requiresConfirmation=True,
            confidence=0.97,
            reasoning=(
                "The user asked the assistant to fix the issue. The screen "
                "context shows limited GitHub access and exposes a registered "
                "reconnect action with confirmation."
            ),
        )

    if asks_why_repositories_are_missing(question):
        if status == "connected":
            return AgentRespondResponse(
                message=(
                    "The problem is already resolved. The GitHub App can "
                    f"currently access all {expected_repositories} expected "
                    "repositories."
                ),
                intent="explain_issue",
                highlightElementId="github-access-restored",
                requestedAction=None,
                requiresConfirmation=False,
                confidence=0.95,
                reasoning=(
                    "The user asked why repositories are missing, but the "
                    "current GitHub context reports full access."
                ),
            )

        return AgentRespondResponse(
            message=(
                "The GitHub App was installed for selected repositories only. "
                f"It can currently see {available_repositories} of "
                f"{expected_repositories} expected repositories, so "
                f"{missing_repositories} repositories are missing. Reconnect "
                "GitHub and grant access to all repositories to restore them."
            ),
            intent="explain_issue",
            highlightElementId=(
                "github-access-warning" if has_warning else None
            ),
            requestedAction=None,
            requiresConfirmation=False,
            confidence=0.98,
            reasoning=(
                "The GitHub app context reports limited repository access and "
                "the screen contains the matching warning element."
            ),
        )

    if asks_what_agent_can_see(question):
        visible_elements = [
            element
            for element in request.screenContext.elements
            if element.visible
        ]

        return AgentRespondResponse(
            message=(
                f"I can see route {request.screenContext.route}, "
                f"{len(visible_elements)} tracked UI elements, and "
                f"{len(request.screenContext.actions)} registered actions. "
                f"The current GitHub integration status is {status}."
            ),
            intent="inspect_context",
            highlightElementId=None,
            requestedAction=None,
            requiresConfirmation=False,
            confidence=0.93,
            reasoning=(
                "The user asked what the agent can see, so the response "
                "summarises the compact screen context."
            ),
        )

    return AgentRespondResponse(
        message=(
            'I currently support this GitHub integration workflow. Try '
            '"Why are my repositories missing?", "Show me where to fix it", '
            'or "Fix it for me".'
        ),
        intent="fallback",
        highlightElementId=None,
        requestedAction=None,
        requiresConfirmation=False,
        confidence=0.72,
        reasoning=(
            "The question did not match the supported GitHub integration "
            "workflow intents."
        ),
    )


def normalize_question(question: str) -> str:
    return question.lower().replace("’", "'").strip()


def read_github_context(screen_context: ScreenContext) -> dict[str, Any]:
    github_context = screen_context.app.get("github")

    if isinstance(github_context, dict):
        return github_context

    return {}


def to_int(value: Any, default: int) -> int:
    if isinstance(value, int):
        return value

    if isinstance(value, float):
        return int(value)

    return default


def has_action(screen_context: ScreenContext, action_name: str) -> bool:
    return any(
        action.name == action_name
        for action in screen_context.actions
    )


def has_visible_element(
    screen_context: ScreenContext,
    element_id: str,
) -> bool:
    return any(
        element.id == element_id and element.visible
        for element in screen_context.elements
    )


def asks_to_show_fix(question: str) -> bool:
    show_words = ["show", "where", "highlight", "point"]
    target_words = ["fix", "reconnect", "button", "github", "control"]

    return contains_any(question, show_words) and contains_any(
        question,
        target_words,
    )


def asks_to_fix(question: str) -> bool:
    phrases = [
        "fix it",
        "fix this",
        "reconnect",
        "do it",
        "resolve it",
        "repair",
    ]

    return contains_any(question, phrases)


def asks_why_repositories_are_missing(question: str) -> bool:
    problem_words = [
        "why",
        "missing",
        "not appearing",
        "not showing",
        "cannot see",
        "can't see",
        "cant see",
    ]
    repository_words = ["repository", "repositories", "repo", "repos"]

    return contains_any(question, problem_words) and contains_any(
        question,
        repository_words,
    )


def asks_what_agent_can_see(question: str) -> bool:
    phrases = [
        "what can you see",
        "what do you see",
        "screen context",
        "current context",
    ]

    return contains_any(question, phrases)


def contains_any(text: str, phrases: list[str]) -> bool:
    return any(phrase in text for phrase in phrases)