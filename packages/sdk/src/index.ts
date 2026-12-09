export type GuideLayerActionRisk = "explain" | "guide" | "act" | "sensitive";

export type GuideLayerActionResult = {
  ok: boolean;
  action?: string;
  output?: unknown;
  needsConfirmation?: boolean;
  blocked?: boolean;
  reason?: string;
  message?: string;
};

export type GuideLayerActionDefinition<TParams = Record<string, unknown>> = {
  description: string;
  risk: GuideLayerActionRisk;
  run: (params: TParams) => Promise<unknown> | unknown;
};

export type GuideLayerInitOptions = {
  workspaceId: string;
  user?: {
    id: string;
    plan?: string;
  };
  getContext?: () => Record<string, unknown>;
  actions?: Record<string, GuideLayerActionDefinition>;
};

export type RunActionOptions = {
  confirmed?: boolean;
};

export type GuideLayerElementContext = {
  id: string;
  role: string;
  name: string;
  text: string;
  action: string | null;
  state: string | null;
  tagName: string;
  disabled: boolean;
  visible: boolean;
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
};

export type GuideLayerScreenContext = {
  workspaceId: string | null;
  user?: GuideLayerInitOptions["user"];
  route: string;
  title: string;
  viewport: {
    width: number;
    height: number;
  };
  app: Record<string, unknown>;
  actions: Array<{
    name: string;
    description: string;
    risk: GuideLayerActionRisk;
  }>;
  elements: GuideLayerElementContext[];
};

export type HighlightElementOptions = {
  label?: string;
  durationMs?: number;
};

const HIGHLIGHT_LAYER_ID = "guidelayer-highlight-layer";
const HIGHLIGHT_BOX_ID = "guidelayer-highlight-box";
const HIGHLIGHT_LABEL_ID = "guidelayer-highlight-label";

class GuideLayerClient {
  private workspaceId: string | null = null;
  private user: GuideLayerInitOptions["user"] = undefined;
  private getContextProvider: GuideLayerInitOptions["getContext"] = undefined;
  private actions = new Map<string, GuideLayerActionDefinition>();
  private highlightTimeout: number | null = null;

  init(options: GuideLayerInitOptions) {
    this.workspaceId = options.workspaceId;
    this.user = options.user;
    this.getContextProvider = options.getContext;

    if (options.actions) {
      for (const [name, action] of Object.entries(options.actions)) {
        this.registerAction(name, action);
      }
    }
  }

  registerAction(name: string, action: GuideLayerActionDefinition) {
    if (!name.trim()) {
      throw new Error("GuideLayer action name cannot be empty.");
    }

    this.actions.set(name, action);
  }

  unregisterAction(name: string) {
    this.actions.delete(name);
  }

  listActions() {
    return Array.from(this.actions.entries()).map(([name, action]) => ({
      name,
      description: action.description,
      risk: action.risk,
    }));
  }

  getContext(): GuideLayerScreenContext {
    return this.collectScreenContext();
  }

  collectScreenContext(): GuideLayerScreenContext {
    if (!this.isBrowser()) {
      return {
        workspaceId: this.workspaceId,
        user: this.user,
        route: "",
        title: "",
        viewport: {
          width: 0,
          height: 0,
        },
        app: {},
        actions: this.listActions(),
        elements: [],
      };
    }

    const elements = Array.from(
      document.querySelectorAll<HTMLElement>("[data-guidelayer-id]"),
    ).map((element) => this.getElementContext(element));

    return {
      workspaceId: this.workspaceId,
      user: this.user,
      route: window.location.pathname,
      title: document.title,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
      app: this.getContextProvider?.() ?? {},
      actions: this.listActions(),
      elements,
    };
  }

