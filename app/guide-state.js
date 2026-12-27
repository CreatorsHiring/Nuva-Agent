// Persistent, dynamic on-screen step-by-step Guide state for Nuva.
// Retained across voice/text turns until completed or dismissed by the user.

const STATUSES = new Set(["pending", "active", "done", "skipped", "failed"]);
const MAX_STEPS = 12;
const MAX_TITLE = 120;
const MAX_DETAIL = 260;
const MAX_COMMAND = 360;
const MAX_PROMPT = 240;

function cleanLine(value, max) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function normalizeStatus(status) {
  if (typeof status !== "string") return "pending";
  const key = status.trim().toLowerCase();
  if (key === "in_progress" || key === "running" || key === "current")
    return "active";
  if (key === "complete" || key === "completed" || key === "finished")
    return "done";
  if (key === "error") return "failed";
  return STATUSES.has(key) ? key : "pending";
}

function normalizeStep(item) {
  if (typeof item === "string") {
    const title = cleanLine(item, MAX_TITLE);
    return title ? { title, detail: "", command: "", status: "pending" } : null;
  }
  if (!item || typeof item !== "object") return null;
  const title = cleanLine(item.title || item.label || item.name, MAX_TITLE);
  if (!title) return null;
  return {
    title,
    detail: cleanLine(item.detail || item.description || item.note, MAX_DETAIL),
    command: cleanLine(item.command || item.cmd, MAX_COMMAND),
    status: normalizeStatus(item.status),
  };
}

function parseGuidePayload(raw) {
  if (raw === undefined || raw === null)
    throw Error("Invalid guide payload.");
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) throw Error("Invalid guide payload.");
    if (/^(?:clear|close|hide|done|dismiss)$/i.test(trimmed))
      return { clear: true };
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw Error("Invalid guide payload: expected JSON object or 'clear'.");
    }
    return parseGuidePayload(parsed);
  }
  if (typeof raw !== "object" || Array.isArray(raw))
    throw Error("Invalid guide payload: expected JSON object.");

  if (raw.clear === true || raw.action === "clear" || raw.hide === true)
    return { clear: true };

  // Partial update: dynamically update one step without losing the rest.
  if (raw.update && typeof raw.update === "object") {
    const u = raw.update;
    const stepIndex = Number(u.step ?? u.index);
    const title = cleanLine(u.title || u.match, MAX_TITLE);
    if (
      (!Number.isInteger(stepIndex) || stepIndex < 1 || stepIndex > MAX_STEPS) &&
      !title
    ) {
      throw Error(
        "Invalid guide payload: update needs a 1-based step number or title.",
      );
    }
    const update = {
      ...(Number.isInteger(stepIndex) ? { step: stepIndex } : {}),
      ...(title ? { title } : {}),
      ...(u.status !== undefined ? { status: normalizeStatus(u.status) } : {}),
      ...(u.detail !== undefined
        ? { detail: cleanLine(u.detail, MAX_DETAIL) }
        : {}),
      ...(u.command !== undefined
        ? { command: cleanLine(u.command, MAX_COMMAND) }
        : {}),
    };
    return {
      update,
      ...(raw.prompt !== undefined
        ? { prompt: cleanLine(raw.prompt, MAX_PROMPT) }
        : {}),
      ...(raw.title !== undefined
        ? { title: cleanLine(raw.title, MAX_TITLE) }
        : {}),
    };
  }

  // Prompt-only or completion update on the existing guide.
  if (!Array.isArray(raw.steps) && (raw.prompt !== undefined || raw.title !== undefined)) {
    return {
      ...(raw.title !== undefined
        ? { title: cleanLine(raw.title, MAX_TITLE) }
        : {}),
      ...(raw.prompt !== undefined
        ? { prompt: cleanLine(raw.prompt, MAX_PROMPT) }
        : {}),
    };
  }

  if (!Array.isArray(raw.steps) || !raw.steps.length)
    throw Error("Invalid guide payload: steps must be a non-empty array.");
  if (raw.steps.length > MAX_STEPS)
    throw Error(`Invalid guide payload: max ${MAX_STEPS} steps.`);

  const steps = raw.steps.map(normalizeStep).filter(Boolean);
  if (!steps.length)
    throw Error("Invalid guide payload: no valid steps found.");

  return {
    title: cleanLine(raw.title, MAX_TITLE) || "Guide",
    prompt: cleanLine(raw.prompt, MAX_PROMPT),
    steps,
  };
}

