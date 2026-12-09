"use client";

import {
  GuideLayer,
  type GuideLayerActionResult,
  type GuideLayerScreenContext,
} from "@guidelayer/sdk";
import { type FormEvent, useEffect, useRef, useState } from "react";

type ConnectionStatus = "limited" | "reconnecting" | "connected";

type GuideLayerAssistantProps = {
  status: ConnectionStatus;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onStateChanged: () => void;
};

type AssistantMessage = {
  id: string;
  role: "assistant" | "user";
  text: string;
  tone?: "normal" | "success" | "error";
};

type PendingAction = {
  name: string;
  confirmationMessage: string;
};

type AgentIntent =
  | "explain_issue"
  | "show_fix"
  | "request_action"
  | "inspect_context"
  | "fallback";

type AgentResponse = {
  message: string;
  intent: AgentIntent;
  highlightElementId: string | null;
  requestedAction: string | null;
  requiresConfirmation: boolean;
  confidence: number;
  reasoning: string;
};

const PANEL_Z_INDEX = 2147483000;
const API_BASE_URL =
  process.env.NEXT_PUBLIC_GUIDELAYER_API_URL ?? "http://127.0.0.1:8000";

const quickPrompts = [
  "Why are my repositories missing?",
  "Show me where to fix it",
  "Fix it for me",
];

let messageSequence = 0;

function createMessageId() {
  messageSequence += 1;
  return `message-${Date.now()}-${messageSequence}`;
}

function getResultMessage(result: GuideLayerActionResult) {
  if (result.ok) {
    return `${result.action ?? "The action"} completed successfully.`;
  }

  return (
    result.reason ?? result.message ?? "The action could not be completed."
  );
}

async function requestAgentResponse(
  question: string,
  screenContext: GuideLayerScreenContext,
): Promise<AgentResponse> {
  const response = await fetch(`${API_BASE_URL}/agent/respond`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      question,
      screenContext,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `GuideLayer API returned ${response.status} ${response.statusText}`,
    );
  }

  return (await response.json()) as AgentResponse;
}

