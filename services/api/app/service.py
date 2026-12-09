from app.config import Settings
from app.models import AgentRespondRequest, AgentRespondResponse
from app.planners.heuristic import HeuristicPlanner
from app.planners.llm import LLMPlanner
from app.planners.validation import validate_plan


async def build_agent_response(
    request: AgentRespondRequest,
    settings: Settings,
) -> AgentRespondResponse:
    fallback_reason: str | None = None

    if settings.llm_enabled:
        try:
            plan = await LLMPlanner(settings).plan(request)

            return validate_plan(
                plan,
                request,
                source="llm",
                settings=settings,
            )
        except Exception as error:
            fallback_reason = str(error)[:200]
    else:
        fallback_reason = "LLM planner is not configured."

    plan = await HeuristicPlanner().plan(request)
    response = validate_plan(
        plan,
        request,
        source="heuristic",
        settings=settings,
    )
    response.fallbackReason = fallback_reason

    return response