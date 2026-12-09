from typing import Any, Literal

from pydantic import BaseModel, Field


ActionRisk = Literal["explain", "guide", "act", "sensitive"]

AgentIntent = Literal[
    "explain_issue",
    "show_fix",
    "request_action",
    "inspect_context",
    "fallback",
]

PlannerSource = Literal["llm", "heuristic"]


class ScreenViewport(BaseModel):
    width: int = 0
    height: int = 0


class ScreenAction(BaseModel):
    name: str
    description: str = ""
    risk: ActionRisk = "explain"


class ScreenElementRect(BaseModel):
    x: int = 0
    y: int = 0
    width: int = 0
    height: int = 0


class ScreenElement(BaseModel):
    id: str
    role: str = ""
    name: str = ""
    text: str = ""
    action: str | None = None
    state: str | None = None
    tagName: str = ""
    disabled: bool = False
    visible: bool = True
    occluded: bool = False
    rect: ScreenElementRect = Field(default_factory=ScreenElementRect)


class ScreenContext(BaseModel):
    workspaceId: str | None = None
    user: dict[str, Any] | None = None
    route: str = ""
    title: str = ""
    viewport: ScreenViewport = Field(default_factory=ScreenViewport)
    app: dict[str, Any] = Field(default_factory=dict)
    actions: list[ScreenAction] = Field(default_factory=list)
    elements: list[ScreenElement] = Field(default_factory=list)

    def visible_elements(self) -> list[ScreenElement]:
        return [element for element in self.elements if element.visible]

    def find_element(self, element_id: str) -> ScreenElement | None:
        for element in self.elements:
            if element.id == element_id:
                return element

        return None

    def find_action(self, action_name: str) -> ScreenAction | None:
        for action in self.actions:
            if action.name == action_name:
                return action

        return None


class ConversationTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = ""


class AgentRespondRequest(BaseModel):
    question: str
    screenContext: ScreenContext
    conversation: list[ConversationTurn] = Field(default_factory=list)


class AgentPlan(BaseModel):
    """Raw, untrusted plan produced by a planner before validation."""

    message: str = ""
    intent: str = "fallback"
    highlightElementId: str | None = None
    highlightLabel: str | None = None
    requestedAction: str | None = None
    actionParams: dict[str, Any] = Field(default_factory=dict)
    confirmationPrompt: str | None = None
    confidence: float = 0.5
    reasoning: str = ""


class AgentRespondResponse(BaseModel):
    """Validated response the frontend is allowed to act on."""

    message: str
    intent: AgentIntent
    highlightElementId: str | None = None
    highlightLabel: str | None = None
    requestedAction: str | None = None
    actionParams: dict[str, Any] = Field(default_factory=dict)
    requiresConfirmation: bool = False
    confirmationPrompt: str | None = None
    blockedAction: str | None = None
    confidence: float = Field(default=0.5, ge=0, le=1)
    reasoning: str = ""
    plannerSource: PlannerSource = "heuristic"
    fallbackReason: str | None = None
    adjustments: list[str] = Field(default_factory=list)


class PlannerStatusResponse(BaseModel):
    llmConfigured: bool
    model: str | None = None
    baseUrl: str | None = None
    timeoutSeconds: float