// The whole site is one page; this is just the sidebar (search filter, scroll highlight, mobile
// drawer) and the test checklist's persistence in localStorage.
(() => {
  const topLinks = [...document.querySelectorAll("#toc > a")];
  const links = [...document.querySelectorAll("#toc a")];

  // --- Sidebar drawer on narrow screens ---
  const side = document.getElementById("side");
  const scrim = document.getElementById("scrim");
  const open = document.getElementById("side-open");
  const closeSide = () => { side.classList.remove("open"); scrim.hidden = true; };
  open.addEventListener("click", () => { side.classList.add("open"); scrim.hidden = false; });
  scrim.addEventListener("click", closeSide);
  links.forEach(a => a.addEventListener("click", closeSide));

  // --- Search: narrow the contents to matching sections, Enter jumps to the first one ---
  const search = document.getElementById("search");
  const showAll = () => {
    links.forEach(a => { a.style.display = ""; });
    document.querySelector(".toc-sub").style.display = "";
  };
  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    if (!query) { showAll(); return; }
    let first = null;
    for (const a of links) {
      const section = document.querySelector(a.getAttribute("href"));
      const hit = section && (a.textContent + " " + section.textContent).toLowerCase().includes(query);
      a.style.display = hit ? "" : "none";
      if (hit && !first) first = a;
    }
    document.querySelector(".toc-sub").style.display = [...document.querySelectorAll(".toc-sub a")].some(a => a.style.display !== "none") ? "" : "none";
    search.dataset.first = first ? first.getAttribute("href") : "";
  });
  search.addEventListener("keydown", event => {
    if (event.key !== "Enter" || !search.dataset.first) return;
    closeSide();
    document.querySelector(search.dataset.first).scrollIntoView();
  });

  // --- Highlight the section currently in view ---
  const spy = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      topLinks.forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + entry.target.id));
    }
  }, { rootMargin: "-15% 0px -75% 0px" });
  topLinks.forEach(a => spy.observe(document.querySelector(a.getAttribute("href"))));

  // --- Agent briefs: docs/briefs.js is generated from the workbench's own functions, so the text is the same ---
  document.querySelectorAll(".brief").forEach(box => {
    const text = (window.PbrBriefs ?? {})[box.dataset.brief] ?? "";
    const pre = box.querySelector("pre");
    const copied = box.querySelector(".copied");
    pre.textContent = text;
    const say = message => {
      copied.textContent = message; copied.hidden = false;
      clearTimeout(say.timer);
      say.timer = setTimeout(() => { copied.hidden = true; }, 3500);
    };
    box.querySelector(".copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text);
        say("已复制，粘贴给你的 AI 编程助手");
      } catch {
        // The clipboard was refused: show the text and select it, so Ctrl+C still works.
        box.querySelector("details").open = true;
        const range = document.createRange();
        range.selectNodeContents(pre);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        say("浏览器没有允许自动复制，已选中全文，请按 Ctrl+C");
      }
    });
  });

  // --- Test checklist: the ticks stay with this browser ---
  const box = document.getElementById("checklist-box");
  const inputs = [...box.querySelectorAll("input")];
  const KEY = "pbr.docs.checklist";
  // localStorage refuses (private modes, some file:// cases) without telling us first; the page works without it.
  const store = {
    load: () => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } },
    save: list => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} },
    clear: () => { try { localStorage.removeItem(KEY); } catch {} },
  };
  const state = new Set(store.load());
  const render = () => {
    document.getElementById("check-count").textContent = String(inputs.filter(input => input.checked).length);
    inputs.forEach(input => input.closest("label").classList.toggle("done", input.checked));
  };
  inputs.forEach(input => {
    input.checked = state.has(input.dataset.t);
    input.addEventListener("change", () => {
      if (input.checked) state.add(input.dataset.t); else state.delete(input.dataset.t);
      store.save([...state]);
      render();
    });
  });
  document.getElementById("check-reset").addEventListener("click", () => {
    inputs.forEach(input => { input.checked = false; });
    state.clear();
    store.clear();
    render();
  });
  render();
})();
