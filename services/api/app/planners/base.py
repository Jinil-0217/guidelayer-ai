from abc import ABC, abstractmethod

from app.models import AgentPlan, AgentRespondRequest


STOPWORDS = {
    "the",
    "and",
    "for",
    "are",
    "was",
    "you",
    "your",
    "this",
    "that",
    "with",
    "from",
    "have",
    "has",
    "can",
    "cant",
    "cannot",
    "not",
    "but",
    "how",
    "what",
    "why",
    "where",
    "when",
    "please",
    "there",
    "here",
    "some",
    "all",
    "any",
    "its",
    "it",
    "me",
    "my",
    "our",
    "is",
    "to",
    "of",
    "on",
    "in",
    "a",
    "an",
}


class PlannerError(RuntimeError):
    """Raised when a planner cannot produce a usable plan."""


class Planner(ABC):
    name: str = "planner"

    @abstractmethod
    async def plan(self, request: AgentRespondRequest) -> AgentPlan:
        """Return an unvalidated plan for the given request."""


def tokenize(text: str) -> set[str]:
    cleaned = "".join(
        character.lower() if character.isalnum() else " "
        for character in text
    )

    return {
        token
        for token in cleaned.split()
        if len(token) > 2 and token not in STOPWORDS
    }


def overlap_score(question_tokens: set[str], candidate_text: str) -> float:
    candidate_tokens = tokenize(candidate_text)

    if not question_tokens or not candidate_tokens:
        return 0.0

    shared = question_tokens & candidate_tokens

    return len(shared) / len(question_tokens)


def shorten(text: str, limit: int) -> str:
    compact = " ".join(text.split())

    if len(compact) <= limit:
        return compact

    return f"{compact[: limit - 1].rstrip()}…"


def humanize(identifier: str) -> str:
    return identifier.replace("_", " ").replace("-", " ").strip()