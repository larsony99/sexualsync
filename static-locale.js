/* Localizes only the authored static HTML pages that explicitly load this file. */
(() => {
  "use strict";
  // English only in this fork: no language picker and no translation on the static pages.
  const TRANSLATION_ENABLED = false;
  if (!TRANSLATION_ENABLED) return;
  const STORAGE_KEY = "sexualsync:locale";
  const russian = window.SexualsyncStaticRussian || {};
  const textSources = new WeakMap();
  const attributeSources = new WeakMap();
  const ignored = "script, style, svg, [data-static-locale-ignore]";
  const attributes = ["aria-label", "title", "alt", "placeholder"];
  let locale = "en";
  let queued = false;

  function detectLocale() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "ru" || saved === "en") return saved;
    } catch { /* Private browsing may disable storage. */ }
    return navigator.language.toLowerCase().startsWith("ru") ? "ru" : "en";
  }

  function translated(source) {
    if (locale !== "ru") return source;
    const normalized = source.replace(/\s+/g, " ").trim();
    const value = russian[normalized];
    if (value === undefined) return source;
    const leading = source.match(/^\s*/)[0];
    const trailing = source.match(/\s*$/)[0];
    return leading + value + trailing;
  }

  function updateText(node) {
    if (!node.parentElement || node.parentElement.closest(ignored)) return;
    let record = textSources.get(node);
    // Presentation navigation and thank-you states may replace authored text.
    if (!record || node.data !== record.last) {
      record = { source: node.data, last: node.data };
      textSources.set(node, record);
    }
    const next = translated(record.source);
    record.last = next;
    if (node.data !== next) node.data = next;
  }

  function updateAttribute(element, name) {
    let records = attributeSources.get(element);
    if (!records) {
      records = new Map();
      attributeSources.set(element, records);
    }
    const current = element.getAttribute(name);
    if (current === null) return;
    let record = records.get(name);
    if (!record || current !== record.last) {
      record = { source: current, last: current };
      records.set(name, record);
    }
    const next = translated(record.source);
    record.last = next;
    if (current !== next) element.setAttribute(name, next);
  }

  function applyLocale() {
    document.documentElement.lang = locale;
    const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) updateText(walker.currentNode);
    document.querySelectorAll("[aria-label], [title], [alt], [placeholder]").forEach((element) => {
      if (!element.closest(ignored)) attributes.forEach((name) => updateAttribute(element, name));
    });
    document.querySelectorAll('meta[name="description"], meta[property="og:title"], meta[property="og:description"]').forEach((element) => updateAttribute(element, "content"));
    const label = locale === "ru" ? "Язык" : "Language";
    if (pickerLabel.textContent !== label) pickerLabel.textContent = label;
    pickerSelect.setAttribute("aria-label", locale === "ru" ? "Язык страницы" : "Page language");
    pickerSelect.value = locale;
  }

  const picker = document.createElement("aside");
  picker.className = "static-locale-picker";
  if (document.querySelector(".deck")) picker.className += " static-locale-picker--presentation";
  picker.setAttribute("data-static-locale-ignore", "");
  const pickerLabel = document.createElement("label");
  pickerLabel.htmlFor = "static-page-language";
  const pickerSelect = document.createElement("select");
  pickerSelect.id = "static-page-language";
  for (const [value, label] of [["en", "English"], ["ru", "Русский"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    pickerSelect.append(option);
  }
  picker.append(pickerLabel, pickerSelect);
  // The presentation uses document-level keys, taps and swipes to navigate.
  for (const event of ["click", "keydown", "touchstart", "touchend"]) {
    picker.addEventListener(event, (event) => event.stopPropagation());
  }
  pickerSelect.addEventListener("change", () => {
    locale = pickerSelect.value === "ru" ? "ru" : "en";
    try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* Keep the in-page choice. */ }
    applyLocale();
  });
  document.body.append(picker);
  locale = detectLocale();
  applyLocale();

  // Newly selected slide names remain localized, including after switching back.
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      applyLocale();
    });
  }).observe(document.body, { childList: true, characterData: true, subtree: true });
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      locale = detectLocale();
      applyLocale();
    }
  });
  window.addEventListener("pageshow", () => {
    locale = detectLocale();
    applyLocale();
  });
})();