  async runAction(
    name: string,
    params: Record<string, unknown> = {},
    options: RunActionOptions = {},
  ): Promise<GuideLayerActionResult> {
    const action = this.actions.get(name);

    if (!action) {
      return {
        ok: false,
        action: name,
        blocked: true,
        reason: `Action "${name}" is not registered.`,
      };
    }

    if (action.risk === "sensitive") {
      return {
        ok: false,
        action: name,
        blocked: true,
        reason:
          "Sensitive actions are blocked in the GuideLayer MVP. Escalate to a human instead.",
      };
    }

    if (action.risk === "act" && !options.confirmed) {
      return {
        ok: false,
        action: name,
        needsConfirmation: true,
        message: `GuideLayer wants to run "${name}". Please confirm before continuing.`,
      };
    }

    try {
      const output = await action.run(params);

      return {
        ok: true,
        action: name,
        output,
      };
    } catch (error) {
      return {
        ok: false,
        action: name,
        reason:
          error instanceof Error
            ? error.message
            : "The action failed with an unknown error.",
      };
    }
  }

  highlightElement(
    id: string,
    options: HighlightElementOptions = {},
  ): GuideLayerActionResult {
    if (!this.isBrowser()) {
      return {
        ok: false,
        action: "highlight_element",
        reason: "Element highlighting is only available in the browser.",
      };
    }

    const element = document.querySelector<HTMLElement>(
      `[data-guidelayer-id="${CSS.escape(id)}"]`,
    );

    if (!element) {
      return {
        ok: false,
        action: "highlight_element",
        reason: `No element found with data-guidelayer-id="${id}".`,
      };
    }

    this.clearHighlight();

    element.scrollIntoView({
      behavior: "auto",
      block: "center",
      inline: "nearest",
    });

    const rect = element.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) {
      return {
        ok: false,
        action: "highlight_element",
        reason: `Element "${id}" is not visible.`,
      };
    }

    const label = options.label ?? id;

    this.renderHighlight(rect, label);

    window.requestAnimationFrame(() => {
      const updatedRect = element.getBoundingClientRect();

      if (updatedRect.width > 0 && updatedRect.height > 0) {
        this.renderHighlight(updatedRect, label);
      }
    });

    if (options.durationMs && options.durationMs > 0) {
      if (this.highlightTimeout) {
        window.clearTimeout(this.highlightTimeout);
      }

      this.highlightTimeout = window.setTimeout(() => {
        this.clearHighlight();
      }, options.durationMs);
    }

