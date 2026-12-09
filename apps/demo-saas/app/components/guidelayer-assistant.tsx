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

type GitHubContext = {
  status: string;
  account: string | null;
  availableRepositories: number | null;
  expectedRepositories: number | null;
  accessProblem: string | null;
};

const PANEL_Z_INDEX = 2147483000;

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

function readGitHubContext(
  screenContext: GuideLayerScreenContext,
): GitHubContext | null {
  const githubValue = screenContext.app.github;

  if (
    !githubValue ||
    typeof githubValue !== "object" ||
    Array.isArray(githubValue)
  ) {
    return null;
  }

  const github = githubValue as Record<string, unknown>;

  return {
    status: typeof github.status === "string" ? github.status : "unknown",
    account: typeof github.account === "string" ? github.account : null,
    availableRepositories:
      typeof github.availableRepositories === "number"
        ? github.availableRepositories
        : null,
    expectedRepositories:
      typeof github.expectedRepositories === "number"
        ? github.expectedRepositories
        : null,
    accessProblem:
      typeof github.accessProblem === "string" ? github.accessProblem : null,
  };
}

function getResultMessage(result: GuideLayerActionResult) {
  if (result.ok) {
    return `${result.action ?? "The action"} completed successfully.`;
  }

  return (
    result.reason ?? result.message ?? "The action could not be completed."
  );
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

  async function requestReconnectAction() {
    if (status === "connected") {
      addMessage(
        "assistant",
        "GitHub is already reconnected. All three expected repositories are currently available.",
        "success",
      );
      return;
    }

    const result = await GuideLayer.runAction("reconnect_github");

    if (result.needsConfirmation) {
      highlightTarget("github-reconnect-button", "Reconnect GitHub here");

      setPendingAction({
        name: "reconnect_github",
        confirmationMessage:
          "Reconnect GitHub and grant access to all available repositories?",
      });

      addMessage(
        "assistant",
        "I found the registered reconnect action. It changes your GitHub connection, so I need your confirmation before running it.",
      );

      return;
    }

    addMessage(
      "assistant",
      getResultMessage(result),
      result.ok ? "success" : "error",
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

  async function answerQuestion(question: string) {
    const normalizedQuestion = question
      .toLowerCase()
      .replace(/[’']/g, "")
      .trim();

    const screenContext = GuideLayer.collectScreenContext();
    const githubContext = readGitHubContext(screenContext);

    const asksToShow =
      /(show|where|highlight|point)/.test(normalizedQuestion) &&
      /(fix|reconnect|button|github|control)/.test(normalizedQuestion);

    const asksToFix = /(fix it|fix this|reconnect|do it|resolve it|repair)/.test(
      normalizedQuestion,
    );

    const asksWhyRepositoriesAreMissing =
      /(why|missing|not appearing|not showing|cannot see|cant see)/.test(
        normalizedQuestion,
      ) && /(repository|repositories|repo|repos)/.test(normalizedQuestion);

    const asksWhatAgentCanSee =
      /(what can you see|what do you see|screen context|current context)/.test(
        normalizedQuestion,
      );

    if (asksToShow) {
      if (status === "connected") {
        highlightTarget("reset-github-demo", "The integration is connected");

        addMessage(
          "assistant",
          "The GitHub connection is already restored. I highlighted the Reset demo control because there is no remaining reconnect action.",
          "success",
        );

        return;
      }

      const result = highlightTarget(
        "github-reconnect-button",
        "Reconnect GitHub here",
      );

      if (result.ok) {
        addMessage(
          "assistant",
          "I highlighted Reconnect GitHub. That control starts the flow where you can grant the GitHub App access to all repositories.",
        );
      }

      return;
    }

    if (asksToFix) {
      await requestReconnectAction();
      return;
    }

    if (asksWhyRepositoriesAreMissing) {
      if (status === "connected") {
        addMessage(
          "assistant",
          "The problem is already resolved. The GitHub App can currently access all three expected repositories.",
          "success",
        );

        return;
      }

      const available = githubContext?.availableRepositories ?? 1;
      const expected = githubContext?.expectedRepositories ?? 3;
      const missing = Math.max(expected - available, 0);

      highlightTarget(
        "github-access-warning",
        "GuideLayer found the access problem",
      );

      addMessage(
        "assistant",
        `The GitHub App was installed for selected repositories only. It can currently see ${available} of ${expected} expected repositories, so ${missing} repositories are missing. Reconnect GitHub and grant access to all repositories to restore them.`,
      );

      return;
    }

    if (asksWhatAgentCanSee) {
      const visibleElements = screenContext.elements.filter(
        (element) => element.visible,
      );

      addMessage(
        "assistant",
        `I can see route ${screenContext.route}, ${visibleElements.length} tracked UI elements, and ${screenContext.actions.length} registered actions. The current GitHub integration status is ${githubContext?.status ?? status}.`,
      );

      return;
    }

    addMessage(
      "assistant",
      'I currently support this GitHub integration workflow. Try "Why are my repositories missing?", "Show me where to fix it", or "Fix it for me".',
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

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 300);
    });

    await answerQuestion(trimmedQuestion);
    setIsThinking(false);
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
          Reading the current screen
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