export default function GuideLayerAssistant({
  status,
  isOpen,
  onOpenChange,
  onStateChanged,
}: GuideLayerAssistantProps) {
  const [input, setInput] = useState("");
  const [isThinking, setIsThinking] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  );
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: "welcome-message",
      role: "assistant",
      text: "Hi, I am GuideLayer. Ask me why your repositories are missing, where to fix the problem, or ask me to fix it for you.",
    },
  ]);

  const panelRef = useRef<HTMLElement | null>(null);
  const bubbleRef = useRef<HTMLButtonElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    GuideLayer.registerObstruction("guidelayer-assistant", () => {
      const node = panelRef.current ?? bubbleRef.current;
      return node ? node.getBoundingClientRect() : null;
    });

    return () => {
      GuideLayer.unregisterObstruction("guidelayer-assistant");
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [messages, pendingAction, isThinking]);

  function addMessage(
    role: AssistantMessage["role"],
    text: string,
    tone: AssistantMessage["tone"] = "normal",
  ) {
    setMessages((currentMessages) => [
      ...currentMessages,
      {
        id: createMessageId(),
        role,
        text,
        tone,
      },
    ]);
  }

  function highlightTarget(id: string, label: string) {
    const result = GuideLayer.highlightElement(id, {
      label,
      durationMs: 5_000,
    });

    if (!result.ok) {
      addMessage("assistant", getResultMessage(result), "error");
    }

    return result;
  }

  function getHighlightLabel(response: AgentResponse) {
    if (response.highlightElementId === "github-reconnect-button") {
      return "Reconnect GitHub here";
    }

    if (response.highlightElementId === "github-access-warning") {
      return "GuideLayer found the access problem";
    }

    if (response.highlightElementId === "github-access-restored") {
      return "Repository access restored";
    }

    if (response.highlightElementId === "reset-github-demo") {
      return "The integration is connected";
    }

    return "GuideLayer target";
  }

  async function handleAgentResponse(response: AgentResponse) {
    if (response.highlightElementId) {
      highlightTarget(
        response.highlightElementId,
        getHighlightLabel(response),
      );
    }

    if (response.requestedAction && response.requiresConfirmation) {
      setPendingAction({
        name: response.requestedAction,
        confirmationMessage:
          "Reconnect GitHub and grant access to all available repositories?",
      });

      addMessage("assistant", response.message);
      return;
    }

    addMessage(
      "assistant",
      response.message,
      response.intent === "request_action" && !response.requestedAction
        ? "success"
        : "normal",
    );
  }

  async function confirmPendingAction() {
    if (!pendingAction) {
      return;
    }

    const actionName = pendingAction.name;
    setPendingAction(null);
    setIsThinking(true);

    const result = await GuideLayer.runAction(
      actionName,
      {},
      {
        confirmed: true,
      },
    );

    if (result.ok) {
      GuideLayer.clearHighlight();

      addMessage(
        "assistant",
        "I started the GitHub reconnection. The repository list should update in a moment.",
        "success",
      );

      window.setTimeout(() => {
        onStateChanged();
      }, 1_000);
    } else {
      addMessage("assistant", getResultMessage(result), "error");
    }

    setIsThinking(false);
  }

  function cancelPendingAction() {
    setPendingAction(null);
    GuideLayer.clearHighlight();

    addMessage(
      "assistant",
      "No changes were made. You can reconnect later if you want.",
    );
  }

  async function submitQuestion(question: string) {
    const trimmedQuestion = question.trim();

    if (!trimmedQuestion || isThinking) {
      return;
    }

    setInput("");
    setPendingAction(null);
    addMessage("user", trimmedQuestion);
    setIsThinking(true);

    try {
      const screenContext = GuideLayer.collectScreenContext();
      const response = await requestAgentResponse(
        trimmedQuestion,
        screenContext,
      );

      await handleAgentResponse(response);
    } catch (error) {
      addMessage(
        "assistant",
        error instanceof Error
          ? `I could not reach the GuideLayer API. ${error.message}`
          : "I could not reach the GuideLayer API.",
        "error",
      );
    } finally {
      setIsThinking(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion(input);
  }

  if (!isOpen) {
    return (
      <button
        ref={bubbleRef}
        type="button"
        style={{ zIndex: PANEL_Z_INDEX }}
        onClick={() => {
          onOpenChange(true);
        }}
        className="fixed bottom-6 right-6 flex items-center gap-3 rounded-full bg-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-xl shadow-violet-600/25 hover:bg-violet-700"
        aria-label="Open GuideLayer assistant"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-xs font-bold text-violet-700">
          G
        </span>
        Ask GuideLayer
      </button>
    );
  }

  return (
    <aside
      ref={panelRef}
      style={{ zIndex: PANEL_Z_INDEX }}
      className="fixed bottom-5 right-5 flex max-h-[calc(100vh-2.5rem)] w-[calc(100vw-2.5rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-950/20"
      aria-label="GuideLayer assistant"
    >
      <header className="flex items-center justify-between bg-slate-950 px-4 py-3 text-white">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-violet-500 text-sm font-bold">
            G
          </span>

          <div>
            <p className="text-sm font-semibold">GuideLayer</p>
            <p className="text-xs text-slate-400">Screen-aware support</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            GuideLayer.clearHighlight();
            onOpenChange(false);
          }}
          className="flex h-8 w-8 items-center justify-center rounded-full text-lg text-slate-400 hover:bg-white/10 hover:text-white"
          aria-label="Close GuideLayer assistant"
        >
          ×
        </button>
      </header>

      <div className="border-b border-slate-200 bg-slate-50 px-4 py-2">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          Connected to GuideLayer API
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.map((message) => (
          <div
            key={message.id}
            className={`flex ${
              message.role === "user" ? "justify-end" : "justify-start"
            }`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-5 ${
                message.role === "user"
                  ? "rounded-br-md bg-violet-600 text-white"
                  : message.tone === "success"
                    ? "rounded-bl-md border border-emerald-200 bg-emerald-50 text-emerald-950"
                    : message.tone === "error"
                      ? "rounded-bl-md border border-red-200 bg-red-50 text-red-950"
                      : "rounded-bl-md bg-slate-100 text-slate-800"
              }`}
            >
              {message.text}
            </div>
          </div>
        ))}

        {isThinking && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-md bg-slate-100 px-4 py-3">
              <div className="flex gap-1.5">
                <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400" />
                <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400 [animation-delay:150ms]" />
                <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400 [animation-delay:300ms]" />
              </div>
            </div>
          </div>
        )}

        {pendingAction && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              Confirmation required
            </p>

            <p className="mt-1 text-sm leading-5 text-amber-950">
              {pendingAction.confirmationMessage}
            </p>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void confirmPendingAction();
                }}
                className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700"
              >
                Confirm reconnect
              </button>

              <button
                type="button"
                onClick={cancelPendingAction}
                className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      <div className="border-t border-slate-200 bg-slate-50 px-3 py-3">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => {
                void submitQuestion(prompt);
              }}
              disabled={isThinking}
              className="rounded-full border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:border-violet-300 hover:text-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <label htmlFor="guidelayer-question" className="sr-only">
            Ask GuideLayer
          </label>

          <textarea
            id="guidelayer-question"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submitQuestion(input);
              }
            }}
            rows={1}
            placeholder="Ask about this screen..."
            className="max-h-28 min-h-10 flex-1 resize-none rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
          />

          <button
            type="submit"
            disabled={!input.trim() || isThinking}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-lg font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            aria-label="Send message"
          >
            ↑
          </button>
        </form>
      </div>
    </aside>
  );
}