class GuideState {
  constructor() {
    this.data = null;
  }

  get active() {
    return !!this.data && Array.isArray(this.data.steps) && this.data.steps.length > 0;
  }

  apply(raw) {
    const payload = parseGuidePayload(raw);
    if (payload.clear) {
      this.clear();
      return { cleared: true, snapshot: null, summary: "On-screen guide closed." };
    }

    if (payload.update) {
      if (!this.active)
        throw Error("No active guide to update. Send a full steps list first.");
      const u = payload.update;
      let idx = -1;
      if (u.step) idx = u.step - 1;
      if ((idx < 0 || idx >= this.data.steps.length) && u.title) {
        const needle = u.title.toLowerCase();
        idx = this.data.steps.findIndex((s) =>
          s.title.toLowerCase().includes(needle),
        );
      }
      if (idx < 0 || idx >= this.data.steps.length)
        throw Error("Could not find that guide step to update.");
      const current = this.data.steps[idx];
      this.data.steps[idx] = {
        ...current,
        ...(u.status !== undefined ? { status: u.status } : {}),
        ...(u.detail !== undefined ? { detail: u.detail } : {}),
        ...(u.command !== undefined ? { command: u.command } : {}),
      };
      if (payload.title) this.data.title = payload.title;
      if (payload.prompt !== undefined) this.data.prompt = payload.prompt;
      this.data.updatedAt = Date.now();
      return {
        cleared: false,
        snapshot: this.snapshot(),
        summary: `Updated step ${idx + 1} (${this.data.steps[idx].status}): ${this.data.steps[idx].title}.`,
      };
    }

    if (!payload.steps) {
      if (!this.active)
        throw Error("No active guide to update. Send a full steps list first.");
      if (payload.title) this.data.title = payload.title;
      if (payload.prompt !== undefined) this.data.prompt = payload.prompt;
      this.data.updatedAt = Date.now();
      return {
        cleared: false,
        snapshot: this.snapshot(),
        summary: "Updated on-screen guide prompt.",
      };
    }

    this.data = {
      title: payload.title,
      prompt: payload.prompt,
      steps: payload.steps,
      updatedAt: Date.now(),
    };
    return {
      cleared: false,
      snapshot: this.snapshot(),
      summary: `Guide shown on screen (${this.data.steps.length} steps): ${this.data.title}.`,
    };
  }

  clear() {
    this.data = null;
  }

  snapshot() {
    if (!this.active) return null;
    const done = this.data.steps.filter(
      (s) => s.status === "done" || s.status === "skipped",
    ).length;
    return {
      title: this.data.title,
      prompt: this.data.prompt,
      steps: this.data.steps.map((s) => ({ ...s })),
      done,
      total: this.data.steps.length,
      completed: done === this.data.steps.length,
      updatedAt: this.data.updatedAt,
    };
  }

  describe() {
    if (!this.active) return "";
    const snap = this.snapshot();
    const lines = [
      "Active on-screen guide (retain and update dynamically via show_guide until completed):",
      `Title: ${snap.title} (${snap.done}/${snap.total} done)`,
    ];
    snap.steps.forEach((step, i) => {
      const cmd = step.command ? ` — cmd: \`${step.command}\`` : "";
      const detail = step.detail ? ` (${step.detail})` : "";
      lines.push(`${i + 1}. [${step.status}] ${step.title}${cmd}${detail}`);
    });
    if (snap.prompt) lines.push(`Prompt shown to user: ${snap.prompt}`);
    return lines.join("\n");
  }
}

module.exports = {
  GuideState,
  parseGuidePayload,
  MAX_STEPS,
};
