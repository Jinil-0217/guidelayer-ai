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
  occluded: boolean;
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

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

const HIGHLIGHT_LAYER_ID = "guidelayer-highlight-layer";
const HIGHLIGHT_BOX_ID = "guidelayer-highlight-box";
const HIGHLIGHT_LABEL_ID = "guidelayer-highlight-label";

const HIGHLIGHT_Z_INDEX = 2147482000;
const VIEWPORT_MARGIN = 8;
const BOX_PADDING = 8;
const SCROLL_MARGIN = 96;

class GuideLayerClient {
  private workspaceId: string | null = null;
  private user: GuideLayerInitOptions["user"] = undefined;
  private getContextProvider: GuideLayerInitOptions["getContext"] = undefined;
  private actions = new Map<string, GuideLayerActionDefinition>();
  private obstructions = new Map<string, () => DOMRect | null>();
  private highlightTimeout: number | null = null;
  private activeHighlight: { element: HTMLElement; label: string } | null =
    null;
  private repositionHandler: (() => void) | null = null;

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

  registerObstruction(id: string, getRect: () => DOMRect | null) {
    this.obstructions.set(id, getRect);
  }

  unregisterObstruction(id: string) {
    this.obstructions.delete(id);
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

    const obstructionRects = this.getObstructionRects();

    const elements = Array.from(
      document.querySelectorAll<HTMLElement>("[data-guidelayer-id]"),
    ).map((element) => this.getElementContext(element, obstructionRects));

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

    if (!this.isVisible(element)) {
      return {
        ok: false,
        action: "highlight_element",
        reason: `Element "${id}" is not visible.`,
      };
    }

    const label = options.label ?? id;

    this.cancelHighlightTimeout();
    this.scrollIntoViewIfNeeded(element);

    this.activeHighlight = {
      element,
      label,
    };

    this.renderActiveHighlight();
    this.startTrackingHighlight();

    window.requestAnimationFrame(() => {
      this.renderActiveHighlight();
    });

    if (options.durationMs && options.durationMs > 0) {
      this.highlightTimeout = window.setTimeout(() => {
        this.clearHighlight();
      }, options.durationMs);
    }

    const occluded = this.isOccluded(
      this.toBox(element.getBoundingClientRect()),
      this.getObstructionRects(),
    );

    return {
      ok: true,
      action: "highlight_element",
      output: {
        id,
        label,
        occluded,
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

    this.cancelHighlightTimeout();
    this.stopTrackingHighlight();
    this.activeHighlight = null;
    document.getElementById(HIGHLIGHT_LAYER_ID)?.remove();

    return {
      ok: true,
      action: "clear_highlight",
    };
  }

  private scrollIntoViewIfNeeded(element: HTMLElement) {
    const rect = element.getBoundingClientRect();

    const isFullyVisible =
      rect.top >= SCROLL_MARGIN &&
      rect.bottom <= window.innerHeight - SCROLL_MARGIN;

    if (isFullyVisible) {
      return;
    }

    element.scrollIntoView({
      behavior: "auto",
      block: "center",
      inline: "nearest",
    });
  }

  private startTrackingHighlight() {
    if (this.repositionHandler) {
      return;
    }

    this.repositionHandler = () => {
      this.renderActiveHighlight();
    };

    window.addEventListener("scroll", this.repositionHandler, true);
    window.addEventListener("resize", this.repositionHandler);
  }

  private stopTrackingHighlight() {
    if (!this.repositionHandler) {
      return;
    }

    window.removeEventListener("scroll", this.repositionHandler, true);
    window.removeEventListener("resize", this.repositionHandler);
    this.repositionHandler = null;
  }

  private cancelHighlightTimeout() {
    if (this.highlightTimeout) {
      window.clearTimeout(this.highlightTimeout);
      this.highlightTimeout = null;
    }
  }

  private renderActiveHighlight() {
    if (!this.activeHighlight) {
      return;
    }

    const { element, label } = this.activeHighlight;

    if (!element.isConnected || !this.isVisible(element)) {
      this.clearHighlight();
      return;
    }

    const rect = element.getBoundingClientRect();
    const nodes = this.ensureHighlightNodes();

    const boxWidth = rect.width + BOX_PADDING * 2;
    const boxHeight = rect.height + BOX_PADDING * 2;

    const boxLeft = this.clamp(
      rect.left - BOX_PADDING,
      VIEWPORT_MARGIN,
      window.innerWidth - boxWidth - VIEWPORT_MARGIN,
    );

    const boxTop = this.clamp(
      rect.top - BOX_PADDING,
      VIEWPORT_MARGIN,
      window.innerHeight - boxHeight - VIEWPORT_MARGIN,
    );

    nodes.box.style.left = `${boxLeft}px`;
    nodes.box.style.top = `${boxTop}px`;
    nodes.box.style.width = `${boxWidth}px`;
    nodes.box.style.height = `${boxHeight}px`;

    nodes.label.textContent = label;

    const labelRect = nodes.label.getBoundingClientRect();

    const box: Box = {
      left: boxLeft,
      top: boxTop,
      right: boxLeft + boxWidth,
      bottom: boxTop + boxHeight,
      width: boxWidth,
      height: boxHeight,
    };

    const position = this.findLabelPosition(
      box,
      labelRect.width,
      labelRect.height,
    );

    nodes.label.style.left = `${position.left}px`;
    nodes.label.style.top = `${position.top}px`;
  }

  private findLabelPosition(
    box: Box,
    labelWidth: number,
    labelHeight: number,
  ) {
    const obstructions = this.getObstructionRects();

    const candidates = [
      { left: box.left, top: box.top - labelHeight - BOX_PADDING },
      { left: box.left, top: box.bottom + BOX_PADDING },
      {
        left: box.right - labelWidth,
        top: box.top - labelHeight - BOX_PADDING,
      },
      { left: box.right - labelWidth, top: box.bottom + BOX_PADDING },
      { left: box.left, top: box.top + box.height / 2 - labelHeight / 2 },
    ];

    for (const candidate of candidates) {
      const left = this.clamp(
        candidate.left,
        VIEWPORT_MARGIN,
        window.innerWidth - labelWidth - VIEWPORT_MARGIN,
      );

      const top = this.clamp(
        candidate.top,
        VIEWPORT_MARGIN,
        window.innerHeight - labelHeight - VIEWPORT_MARGIN,
      );

      const labelBox: Box = {
        left,
        top,
        right: left + labelWidth,
        bottom: top + labelHeight,
        width: labelWidth,
        height: labelHeight,
      };

      const hitsObstruction = obstructions.some((obstruction) =>
        this.intersects(labelBox, obstruction),
      );

      if (!hitsObstruction) {
        return { left, top };
      }
    }

    return {
      left: this.clamp(
        box.left,
        VIEWPORT_MARGIN,
        window.innerWidth - labelWidth - VIEWPORT_MARGIN,
      ),
      top: this.clamp(
        box.top - labelHeight - BOX_PADDING,
        VIEWPORT_MARGIN,
        window.innerHeight - labelHeight - VIEWPORT_MARGIN,
      ),
    };
  }

  private ensureHighlightNodes() {
    const existingLayer = document.getElementById(HIGHLIGHT_LAYER_ID);

    if (existingLayer) {
      return {
        box: document.getElementById(HIGHLIGHT_BOX_ID) as HTMLElement,
        label: document.getElementById(HIGHLIGHT_LABEL_ID) as HTMLElement,
      };
    }

    const layer = document.createElement("div");
    layer.id = HIGHLIGHT_LAYER_ID;
    layer.style.position = "fixed";
    layer.style.inset = "0";
    layer.style.pointerEvents = "none";
    layer.style.zIndex = String(HIGHLIGHT_Z_INDEX);

    const box = document.createElement("div");
    box.id = HIGHLIGHT_BOX_ID;
    box.style.position = "fixed";
    box.style.border = "3px solid #7c3aed";
    box.style.borderRadius = "14px";
    box.style.boxShadow =
      "0 0 0 9999px rgba(15, 23, 42, 0.35), 0 20px 45px rgba(124, 58, 237, 0.35)";
    box.style.background = "rgba(124, 58, 237, 0.08)";

    const label = document.createElement("div");
    label.id = HIGHLIGHT_LABEL_ID;
    label.style.position = "fixed";
    label.style.maxWidth = "320px";
    label.style.borderRadius = "999px";
    label.style.background = "#7c3aed";
    label.style.color = "#ffffff";
    label.style.padding = "8px 12px";
    label.style.fontFamily = "Arial, Helvetica, system-ui, sans-serif";
    label.style.fontSize = "13px";
    label.style.fontWeight = "700";
    label.style.whiteSpace = "nowrap";
    label.style.boxShadow = "0 12px 28px rgba(15, 23, 42, 0.28)";

    layer.appendChild(box);
    layer.appendChild(label);
    document.body.appendChild(layer);

    return {
      box,
      label,
    };
  }

  private getObstructionRects() {
    const rects: DOMRect[] = [];

    for (const getRect of this.obstructions.values()) {
      const rect = getRect();

      if (rect && rect.width > 0 && rect.height > 0) {
        rects.push(rect);
      }
    }

    return rects;
  }

  private intersects(box: Box, obstruction: DOMRect) {
    return (
      box.left < obstruction.right &&
      box.right > obstruction.left &&
      box.top < obstruction.bottom &&
      box.bottom > obstruction.top
    );
  }

  private isOccluded(box: Box, obstructions: DOMRect[]) {
    const area = box.width * box.height;

    if (area <= 0) {
      return false;
    }

    return obstructions.some((obstruction) => {
      const overlapWidth = Math.max(
        0,
        Math.min(box.right, obstruction.right) -
          Math.max(box.left, obstruction.left),
      );

      const overlapHeight = Math.max(
        0,
        Math.min(box.bottom, obstruction.bottom) -
          Math.max(box.top, obstruction.top),
      );

      return (overlapWidth * overlapHeight) / area > 0.5;
    });
  }

  private toBox(rect: DOMRect): Box {
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
  }

  private getElementContext(
    element: HTMLElement,
    obstructions: DOMRect[],
  ): GuideLayerElementContext {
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
      occluded: this.isOccluded(this.toBox(rect), obstructions),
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