    return {
      ok: true,
      action: "highlight_element",
      output: {
        id,
        label,
      },
    };
  }

  clearHighlight(): GuideLayerActionResult {
    if (!this.isBrowser()) {
      return {
        ok: false,
        action: "clear_highlight",
        reason: "Element highlighting is only available in the browser.",
      };
    }

    if (this.highlightTimeout) {
      window.clearTimeout(this.highlightTimeout);
      this.highlightTimeout = null;
    }

    document.getElementById(HIGHLIGHT_LAYER_ID)?.remove();

    return {
      ok: true,
      action: "clear_highlight",
    };
  }

  private getElementContext(element: HTMLElement): GuideLayerElementContext {
    const rect = element.getBoundingClientRect();

    return {
      id: element.dataset.guidelayerId ?? "",
      role: this.getRole(element),
      name: this.getAccessibleName(element),
      text: this.compactText(element.innerText || element.textContent || ""),
      action: element.dataset.guidelayerAction ?? null,
      state: element.dataset.guidelayerState ?? null,
      tagName: element.tagName.toLowerCase(),
      disabled: this.isDisabled(element),
      visible: this.isVisible(element),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  }

  private getRole(element: HTMLElement) {
    const explicitRole = element.getAttribute("role");

    if (explicitRole) {
      return explicitRole;
    }

    const tagName = element.tagName.toLowerCase();

    if (tagName === "button") {
      return "button";
    }

    if (tagName === "a") {
      return "link";
    }

    if (tagName === "input") {
      const type = element.getAttribute("type") ?? "text";
      return type === "checkbox" ? "checkbox" : "textbox";
    }

    if (tagName === "select") {
      return "combobox";
    }

    if (tagName === "textarea") {
      return "textbox";
    }

    if (tagName === "section") {
      return "region";
    }

    return tagName;
  }

  private getAccessibleName(element: HTMLElement) {
    const ariaLabel = element.getAttribute("aria-label");

    if (ariaLabel) {
      return this.compactText(ariaLabel);
    }

    const labelledBy = element.getAttribute("aria-labelledby");

    if (labelledBy) {
      const labelText = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText ?? "")
        .join(" ");

      if (labelText.trim()) {
        return this.compactText(labelText);
      }
    }

    const title = element.getAttribute("title");

    if (title) {
      return this.compactText(title);
    }

    if (element instanceof HTMLImageElement && element.alt) {
      return this.compactText(element.alt);
    }

    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement
    ) {
      return this.compactText(element.value || element.placeholder || "");
    }

    return this.compactText(element.innerText || element.textContent || "");
  }

  private compactText(text: string) {
    return text.replace(/\s+/g, " ").trim().slice(0, 240);
  }

  private isDisabled(element: HTMLElement) {
    if (
      element instanceof HTMLButtonElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    ) {
      return element.disabled;
    }

    return element.getAttribute("aria-disabled") === "true";
  }

  private isVisible(element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);

    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.opacity !== "0"
    );
  }

  private renderHighlight(rect: DOMRect, label: string) {
    document.getElementById(HIGHLIGHT_LAYER_ID)?.remove();

    const layer = document.createElement("div");
    layer.id = HIGHLIGHT_LAYER_ID;
    layer.style.position = "fixed";
    layer.style.inset = "0";
    layer.style.pointerEvents = "none";
    layer.style.zIndex = "2147483647";

    const boxWidth = rect.width + 16;
    const boxHeight = rect.height + 16;
    const boxLeft = this.clamp(rect.left - 8, 8, window.innerWidth - boxWidth - 8);
    const boxTop = this.clamp(rect.top - 8, 8, window.innerHeight - boxHeight - 8);

    const box = document.createElement("div");
    box.id = HIGHLIGHT_BOX_ID;
    box.style.position = "fixed";
    box.style.left = `${boxLeft}px`;
    box.style.top = `${boxTop}px`;
    box.style.width = `${boxWidth}px`;
    box.style.height = `${boxHeight}px`;
    box.style.border = "3px solid #7c3aed";
    box.style.borderRadius = "14px";
    box.style.boxShadow =
      "0 0 0 9999px rgba(15, 23, 42, 0.35), 0 20px 45px rgba(124, 58, 237, 0.35)";
    box.style.background = "rgba(124, 58, 237, 0.08)";

    const labelElement = document.createElement("div");
    labelElement.id = HIGHLIGHT_LABEL_ID;
    labelElement.textContent = label;
    labelElement.style.position = "fixed";
    labelElement.style.maxWidth = "320px";
    labelElement.style.borderRadius = "999px";
    labelElement.style.background = "#7c3aed";
    labelElement.style.color = "white";
    labelElement.style.padding = "8px 12px";
    labelElement.style.fontFamily =
      "Arial, Helvetica, system-ui, sans-serif";
    labelElement.style.fontSize = "13px";
    labelElement.style.fontWeight = "700";
    labelElement.style.boxShadow = "0 12px 28px rgba(15, 23, 42, 0.28)";
    labelElement.style.whiteSpace = "nowrap";

    layer.appendChild(box);
    layer.appendChild(labelElement);
    document.body.appendChild(layer);

    const labelRect = labelElement.getBoundingClientRect();
    const labelLeft = this.clamp(
      boxLeft,
      8,
      window.innerWidth - labelRect.width - 8,
    );
    const preferredLabelTop = boxTop - labelRect.height - 8;
    const labelTop =
      preferredLabelTop >= 8 ? preferredLabelTop : boxTop + boxHeight + 8;

    labelElement.style.left = `${labelLeft}px`;
    labelElement.style.top = `${this.clamp(
      labelTop,
      8,
      window.innerHeight - labelRect.height - 8,
    )}px`;
  }

  private clamp(value: number, min: number, max: number) {
    if (max < min) {
      return min;
    }

    return Math.min(Math.max(value, min), max);
  }

  private isBrowser() {
    return typeof window !== "undefined" && typeof document !== "undefined";
  }
}

export const GuideLayer = new GuideLayerClient();