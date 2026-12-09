from typing import Any

from app.config import Settings
from app.models import (
    AgentPlan,
    AgentRespondRequest,
    AgentRespondResponse,
    PlannerSource,
)
from app.planners.base import shorten


ALLOWED_INTENTS = {
    "explain_issue",
    "show_fix",
    "request_action",
    "inspect_context",
    "fallback",
}

ALLOWED_PARAM_TYPES = (str, int, float, bool)


def validate_plan(
    plan: AgentPlan,
    request: AgentRespondRequest,
    source: PlannerSource,
    settings: Settings,
) -> AgentRespondResponse:
    context = request.screenContext
    adjustments: list[str] = []

    intent = plan.intent if plan.intent in ALLOWED_INTENTS else "fallback"

    if intent != plan.intent:
        adjustments.append(f"Unknown intent '{plan.intent}' replaced with fallback.")

    message = shorten(plan.message, settings.max_message_length)

    if not message:
        message = "I could not produce an answer for this screen."
        adjustments.append("Planner returned an empty message.")

    highlight_id = plan.highlightElementId
    highlight_label = plan.highlightLabel

    if highlight_id:
        element = context.find_element(highlight_id)

        if element is None:
            adjustments.append(
                f"Removed highlight '{highlight_id}' because it is not on the screen."
            )
            highlight_id = None
            highlight_label = None
        elif not element.visible:
            adjustments.append(
                f"Removed highlight '{highlight_id}' because it is not visible."
            )
            highlight_id = None
            highlight_label = None
        elif not highlight_label:
            highlight_label = shorten(element.name or element.id, 60)

    requested_action = plan.requestedAction
    blocked_action: str | None = None
    requires_confirmation = False
    confirmation_prompt: str | None = None
    action_params: dict[str, Any] = {}

    if requested_action:
        action = context.find_action(requested_action)

        if action is None:
            adjustments.append(
                f"Removed action '{requested_action}' because it is not registered."
            )
            requested_action = None
        elif action.risk == "sensitive":
            blocked_action = action.name
            requested_action = None
            message = (
                f"\"{action.name}\" is marked sensitive, so I will not run it. "
                "A human support agent has to take this one."
            )
            adjustments.append("Blocked a sensitive action.")
        elif action.risk == "act":
            requires_confirmation = True
            confirmation_prompt = shorten(
                plan.confirmationPrompt
                or f"Run \"{action.name}\" on this screen?",
                200,
            )
            action_params = sanitize_params(plan.actionParams, settings)
        else:
            requires_confirmation = False
            action_params = sanitize_params(plan.actionParams, settings)

    confidence = min(max(plan.confidence, 0.0), 1.0)

    return AgentRespondResponse(
        message=message,
        intent=intent,
        highlightElementId=highlight_id,
        highlightLabel=highlight_label,
        requestedAction=requested_action,
        actionParams=action_params,
        requiresConfirmation=requires_confirmation,
        confirmationPrompt=confirmation_prompt,
        blockedAction=blocked_action,
        confidence=confidence,
        reasoning=shorten(plan.reasoning, 300),
        plannerSource=source,
        adjustments=adjustments,
    )


def sanitize_params(
    params: dict[str, Any],
    settings: Settings,
) -> dict[str, Any]:
    clean: dict[str, Any] = {}

    for key, value in list(params.items())[: settings.max_action_params]:
        if not isinstance(key, str):
            continue

        if isinstance(value, ALLOWED_PARAM_TYPES):
            clean[key] = (
                shorten(value, 200) if isinstance(value, str) else value
            )

    return clean