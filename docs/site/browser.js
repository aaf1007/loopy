// The build supplies the article index in this script so file URLs work without fetch.
const dialog = document.querySelector("dialog");
const results = dialog.querySelector(".results");
const input = dialog.querySelector("input");
const status = dialog.querySelector(".status");
const filters = dialog.querySelectorAll(".filters button");
let collection = "All";

function normalize(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function matches(article, query) {
  const words = query.split(" ");
  const title = normalize(article.title);
  let best;
  for (const section of article.sections) {
    const heading = normalize(section.title);
    const content = normalize(section.text);
    if (
      !words.every(
        (word) => title.includes(word) || heading.includes(word) || content.includes(word),
      )
    )
      continue;
    const score =
      (title === query ? 100 : 0) +
      (heading === query ? 80 : heading.includes(query) ? 40 : 0) +
      (content.includes(query) ? 15 : 0) +
      words.reduce(
        (total, word) => total + (title.includes(word) ? 6 : 0) + (heading.includes(word) ? 4 : 0),
        0,
      );
    if (!best || score > best.score) best = { article, section, score };
  }
  return best;
}

function snippet(section, query) {
  const text = section.text.trim();
  const lower = text.toLowerCase();
  const phrase = lower.indexOf(query);
  const position =
    phrase >= 0 ? phrase : Math.max(0, ...query.split(" ").map((word) => lower.indexOf(word)));
  const start = position > 60 ? text.lastIndexOf(" ", position - 36) + 1 : 0;
  const excerpt =
    (start ? "…" : "") + text.slice(start, start + 145) + (text.length > start + 145 ? "…" : "");
  const fragment = document.createDocumentFragment();
  if (!query) {
    fragment.append(excerpt);
    return fragment;
  }
  // Normalization limits the pattern to letters, numbers and spaces.
  const terms = new RegExp("(" + query.split(" ").join("|") + ")", "iu");
  for (const [index, part] of excerpt.split(terms).entries()) {
    if (index % 2 === 0) fragment.append(part);
    else {
      const highlight = document.createElement("mark");
      highlight.textContent = part;
      fragment.append(highlight);
    }
  }
  return fragment;
}

function search() {
  const query = normalize(input.value);
  const entries = library.filter(
    (article) => collection === "All" || article.collection === collection,
  );
  const found = query
    ? entries
        .map((article) => matches(article, query))
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
    : entries
        .map((article) => ({ article, section: article.sections[0] }))
        .sort((a, b) => a.article.title.localeCompare(b.article.title));
  results.replaceChildren();
  results.scrollTop = 0;
  status.textContent = found.length
    ? `${found.length} ${found.length === 1 ? "article" : "articles"}`
    : "No matches. Try a shorter phrase or a different collection.";
  for (const { article, section } of found) {
    const row = document.createElement("a");
    row.href = article.url + (section.depth > 1 ? "#" + section.id : "");
    const name = document.createElement("strong");
    name.textContent = article.title;
    const subtitle = document.createElement("small");
    subtitle.textContent = article.collection + (section.depth > 1 ? "  /  " + section.title : "");
    const body = document.createElement("span");
    body.append(snippet(section, query));
    row.append(subtitle, name, body);
    row.onclick = () => dialog.close();
    results.append(row);
  }
}

function filterBy(label) {
  collection = label;
  for (const btn of filters) btn.setAttribute("aria-pressed", String(btn.textContent === label));
  search();
}

function openSearch(text = "") {
  input.value = text;
  filterBy("All");
  dialog.showModal();
  input.focus();
  input.select();
}

for (const button of document.querySelectorAll("[data-search]")) {
  button.onclick = () => openSearch(button.dataset.search);
}
for (const filter of filters) filter.onclick = () => filterBy(filter.textContent);
input.oninput = search;
dialog.querySelector("[data-close]").onclick = () => dialog.close();
dialog.onclick = (event) => {
  if (event.target === dialog) dialog.close();
};
document.addEventListener("keydown", (event) => {
  if (
    (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) ||
    (event.key === "/" && !dialog.open)
  ) {
    event.preventDefault();
    if (!dialog.open) openSearch();
  } else if (dialog.open) {
    const active = document.activeElement;
    if (event.key === "Escape") {
      event.preventDefault();
      dialog.close();
    } else if (event.key === "Enter" && active === input) {
      results.firstElementChild?.click();
    } else if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      (active === input || results.contains(active))
    ) {
      event.preventDefault();
      if (event.key === "ArrowDown") {
        (active === input ? results.firstElementChild : active.nextElementSibling)?.focus();
      } else {
        (active === input
          ? results.lastElementChild
          : (active.previousElementSibling ?? input)
        )?.focus();
      }
    }
  }
});
if (!/Mac|iPhone|iPad/.test(navigator.platform)) {
  for (const key of document.querySelectorAll("kbd")) key.textContent = "Ctrl K";
}

const themeButton = document.querySelector(".theme");
themeButton.onclick = () => {
  const root = document.documentElement;
  const theme = getComputedStyle(root).colorScheme === "dark" ? "light" : "dark";
  root.dataset.theme = theme;
  try {
    localStorage.setItem("loopy-docs-theme", theme);
  } catch {
    /* Storage can be disabled for file URLs. */
  }
};

const menu = document.querySelector(".navigation");
menu.onclick = () => {
  const open = menu.getAttribute("aria-expanded") === "true";
  menu.setAttribute("aria-expanded", String(!open));
  document.getElementById("navigation").classList.toggle("open", !open);
};

const current = document.querySelector(".sidebar [aria-current]");
if (current)
  current.parentElement.scrollTop = current.offsetTop - current.parentElement.clientHeight / 3;
const copy = document.querySelector("[data-copy]");
if (copy) {
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      copy.querySelector("span").textContent = "Copied";
      setTimeout(() => (copy.querySelector("span").textContent = "Copy link"), 1800);
    } catch {
      window.prompt("Copy the link to this page", location.href);
    }
  };
}
for (const link of document.querySelectorAll(".compact a")) {
  link.onclick = () => (link.closest("details").open = false);
}
for (const expand of document.querySelectorAll("[data-expand]")) {
  expand.onclick = () => {
    const diagram = document.createElement("dialog");
    diagram.setAttribute("aria-label", "Expanded diagram");
    diagram.className = "diagram";
    const close = document.createElement("button");
    close.textContent = "Close";
    close.onclick = () => diagram.close();
    const svg = expand.parentElement.querySelector("svg");
    const frame = document.createElement("div");
    frame.append(svg);
    diagram.append(close, frame);
    diagram.onclose = () => {
      expand.before(svg);
      diagram.remove();
    };
    document.body.append(diagram);
    diagram.showModal();
  };
}
const outline = document.querySelector(".outline");
if (outline) {
  const headings = document.querySelectorAll("article h2");
  const markHeading = () => {
    let id;
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top > 125) break;
      id = heading.id;
    }
    for (const link of outline.querySelectorAll("a"))
      link.classList.toggle("active", link.hash === "#" + id);
  };
  document.addEventListener("scroll", markHeading, { passive: true });
  markHeading();
}
