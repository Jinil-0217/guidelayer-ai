from app.models import (
    AgentPlan,
    AgentRespondRequest,
    ScreenAction,
    ScreenContext,
    ScreenElement,
)
from app.planners.base import (
    Planner,
    humanize,
    overlap_score,
    shorten,
    tokenize,
)


PROBLEM_HINTS = (
    "error",
    "fail",
    "failed",
    "failing",
    "warning",
    "limited",
    "blocked",
    "expired",
    "missing",
    "invalid",
    "overdue",
    "declined",
    "disconnected",
    "degraded",
    "attention",
    "unavailable",
    "suspended",
    "incomplete",
    "problem",
    "issue",
)

PROBLEM_ROLES = ("alert", "alertdialog", "status")

INSPECT_PHRASES = (
    "what can you see",
    "what do you see",
    "screen context",
    "current context",
    "what is on this page",
    "whats on this page",
    "describe this page",
    "what are you reading",
)

SHOW_WORDS = (
    "show",
    "where",
    "highlight",
    "point",
    "locate",
    "find the",
    "which button",
    "take me",
)

FIX_WORDS = (
    "fix",
    "do it",
    "just do",
    "handle it",
    "run it",
    "retry",
    "reconnect",
    "resolve",
    "repair",
    "restore",
    "sort it",
    "solve",
    "make it work",
    "go ahead",
)

PROBLEM_QUESTION_WORDS = (
    "why",
    "what is wrong",
    "whats wrong",
    "problem",
    "issue",
    "error",
    "broken",
    "missing",
    "not working",
    "doesnt work",
    "does not work",
    "failed",
    "stuck",
    "help",
)


class HeuristicPlanner(Planner):
    name = "heuristic"

    async def plan(self, request: AgentRespondRequest) -> AgentPlan:
        return self.plan_sync(request)

    def plan_sync(self, request: AgentRespondRequest) -> AgentPlan:
        question = normalize(request.question)
        tokens = tokenize(question)
        context = request.screenContext

        intent = classify_intent(question)
        problem_element = find_problem_element(context, tokens)
        action = pick_action(context, tokens, intent, problem_element)
        element = pick_element(context, tokens, action, problem_element)

        if intent == "inspect_context":
            return build_inspect_plan(context)

        if intent == "show_fix":
            return build_show_plan(context, element, action)

        if intent == "request_action":
            return build_action_plan(context, element, action)

        if intent == "explain_issue":
            return build_explain_plan(context, problem_element, element, action)

        return build_fallback_plan(context)


def normalize(question: str) -> str:
    return question.lower().replace("’", "'").strip()


def classify_intent(question: str) -> str:
    if contains_any(question, INSPECT_PHRASES):
        return "inspect_context"

    if contains_any(question, SHOW_WORDS):
        return "show_fix"

    if contains_any(question, FIX_WORDS):
        return "request_action"

    if contains_any(question, PROBLEM_QUESTION_WORDS):
        return "explain_issue"

    return "fallback"


def contains_any(text: str, phrases: tuple[str, ...]) -> bool:
    return any(phrase in text for phrase in phrases)


def looks_like_problem(element: ScreenElement) -> bool:
    if element.role.lower() in PROBLEM_ROLES:
        return True

    haystack = f"{element.state or ''} {element.name} {element.text}".lower()

    return any(hint in haystack for hint in PROBLEM_HINTS)


def find_problem_element(
    context: ScreenContext,
    tokens: set[str],
) -> ScreenElement | None:
    candidates = [
        element
        for element in context.visible_elements()
        if looks_like_problem(element)
    ]

    if not candidates:
        return None

    def rank(element: ScreenElement) -> tuple[float, int]:
        text_score = overlap_score(
            tokens,
            f"{element.name} {element.text} {element.state or ''}",
        )
        role_bonus = 1 if element.role.lower() in PROBLEM_ROLES else 0

        return (text_score + role_bonus, -len(element.text))

    return max(candidates, key=rank)


def pick_action(
    context: ScreenContext,
    tokens: set[str],
    intent: str,
    problem_element: ScreenElement | None,
) -> ScreenAction | None:
    if not context.actions:
        return None

    scored: list[tuple[float, ScreenAction]] = []

    for action in context.actions:
        score = overlap_score(
            tokens,
            f"{humanize(action.name)} {action.description}",
        )

        if problem_element and problem_element.action == action.name:
            score += 0.2

        scored.append((score, action))

    scored.sort(key=lambda item: item[0], reverse=True)
    best_score, best_action = scored[0]

    if best_score > 0:
        return best_action

    if intent not in {"request_action", "show_fix"}:
        return None

    if problem_element and problem_element.action:
        matched = context.find_action(problem_element.action)

        if matched:
            return matched

    actionable = [
        action for action in context.actions if action.risk in {"act", "guide"}
    ]

    if len(actionable) == 1:
        return actionable[0]

    return None


