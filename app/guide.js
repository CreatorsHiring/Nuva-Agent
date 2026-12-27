const card = document.getElementById("card");
const dot = document.getElementById("dot");
const titleEl = document.getElementById("title");
const progressEl = document.getElementById("progress");
const barEl = document.getElementById("bar");
const stepsEl = document.getElementById("steps");
const footerEl = document.getElementById("footer");
const promptEl = document.getElementById("prompt");
const closeBtn = document.getElementById("close");

closeBtn.addEventListener("click", () => {
  window.nuvaGuide.dismiss();
});

function markerText(status, index) {
  if (status === "done") return "✓";
  if (status === "failed") return "!";
  if (status === "skipped") return "–";
  return String(index + 1);
}

function render(state) {
  if (!state || !Array.isArray(state.steps) || !state.steps.length) {
    card.hidden = true;
    return;
  }

  titleEl.textContent = state.title || "Guide";
  progressEl.textContent = `${state.done} / ${state.total}`;
  const pct = state.total ? Math.round((state.done / state.total) * 100) : 0;
  barEl.style.width = `${pct}%`;
  barEl.classList.toggle("completed", Boolean(state.completed));
  dot.classList.toggle("completed", Boolean(state.completed));

  stepsEl.textContent = "";
  state.steps.forEach((step, idx) => {
    const li = document.createElement("li");
    li.className = `step ${step.status || "pending"}`;

    const marker = document.createElement("span");
    marker.className = "marker";
    marker.textContent = markerText(step.status, idx);

    const body = document.createElement("div");
    body.className = "body";

    const st = document.createElement("div");
    st.className = "step-title";
    st.textContent = step.title;
    body.appendChild(st);

    if (step.detail) {
      const detail = document.createElement("div");
      detail.className = "detail";
      detail.textContent = step.detail;
      body.appendChild(detail);
    }

    if (step.command) {
      const row = document.createElement("div");
      row.className = "cmd-row";
      const code = document.createElement("code");
      code.className = "cmd";
      code.textContent = step.command;
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "copy-btn";
      copy.textContent = "Copy";
      copy.addEventListener("click", () => {
        window.nuvaGuide.copy(step.command);
        copy.textContent = "Copied";
        setTimeout(() => {
          copy.textContent = "Copy";
        }, 1200);
      });
      row.append(code, copy);
      body.appendChild(row);
    }

    li.append(marker, body);
    stepsEl.appendChild(li);
  });

  if (state.prompt) {
    promptEl.textContent = state.prompt;
    footerEl.hidden = false;
  } else {
    footerEl.hidden = true;
  }

  card.hidden = false;
  requestAnimationFrame(() => {
    const height = Math.ceil(card.getBoundingClientRect().height);
    window.nuvaGuide.resize(height);
  });
}

window.nuvaGuide.onState(render);
window.nuvaGuide.getState().then(render).catch(() => {});