def pick_element(
    context: ScreenContext,
    tokens: set[str],
    action: ScreenAction | None,
    problem_element: ScreenElement | None,
) -> ScreenElement | None:
    visible = context.visible_elements()

    if action:
        for element in visible:
            if element.action == action.name:
                return element

    best: ScreenElement | None = None
    best_score = 0.0

    for element in visible:
        score = overlap_score(tokens, f"{element.name} {element.text}")

        if score > best_score:
            best = element
            best_score = score

    if best and best_score >= 0.34:
        return best

    return problem_element


def describe_element(element: ScreenElement) -> str:
    label = element.name or element.text or humanize(element.id)

    return shorten(label, 90)


def build_inspect_plan(context: ScreenContext) -> AgentPlan:
    visible = context.visible_elements()
    action_names = ", ".join(action.name for action in context.actions) or "none"

    message = (
        f"I can see the page \"{context.title or context.route}\" at route "
        f"{context.route or 'unknown'}, with {len(visible)} tracked elements "
        f"and {len(context.actions)} registered actions ({action_names})."
    )

    return AgentPlan(
        message=message,
        intent="inspect_context",
        confidence=0.9,
        reasoning="The user asked what the agent can currently see.",
    )


def build_show_plan(
    context: ScreenContext,
    element: ScreenElement | None,
    action: ScreenAction | None,
) -> AgentPlan:
    if not element:
        return AgentPlan(
            message=(
                "I could not match your question to a control that this page "
                "has shared with me. Try naming the button or the section you "
                "mean."
            ),
            intent="show_fix",
            confidence=0.4,
            reasoning="No tracked element matched the question.",
        )

    label = describe_element(element)
    suffix = f" {shorten(action.description, 160)}" if action else ""

    return AgentPlan(
        message=f"I highlighted \"{label}\".{suffix}",
        intent="show_fix",
        highlightElementId=element.id,
        highlightLabel=shorten(label, 60),
        confidence=0.88,
        reasoning="Matched the question to a visible tracked element.",
    )


def build_action_plan(
    context: ScreenContext,
    element: ScreenElement | None,
    action: ScreenAction | None,
) -> AgentPlan:
    if not action:
        return AgentPlan(
            message=(
                "I can see this screen, but it has not registered an action "
                "that matches your request, so there is nothing I am allowed "
                "to run here."
            ),
            intent="request_action",
            highlightElementId=element.id if element else None,
            highlightLabel=describe_element(element) if element else None,
            confidence=0.6,
            reasoning="No registered action matched the request.",
        )

    label = describe_element(element) if element else humanize(action.name)

    return AgentPlan(
        message=(
            f"I found the registered action \"{action.name}\". "
            f"{shorten(action.description, 200)}"
        ),
        intent="request_action",
        highlightElementId=element.id if element else None,
        highlightLabel=shorten(label, 60) if element else None,
        requestedAction=action.name,
        confirmationPrompt=(
            f"Run \"{humanize(action.name)}\" on this screen?"
        ),
        confidence=0.9,
        reasoning="The user asked the agent to act and a matching action exists.",
    )


def build_explain_plan(
    context: ScreenContext,
    problem_element: ScreenElement | None,
    element: ScreenElement | None,
    action: ScreenAction | None,
) -> AgentPlan:
    target = problem_element or element

    if not target:
        return AgentPlan(
            message=(
                "I cannot see a reported problem on this screen. Everything "
                "the page has shared with me looks normal."
            ),
            intent="explain_issue",
            confidence=0.55,
            reasoning="No problem signal found in the screen context.",
        )

    detail = shorten(target.text or target.name, 240)
    suffix = (
        f" The registered action \"{action.name}\" can resolve it: "
        f"{shorten(action.description, 160)}"
        if action
        else ""
    )

    return AgentPlan(
        message=f"This screen is reporting: {detail}{suffix}",
        intent="explain_issue",
        highlightElementId=target.id,
        highlightLabel=shorten(describe_element(target), 60),
        confidence=0.85,
        reasoning="Found a problem signal in the tracked elements.",
    )


def build_fallback_plan(context: ScreenContext) -> AgentPlan:
    if context.actions:
        capabilities = "; ".join(
            f"{action.name} ({shorten(action.description, 70)})"
            for action in context.actions[:4]
        )
        message = (
            "I did not understand that. On this screen I can explain what is "
            f"wrong, point you to a control, or run: {capabilities}."
        )
    else:
        message = (
            "I did not understand that, and this screen has not registered "
            "any actions. I can still explain what I can see."
        )

    return AgentPlan(
        message=message,
        intent="fallback",
        confidence=0.45,
        reasoning="The question did not match any supported intent.",
    )