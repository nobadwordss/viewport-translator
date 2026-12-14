const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawn } = require("node:child_process");
const { test } = require("node:test");

const source = readFileSync(join(__dirname, "../viewport-translator.user.js"), "utf8");

async function browserTests() {
  const script = await fetch("/source").then(response => response.text());
  const generation = "a".repeat(32);
  const oldCacheKey = "translation:v1:" + "1".repeat(64);
  const diskKeys = values => Array.from(values.keys()).filter(name => name.startsWith("translation:v"));
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const until = async (predicate, message) => {
    for (let i = 0; i < 100 && !predicate(); i += 1) await sleep(30);
    assert(predicate(), message);
  };
  const defaultKey = ["api-key:openai", "fixture-api-key"];
  const site = (enabled, allow = [], deny = []) => ({ enabled, allow, deny });
  const opened = [];

  function storage(entries = [defaultKey]) {
    const values = new Map(entries);
    const listeners = new Map();
    const notify = (name, previous, value, origin) => {
      for (const { tab, callback } of listeners.get(name) ?? []) {
        callback(name, previous, value, tab !== origin);
      }
    };
    return {
      values, listeners,
      write(name, value, { origin, notifyTabs = true } = {}) {
        const previous = values.get(name);
        if (value === undefined) values.delete(name);
        else values.set(name, value);
        if (notifyTabs) notify(name, previous, value, origin);
      },
    };
  }

  async function open(options = {}) {
    const {
      path = "/", host = "example.test", scheme = "https:", html = "<p>Public article text</p>",
      shared = storage(), incognito = false, managerVersion = "5.5.1", touch = false, setup,
      scriptHandler = "Tampermonkey", browserName = "Firefox", injectInto = "content", firefoxContent = true,
    } = options;
    const frame = document.createElement("iframe");
    const ready = new Promise(resolve => { frame.onload = resolve; });
    frame.src = "/fixture";
    frame.width = 900;
    frame.height = 300;
    frame.style.cssText = "position:fixed; top:0; left:0; border:0";
    document.body.append(frame);
    await ready;
    opened.push(frame);
    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    win.history.replaceState(null, "", path);
    doc.body.innerHTML = html;
    setup?.(doc);
    const requests = [];
    const menus = new Map();
    const watches = new Set();
    let nextMenu = 0;
    const realLocation = win.location;
    const location = {
      hostname: host.split(":")[0],
      port: host.split(":")[1] ?? "",
      protocol: scheme,
      origin: scheme + "//" + host,
      get pathname() { return realLocation.pathname; },
      get search() { return realLocation.search; },
      get hash() { return realLocation.hash; },
    };
    const mocks = {
      location,
      GM_info: { scriptHandler, version: managerVersion, isIncognito: incognito, injectInto, platform: { browserName } },
      content: firefoxContent ? { fetch() {} } : undefined,
      fetch(url, init) {
        return new Promise((resolve, reject) => {
          const details = {
            url, method: init.method, headers: init.headers, data: init.body,
            onload(response) {
              resolve({
                ok: response.status >= 200 && response.status < 300, status: response.status,
                url: response.finalUrl, text: async () => response.responseText,
                headers: new win.Headers(response.headers),
              });
            },
          };
          const call = { details, fetchOptions: init, aborted: false };
          requests.push(call);
          init.signal.addEventListener("abort", () => {
            call.aborted = true;
            reject(new Error("Aborted"));
          }, { once: true });
        });
      },
      GM_getValue: name => shared.values.get(name),
      GM_setValue: (name, value) => shared.write(name, value, { origin: frame }),
      GM_deleteValue: name => shared.write(name, undefined, { origin: frame }),
      GM_listValues: () => Array.from(shared.values.keys()),
      GM_addValueChangeListener(name, callback) {
        if (!shared.listeners.has(name)) shared.listeners.set(name, []);
        shared.listeners.get(name).push({ tab: frame, callback });
      },
      GM_registerMenuCommand(label, handler) {
        menus.set(nextMenu, { label, handler });
        return nextMenu++;
      },
      GM_unregisterMenuCommand: id => menus.delete(id),
      GM_xmlhttpRequest(details) {
        const call = { details, aborted: false };
        requests.push(call);
        return { abort() { call.aborted = true; details.onabort(); } };
      },
      IntersectionObserver: class extends win.IntersectionObserver {
        constructor(callback, options) { super(callback, options); watches.add(this); }
        disconnect() { watches.delete(this); super.disconnect(); }
      },
      MutationObserver: class extends win.MutationObserver {
        constructor(callback) { super(callback); watches.add(this); }
        observe(target, options) {
          if (target === doc.documentElement && options.subtree) this.watchesPage = true;
          super.observe(target, options);
        }
        disconnect() { watches.delete(this); super.disconnect(); }
      },
    };
    const nativeMatch = win.matchMedia.bind(win);
    if (touch) win.matchMedia = query => query === "(pointer: coarse)"
      ? { matches: true, addEventListener() {} } : nativeMatch(query);
    new win.Function(...Object.keys(mocks), script)(...Object.values(mocks));
    return {
      doc, win, requests, watches, shared,
      navigate(url) {
        win.history.pushState(null, "", url);
        win.dispatchEvent(new win.Event("urlchange"));
      },
      menu(pattern) {
        const item = Array.from(menus.values()).find(({ label }) => pattern.test(label));
        assert(item, "Missing menu " + pattern);
        item.handler();
      },
    };
  }

  const noSend = async (tab, message) => {
    await sleep(300);
    assert(tab.requests.length === 0, message);
  };
  const inputGroups = call => JSON.parse(JSON.parse(call.details.data).input);
  const complete = (call, translate = () => "Translated text", usage) => {
    const translations = inputGroups(call).map(({ id, parts }) =>
      ({ id, parts: parts.map(translate) }));
    call.details.onload({
      status: 200,
      finalUrl: call.details.url,
      responseText: JSON.stringify({
        status: "completed", usage, output: [{ type: "message", content: [{
          type: "output_text", text: JSON.stringify({ translations }),
        }] }],
      }),
    });
  };
  const waitRequest = tab => until(() => tab.requests.length > 0, "No request for eligible content");

  function addShadowComment(doc, text) {
    let parent = doc.querySelector("bili-comments");
    for (const tag of ["bili-comment-thread-renderer", "bili-comment-renderer", "bili-rich-text"]) {
      const next = doc.createElement(tag);
      parent.attachShadow({ mode: "open" }).append(next);
      parent = next;
    }
    const content = doc.createElement("p");
    content.id = "contents";
    content.textContent = text;
    parent.attachShadow({ mode: "open" }).append(content);
  }

  const clicks = new WeakMap();
  function press(button) {
    assert(button && !button.disabled && clicks.has(button), "Action unavailable");
    clicks.get(button)({ isTrusted: true });
  }

  function openSettings(tab, menu = /^Translator Settings$/) {
    const buttons = tab.win.HTMLButtonElement.prototype;
    const add = buttons.addEventListener;
    buttons.addEventListener = function (type, handler, ...args) {
      if (type === "click") clicks.set(this, handler);
      return add.call(this, type, handler, ...args);
    };
    let root;
    const prototype = tab.win.Element.prototype;
    const attachShadow = prototype.attachShadow;
    prototype.attachShadow = function (options) {
      root = attachShadow.call(this, options);
      return root;
    };
    try { tab.menu(menu); } finally {
      prototype.attachShadow = attachShadow;
      buttons.addEventListener = add;
    }
    return root;
  }

  function openUsagePanel(tab) {
    const root = openSettings(tab);
    root.querySelector('[data-tab="usage"]').click();
    return root.querySelector("#usage");
  }

  async function selectedParts(tab, mode) {
    if (mode === "ChatGPT") {
      const root = openSettings(tab, /^Translate with ChatGPT/);
      const preview = root.querySelector("textarea");
      assert(!tab.requests.length, "Preview started a network request");
      return preview ? JSON.parse(preview.value.split("\n").at(-1)).flatMap(group => group.parts) : [];
    }
    if (mode === "manual") tab.menu(/^Translate Current View Once/);
    await waitRequest(tab);
    return inputGroups(tab.requests[0]).flatMap(group => group.parts);
  }

  // Freeze only the fixture window after its first request. The test runner keeps real time.
  function freezeTime(win) {
    let now = Math.floor(Date.now() / 1000) * 1000;
    let id = 0;
    const timers = new Map();
    const clearNative = win.clearTimeout.bind(win);
    win.Date.now = () => now;
    win.setTimeout = (callback, delay) => {
      assert(delay >= 0 && delay <= 2 ** 31 - 1, "Delay exceeds the browser timer range");
      timers.set(--id, { when: now + delay, callback });
      return id;
    };
    win.clearTimeout = handle => {
      if (!timers.delete(handle)) clearNative(handle);
    };
    return {
      get now() { return now; },
      scheduledAt(when) { return Array.from(timers.values()).some(timer => timer.when === when); },
      advance(ms) {
        now += ms;
        const due = Array.from(timers).sort((a, b) => a[1].when - b[1].when);
        for (const [handle, { when, callback }] of due) {
          if (when <= now && timers.delete(handle)) callback();
        }
      },
    };
  }

  function rateLimit(call, header) {
    call.details.onload({
      status: 429, finalUrl: call.details.url, responseText: "",
      headers: header == null ? {} : { "Retry-After": header },
      responseHeaders: header == null ? "" : "Content-Type: application/json\r\nrEtRy-AfTeR:\t" + header + "\r\n",
    });
  }

  const cases = [
    ["tab navigation is accessible, responsive and offline until API setup", async () => {
      const tab = await open({ touch: true });
      tab.win.frameElement.width = 360;
      tab.win.frameElement.height = 540;
      const root = openSettings(tab);
      const panel = root.querySelector("dialog");
      const tabs = root.querySelectorAll('[role="tab"]');
      const selected = () => root.querySelector('[aria-selected="true"]');
      assert(tabs.length === 6 && selected() === tabs[0] && panel.hasAttribute("data-touch"), "Mobile tabs missing");
      tabs[0].dispatchEvent(new tab.win.KeyboardEvent("keydown", { key: "End" }));
      assert(selected() === tabs[5] && root.activeElement === tabs[5], "Tab keyboard focus did not follow selection");
      for (const index of [2, 3, 4, 5, 0]) {
        tabs[index].click();
        const page = root.getElementById(tabs[index].getAttribute("aria-controls"));
        assert(!page.hidden && page.scrollWidth <= page.clientWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1,
          "Horizontal overflow in " + page.id);
        assert(root.querySelectorAll('[role="tabpanel"]:not([hidden])').length === 1, "Multiple active panels");
      }
      assert(!tab.requests.length, "Opening a non-API tab made a request");
      tabs[1].click();
      await waitRequest(tab);
      tab.requests[0].details.onload({ status: 200, responseText: '{"data":[{"id":"gpt-6-luna"}]}' });
      const check = Array.from(root.querySelectorAll("button")).find(button => button.textContent === "Test connection");
      await until(() => !check.disabled, "Connection test stayed disabled");
      press(check);
      const test = tab.requests[1].details;
      assert(test.method === "GET" && test.url.endsWith("/models") && test.data === undefined, "Test sent page text");
      test.onload({ status: 200, responseText: '{"data":[]}' });
      await until(() => root.textContent.includes("Model catalog reachable"), "No connection result");
    }],
    ["mobile site switches stay usable with long hostnames and update the ChatGPT option", async () => {
      const host = "very-long-site-name-for-layout-testing.example.test";
      const tab = await open({ touch: true, host });
      tab.win.frameElement.width = 320;
      const root = openSettings(tab);
      const general = root.querySelector("#general");
      const toggle = general.querySelector('[role="switch"]');
      const chat = Array.from(general.querySelectorAll("button")).find(button => button.textContent.includes("ChatGPT"));
      assert(toggle.getAttribute("aria-label").includes(host) && !toggle.checked && !chat.disabled, "Incorrect initial site settings");
      toggle.click();
      assert(toggle.checked && chat.disabled && chat.textContent.includes("Turn off automatic translation"),
        "ChatGPT option did not explain why it is unavailable");
      assert(general.scrollWidth <= general.clientWidth + 1 && toggle.getBoundingClientRect().width >= 18,
        "Long hostname displaced the switch");
      toggle.click();
      assert(!chat.disabled && !tab.requests.length && !tab.shared.values.has("site-policy:" + host),
        "A preview of the switch changed saved consent or requested translation");
    }],
    ["shortcut conflicts focus the right tab, disabled bindings and custom keys persist", async () => {
      let keydown;
      const tab = await open({ setup(doc) {
        const win = doc.defaultView;
        const add = win.addEventListener.bind(win);
        win.addEventListener = (type, handler, ...args) => {
          if (type === "keydown") keydown = handler;
          return add(type, handler, ...args);
        };
      } });
      const root = openSettings(tab);
      const form = root.querySelector("form");
      const [once, original] = root.querySelectorAll("#keys select");
      once.value = original.value;
      form.requestSubmit();
      assert(!root.querySelector("#keys").hidden && root.querySelector("dialog").open, "Duplicate shortcuts accepted");
      original.value = "";
      once.value = "Alt+Shift+L";
      form.requestSubmit();
      await until(() => !form.isConnected, "Keys did not save");
      const key = { isTrusted: true, altKey: true, composedPath: () => [tab.doc.body], preventDefault() {} };
      keydown({ ...key, code: "KeyY" });
      assert(!tab.requests.length && tab.shared.values.get("settings").shortcuts.original === "", "Old shortcut persisted");
      keydown({ ...key, code: "KeyL", shiftKey: true });
      await waitRequest(tab);
    }],
    ["site list revocations respect Save, retain path exclusions and override legacy entries", async () => {
      const shared = storage([["enabled-sites", ["legacy.test"]], ["site-block:blocked.test", true],
        ["site-policy:other.test", site(true, ["/docs"], ["/private"])]]);
      const tab = await open({ shared });
      const root = openSettings(tab);
      root.querySelector('[data-tab="sites"]').click();
      const list = root.querySelector("#sites .list");
      const boxes = list.querySelectorAll("input");
      assert(boxes.length === 3, "Missing saved sites");
      for (const box of boxes) box.click();
      const filter = root.querySelector("input[type=search]");
      filter.value = "legacy";
      filter.dispatchEvent(new tab.win.Event("input"));
      assert(list.children.length === 1 && !list.querySelector("input").checked, "Site search lost staged changes");
      assert(shared.values.get("site-policy:other.test").enabled, "A change was applied before saving");
      root.querySelector("form").requestSubmit();
      await until(() => !root.host.isConnected, "Site changes did not save");
      assert(!shared.values.get("site-policy:legacy.test").enabled && !shared.values.get("site-block:blocked.test") &&
        !shared.values.get("site-policy:other.test").enabled && shared.values.get("site-policy:other.test").deny[0] === "/private",
        "Saved revocations changed path rules or retained access");
    }],
    ["the first-run ChatGPT action uses the saved target and never starts API setup", async () => {
      const tab = await open({ shared: storage([]) });
      const root = openSettings(tab);
      const select = root.querySelector("#general select");
      select.value = "ko";
      const button = Array.from(root.querySelectorAll("#general button")).find(el => el.textContent.includes("ChatGPT"));
      let handoff;
      const prototype = tab.win.Element.prototype;
      const attach = prototype.attachShadow;
      prototype.attachShadow = function (options) {
        handoff = attach.call(this, options);
        return handoff;
      };
      press(button);
      await until(() => handoff?.querySelector("textarea")?.value.includes("한국어 (ko)"), "Setup did not open the saved language");
      assert(!tab.requests.length && !tab.shared.values.has("site-policy:example.test"), "Setup opted in or connected to the API");
      handoff.querySelector("dialog").close();
      await until(() => !handoff.host.isConnected, "Chat dialog did not close");
      assert(!tab.watches.size && !tab.requests.length, "Cancelled preview retained tracking");
    }],
    ["a stale site list cannot overwrite a newer path policy", async () => {
      const shared = storage([["site-policy:other.test", site(true)]]);
      const tab = await open({ shared });
      const root = openSettings(tab);
      root.querySelector('[data-tab="sites"]').click();
      root.querySelector("#sites .list input").click();
      shared.write("site-policy:other.test", site(true, [], ["/account"]));
      root.querySelector("form").requestSubmit();
      assert(root.querySelector("dialog").open && shared.values.get("site-policy:other.test").enabled &&
        root.querySelector("footer").textContent.includes("another tab"), "Stale list overwrote updated site permissions");
    }],
    ["API setup can be interrupted without freezing unrelated settings", async () => {
      const tab = await open();
      const root = openSettings(tab);
      root.querySelector('[data-tab="api"]').click();
      await waitRequest(tab);
      root.querySelector('[data-tab="privacy"]').click();
      assert(tab.requests[0].aborted && !root.querySelector("button[type=submit]").disabled, "Switching tabs left Save locked");
      root.querySelector("#sites textarea").value = "invalid";
      root.querySelector("form").requestSubmit();
      assert(!root.querySelector("#sites").hidden && root.querySelector("footer").textContent.includes("paths"),
        "Invalid path did not reveal its tab and error");
    }],
    ["ChatGPT round trip needs no key, rejects mismatched replies and preserves inline markup", async () => {
      const tab = await open({ shared: storage([]), html: "<p>First <em>link</em> here</p><p data-private>Do not send</p>" +
        "<p style='margin-top:1200px'>Outside view</p>" });
      const root = openSettings(tab, /^Translate with ChatGPT/);
      const preview = root.querySelector("textarea");
      const prompt = preview.value;
      const ticket = /"request":"([0-9a-f]+)"/.exec(prompt)[1];
      assert(!prompt.includes("Do not send") && !prompt.includes("Outside view") && !prompt.includes("example.test"),
        "ChatGPT prompt included excluded text");
      assert(root.querySelector("a").href === "https://chatgpt.com/" && root.querySelector("a").rel.includes("noreferrer"),
        "Text or a referrer could leak through the link");
      let copied;
      Object.defineProperty(tab.win.navigator, "clipboard", { value: { writeText(text) { copied = text; } } });
      const copy = root.querySelector(".handoff button");
      copy.click();
      assert(!copied, "An untrusted click copied the prompt");
      press(copy);
      assert(copied === prompt, "Copy did not match the preview");
      const apply = root.querySelector("button.primary");
      const translations = [{ id: 0, parts: ["One", "<b>text</b>", "end"] }];
      tab.win.prompt = () => JSON.stringify({ request: "wrong", translations });
      press(apply);
      assert(root.querySelector("dialog").open && root.textContent.includes("validate"), "Unrelated reply accepted");
      tab.win.prompt = () => JSON.stringify({ request: ticket, translations: [{ id: 0, parts: ["incomplete"] }] });
      press(apply);
      assert(root.querySelector("dialog").open, "Partial reply accepted");
      tab.win.prompt = () => JSON.stringify({ request: ticket, translations });
      press(apply);
      const em = tab.doc.querySelector("em");
      await until(() => em.textContent === "<b>text</b>", "ChatGPT answer not applied");
      assert(!em.querySelector("b") && !tab.shared.values.size && !tab.requests.length, "Imported HTML, persisted text or sent a request");
      tab.menu(/^Show Original Text/);
      assert(em.textContent === "link", "Original text not restored");
      tab.menu(/^Show Translated Text/);
      await until(() => em.textContent === "<b>text</b>", "Imported view not restored");
      tab.doc.querySelector("p").firstChild.data = "edited";
      await until(() => em.textContent === "link", "Changed context kept an imported word");
      assert(!tab.requests.length, "Import fell through to API translation");
    }],
    ["ChatGPT blocks private routes, stale snapshots and revoked consent", async () => {
      for (const path of ["/login", "/messages/123"]) {
        const tab = await open({ path, shared: storage([]) });
        const root = openSettings(tab, /^Translate with ChatGPT/);
        assert(!root.querySelector("textarea") && !tab.watches.size, "Protected chat export");
      }
      for (const change of ["edit", "block", "navigate"]) {
        const tab = await open();
        const root = openSettings(tab, /^Translate with ChatGPT/);
        if (change === "edit") tab.doc.querySelector("p").textContent = "Different";
        if (change === "block") tab.shared.write("site-block:example.test", true, { notifyTabs: false });
        if (change === "navigate") tab.navigate("/different");
        let asked = false;
        tab.win.prompt = () => { asked = true; };
        press(root.querySelector("button.primary"));
        assert(!asked && root.textContent.includes("changed") && !tab.requests.length, "Stale request allowed after " + change);
      }
    }],
    ["target language filtering keeps mixed inline context and does not consume the batch", async () => {
      const shared = storage([defaultKey, ["settings", { language: "ko" }]]);
      const tab = await open({ shared, html: "<style>p{font:8px/9px sans-serif;margin:0}</style>" +
        "<p>이미 <b>번역된</b> 문장입니다! 2026</p>".repeat(25) +
        "<p>새로운 <em>feature</em> 소개</p><p>버전 update 2</p><p>中文</p>" });
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      const groups = inputGroups(tab.requests[0]);
      assert(groups.length === 3 && groups[0].parts.join("|") === "새로운|feature|소개" &&
        groups[1].parts[0] === "버전 update 2" && groups[2].parts[0] === "中文", "Wrong language filtering");
      complete(tab.requests[0]);
      await until(() => tab.doc.querySelector("em").textContent === "Translated text", "Mixed text did not render");
      assert(tab.doc.querySelector("b").textContent === "번역된", "Skipped Korean was replaced");
    }],
    ["Japanese kana is distinctive, Han-only and mixed text remain eligible", async () => {
      const shared = storage([defaultKey, ["settings", { language: "ja" }], ["enabled-sites", ["example.test"]]]);
      const tab = await open({ shared, html: "<p>これは日本語です。</p><p>ニュース！</p>" });
      await noSend(tab, "Native Japanese triggered a translation");
      tab.doc.body.insertAdjacentHTML("beforeend", "<p>記事</p><p>説明 in English</p>");
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(g => g.parts).join("|") === "記事|説明 in English",
        "Ambiguous language was skipped");
    }],
    ["identical groups share one wire id while inline positions and different contexts survive", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }]]);
      const tab = await open({ shared, html: "<p>Admission is <em>free</em> today.</p>".repeat(3) +
        "<p>Please <em>free</em> the memory.</p>" });
      await waitRequest(tab);
      const groups = inputGroups(tab.requests[0]);
      assert(groups.length === 2 && groups[0].id === 0 && groups[1].id === 1, "Duplicate paragraph sent");
      tab.requests[0].details.onload({ status: 200, responseText: JSON.stringify({
        status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
          translations: [{ id: 0, parts: ["Admission", "무료", "today"] }, { id: 1, parts: ["Incomplete"] }],
        }) }] }],
      }) });
      await until(() => tab.requests.length === 2, "Missing retry for distinct invalid output");
      assert(inputGroups(tab.requests[1]).length === 1 && inputGroups(tab.requests[1])[0].parts[0] === "Please",
        "Already translated copies were retried");
      complete(tab.requests[1], text => text === "free" ? "해제" : text);
      const words = () => Array.from(tab.doc.querySelectorAll("em"), el => el.textContent).join("|");
      await until(() => words() === "무료|무료|무료|해제", "Shared output lost a copy or its context");
      assert(diskKeys(shared.values).length === 2, "Duplicate cache writes created extra entries");
      tab.menu(/^Show Original Text/);
      assert(words() === "free|free|free|free", "A copy failed to restore");
    }],
    ["edits to duplicate targets cancel obsolete translations", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]),
        html: "<p>Repeated sentence</p>".repeat(2) });
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).length === 1, "Repeated text was not merged");
      tab.doc.querySelector("p:last-child").textContent = "Changed sentence";
      await until(() => tab.requests.length === 2, "Edit to a copy did not trigger a new batch");
      assert(tab.requests[0].aborted && inputGroups(tab.requests[1]).length === 2, "Edited copy kept stale consent");
    }],
    ["long text prefers sentence boundaries and preserves every character", async () => {
      const english = "First ".repeat(60) + "sentence.";
      const cjk = "句".repeat(393) + "。";
      const text = [english + " Next sentence with a decimal 3.14 and " + "more ".repeat(30),
        cjk + "第二句".repeat(40), "X".repeat(459) + "🌎" + "Y".repeat(50),
        "X".repeat(457) + "👩‍💻" + "Y".repeat(50), "X".repeat(459) + "e\u0301" + "Y".repeat(50)];
      const tab = await open({ html: "<style>p{font:8px/9px monospace;margin:0;overflow-wrap:anywhere}</style>" +
        text.map(value => "<p>" + value + "</p>").join("") });
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      const groups = inputGroups(tab.requests[0]);
      assert(groups.length === 5 && groups[0].parts[0] === english && groups[1].parts[0] === cjk &&
        groups[2].parts[1].startsWith("🌎") && groups[3].parts[1].startsWith("👩‍💻") &&
        groups[4].parts[1].startsWith("e\u0301"), "An avoidable mid-sentence or grapheme split occurred");
      assert(groups.every(g => g.parts.every(part => part.length <= 460)), "Part grew beyond its budget");
      complete(tab.requests[0], part => part);
      await sleep(350);
      assert(Array.from(tab.doc.querySelectorAll("p")).every((el, i) => el.textContent === text[i]),
        "Splitting changed the page text");
    }],
    ["a new tab observes an existing provider deadline and resumes automatically", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test", "other.test"]]]);
      const first = await open({ shared });
      await waitRequest(first);
      rateLimit(first.requests[0], "600");
      await sleep(0);
      const second = await open({ shared, host: "other.test" });
      const clock = freezeTime(second.win);
      const untilTime = shared.values.get("rate-limit:openai")?.openai;
      await until(() => { clock.advance(200); return clock.scheduledAt(untilTime); }, "No shared retry scheduled");
      clock.advance(untilTime - clock.now - 1);
      assert(second.requests.length === 0, "Other tab ignored the 429");
      clock.advance(1);
      await waitRequest(second);
      assert(!JSON.stringify(shared.values.get("rate-limit:openai")).includes("fixture-api-key"), "Key in shared deadline");
    }],
    ["custom base URLs have separate cooldowns and network errors stay in their tab", async () => {
      const settings = { provider: "custom", model: "fixture", customBaseUrl: "https://first.test/v1" };
      const shared = storage([["settings", settings], ["enabled-sites", ["example.test"]]]);
      const first = await open({ shared });
      await waitRequest(first);
      rateLimit(first.requests[0], "600");
      await sleep(0);
      shared.write("settings", { ...settings, customBaseUrl: "https://second.test/v1" });
      await until(() => first.requests.length === 2, "Custom URL inherited a different URL's deadline");
      first.requests[1].details.onerror();
      await sleep(0);
      const second = await open({ shared });
      await waitRequest(second);
      assert(second.requests[0].details.url.startsWith("https://second.test/"), "Network failure blocked another tab");
      rateLimit(second.requests[0], "300");
      await sleep(0);
      shared.write("settings", settings);
      const third = await open({ shared });
      await noSend(third, "Throttling a second endpoint erased the first deadline");
    }],
    ["daily counters distinguish fresh copies, memory and disk hits across tabs and reset", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }],
        ["token-usage", { daily: { "2001-01-01": { requests: 1, input: 44, output: 66 } } }]]);
      const html = "<p>Repeated text</p>".repeat(2);
      const tab = await open({ shared, html });
      await waitRequest(tab);
      complete(tab.requests[0], () => "Result", { input_tokens: 120, output_tokens: 30 });
      const rendered = t => t.doc.body.textContent === "ResultResult";
      await until(() => rendered(tab), "Fresh output missing");
      tab.menu(/^Show Original Text/);
      tab.menu(/^Show Translated Text/);
      await until(() => rendered(tab), "Memory hits missing");
      const other = await open({ shared, html });
      await until(() => rendered(other), "Disk hits missing");
      assert(other.requests.length === 0, "Cache reuse sent another request");
      const panel = openUsagePanel(other);
      await until(() => panel.textContent.includes("Cache hits 66.7%"), "Incorrect cache rate for 4/6 displayed pieces");
      assert(!panel.textContent.includes("2001-01-01") &&
        panel.textContent.includes("1 request · 120 input · 30 output tokens · Cache hits"), "Daily totals are incorrect");
      panel.querySelector("button").click();
      assert(panel.textContent.includes("Cache hits 66.7%"), "Synthetic click reset counters");
      press(panel.querySelector("button"));
      assert(!panel.textContent.includes("Cache hits") && !panel.textContent.includes("120 input"), "Reset retained daily data");
      assert(!Array.from(shared.values.keys()).some(key => key.startsWith("token-usage:")), "Reset left writer records");
    }],
    ["error messages distinguish auth, rate limit, server and connection failures without response text", async () => {
      for (const [status, hint] of [[401, "API key"], [403, "permissions"], [429, "rate limit"],
        [503, "server"], ["timeout", "timed out"]]) {
        let shadow;
        const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]),
          setup(doc) {
            const prototype = doc.defaultView.Element.prototype;
            const attach = prototype.attachShadow;
            prototype.attachShadow = function (options) {
              shadow = attach.call(this, options);
              return shadow;
            };
          } });
        await waitRequest(tab);
        const { details } = tab.requests[0];
        if (status === "timeout") details.ontimeout();
        else details.onload({ status, responseText: "sensitive response" });
        await until(() => shadow?.querySelector(".error")?.textContent.includes(hint), "Wrong message for " + status);
        assert(!shadow.textContent.includes("sensitive response"), "API error exposed raw response");
      }
    }],
    ["a manual retry resets exhausted visible parts during auto translation", async () => {
      const tab = await open({ shared: storage([defaultKey, ["site-policy:example.test", site(true)]]) });
      for (let i = 0; i < 2; i++) {
        await until(() => tab.requests.length > i, "Missing automatic attempt");
        tab.requests[i].details.onload({ status: 200, responseText: '{"status":"completed","output":[]}' });
      }
      await sleep(350);
      assert(tab.requests.length === 2, "Unbounded automatic retries");
      tab.menu(/^Translate Current View Once/);
      await until(() => tab.requests.length === 3, "Explicit retry ignored the failed text");
      complete(tab.requests[2]);
      await until(() => tab.doc.querySelector("p").textContent === "Translated text", "Retry did not render");
      assert(tab.shared.values.get("site-policy:example.test").enabled, "Retry disabled auto translation");
    }],
    ["re-enabling auto translation clears a hard error but respects Retry-After", async () => {
      const tab = await open({ shared: storage([defaultKey, ["site-policy:example.test", site(true)]]) });
      await waitRequest(tab);
      tab.requests[0].details.onload({ status: 400, responseText: "{}" });
      await sleep(300);
      assert(tab.requests.length === 1, "A hard error retried without a user action");
      tab.menu(/^Disable on/);
      tab.menu(/^Enable on/);
      await until(() => tab.requests.length === 2, "Re-enabling did not clear the previous failure");
      rateLimit(tab.requests[1], "600");
      await sleep(0);
      tab.menu(/^Disable on/);
      tab.menu(/^Enable on/);
      tab.menu(/^Translate Current View Once/);
      await sleep(350);
      assert(tab.requests.length === 2, "Explicit retry bypassed the provider deadline");
    }],
    ["manual menu on touch devices preserves existing auto translation", async () => {
      const shared = storage([defaultKey, ["site-policy:example.test", site(true)]]);
      const tab = await open({ shared, touch: true });
      await waitRequest(tab);
      tab.menu(/^Translate Current View Once$/);
      await sleep(250);
      assert(tab.requests.length === 1, "Manual action duplicated an active automatic request");
      complete(tab.requests[0]);
      await until(() => tab.doc.querySelector("p").textContent === "Translated text", "Automatic result did not render");
      tab.doc.body.insertAdjacentHTML("beforeend", "<p>New automatic article</p>");
      await until(() => tab.requests.length === 2, "Manual action disabled automatic translation");
      assert(shared.values.get("site-policy:example.test").enabled, "Manual action changed saved auto consent");
    }],
    ["original view cancels manual work and changed text needs another action", async () => {
      const tab = await open();
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      tab.menu(/^Show Original Text/);
      assert(tab.requests[0].aborted, "Original view did not cancel manual work");
      complete(tab.requests[0]);
      tab.doc.querySelector("p").textContent = "Replacement article text";
      tab.menu(/^Show Translated Text/);
      await sleep(400);
      assert(tab.requests.length === 1, "Manual selection admitted replacement text");
      tab.menu(/^Translate Current View Once/);
      await until(() => tab.requests.length === 2, "Explicit action did not admit replacement text");
    }],
    ["manual translation leaves auto consent off and only sends the selected view", async () => {
      const tab = await open({ html: "<p id=first>Visible manual article</p><p id=second style='margin-top:900px'>Later article</p>" });
      await noSend(tab, "Manual mode sent text before an action");
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(group => group.parts).join("|") === "Visible manual article", "Manual selection included offscreen text");
      complete(tab.requests[0]);
      await until(() => tab.doc.querySelector("#first").textContent === "Translated text", "Manual result was not rendered");
      assert(!tab.shared.values.has("site-policy:example.test") && !tab.shared.values.has("enabled-sites"), "Manual translation persisted auto consent");
      tab.doc.querySelector("#first").insertAdjacentHTML("afterend", "<p>Newly inserted article</p>");
      await sleep(400);
      assert(tab.requests.length === 1, "DOM additions triggered automatic translation");
      tab.win.scrollTo(0, 900);
      await sleep(400);
      assert(tab.requests.length === 1, "Scrolling triggered automatic translation");
      tab.menu(/^Translate Current View Once/);
      await until(() => tab.requests.length === 2, "Second manual action did not translate the new view");
      assert(inputGroups(tab.requests[1]).flatMap(group => group.parts).includes("Later article"), "Second manual action missed new text");
    }],
    ["manual translation supports multiple batches and original view", async () => {
      const html = Array.from({ length: 30 }, (_, i) => `<p style="margin:0;font-size:8px;line-height:9px">Article number ${i}</p>`).join("");
      const tab = await open({ html });
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(group => group.parts).length === 24, "First manual batch has an unexpected size");
      complete(tab.requests[0], text => "Result " + text);
      await until(() => tab.requests.length === 2, "Manual translation stopped after one batch");
      complete(tab.requests[1], text => "Result " + text);
      await until(() => Array.from(tab.doc.querySelectorAll("p")).every(p => p.textContent.startsWith("Result ")), "Not all selected parts were rendered");
      tab.menu(/^Show Original Text/);
      assert(tab.doc.querySelector("p").textContent === "Article number 0", "Manual original view failed");
      tab.menu(/^Show Translated Text/);
      await until(() => tab.doc.querySelector("p").textContent === "Result Article number 0", "Manual translated view failed");
      assert(tab.requests.length === 2, "Original toggle did not reuse manual translations");
    }],
    ["manual snapshots skip offscreen ranges and idle without document-wide tracking", async () => {
      let measures = 0;
      const tab = await open({
        html: "<main><p>Visible article</p></main><aside></aside>" +
          "<div style='margin-top:900px'>" + "<p>Offscreen text</p>".repeat(2999) + "</div>",
        setup(doc) {
          const range = doc.defaultView.Range.prototype;
          const measure = range.getClientRects;
          range.getClientRects = function () { measures++; return measure.call(this); };
        },
      });
      tab.menu(/^Translate Current View Once/);
      assert(measures === 1, "Measured offscreen ranges in the initial snapshot: " + measures);
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(g => g.parts).join("|") === "Visible article",
        "The snapshot selected an offscreen block");
      complete(tab.requests[0]);
      const article = tab.doc.querySelector("main p");
      await until(() => article.textContent === "Translated text", "Manual translation did not render");
      await sleep(200);
      const before = measures;
      assert(!Array.from(tab.watches).some(w => w.watchesPage || w instanceof tab.win.IntersectionObserver),
        "Manual translation left page-wide observation running");
      tab.doc.querySelector("aside").innerHTML = "<p>Unrelated change</p>";
      tab.win.dispatchEvent(new tab.win.Event("scroll"));
      await sleep(300);
      assert(measures === before && tab.requests.length === 1, "Idle manual translation scanned on scroll");
      tab.doc.querySelector("main").contentEditable = "true";
      await until(() => article.textContent === "Visible article", "An idle translation was left in an editor");
      tab.menu(/^Enable on/);
      tab.doc.body.insertAdjacentHTML("afterbegin", "<p>Automatic article</p>");
      await until(() => tab.requests.length === 2, "Auto mode failed to restart full observation");
    }],
    ["deferred manual results render on return without translating a new viewport", async () => {
      const tab = await open({ html: "<p>Selected text</p><p style='margin-top:900px'>Unselected text</p>" });
      const [first, last] = tab.doc.querySelectorAll("p");
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      last.scrollIntoView();
      complete(tab.requests[0]);
      await sleep(450);
      assert(first.textContent === "Selected text" && tab.requests.length === 1, "An offscreen result was applied");
      tab.win.scrollTo(0, 0);
      await until(() => first.textContent === "Translated text", "A deferred manual result was lost");
      assert(tab.requests.length === 1 && last.textContent === "Unselected text", "Consent expanded on scroll");
    }],
    ["manual translation respects privacy blocks and missing configuration", async () => {
      for (const options of [
        { shared: storage([defaultKey, ["site-block:example.test", true]]) },
        { shared: storage([defaultKey, ["site-policy:example.test", site(false, [], ["/docs"])]]), path: "/docs" },
        { shared: storage([defaultKey, ["site-policy:example.test", site(false, ["/docs"])]]), path: "/other" },
        { path: "/account" },
        { html: "<form><p>Private form text</p></form>" },
        { shared: storage([]) },
        { managerVersion: "4.9" },
      ]) {
        const tab = await open(options);
        tab.menu(/^Translate Current View Once/);
        await noSend(tab, "Manual action bypassed privacy or configuration checks");
        assert(!tab.shared.values.get("site-policy:example.test")?.enabled, "Manual action enabled auto translation");
      }
    }],
    ["manual consent is revoked on navigation and remote blocking", async () => {
      for (const remoteBlock of [false, true]) {
        const tab = await open();
        tab.menu(/^Translate Current View Once/);
        await waitRequest(tab);
        if (remoteBlock) tab.shared.write("site-block:example.test", true);
        else tab.navigate("/another-article");
        assert(tab.requests[0].aborted, "Manual request survived consent revocation");
        complete(tab.requests[0]);
        tab.doc.body.innerHTML = "<p>Different article after navigation</p>";
        await sleep(400);
        assert(tab.requests.length === 1, "Manual consent carried over after revocation");
        assert(tab.watches.size === 0, "Manual observers survived consent revocation");
        assert(tab.doc.querySelector("p").textContent === "Different article after navigation", "Stale manual result rendered");
      }
    }],
    ["manual shortcut handles modifiers and ignores editable or fabricated events", async () => {
      let keydown;
      const tab = await open({ setup(doc) {
        const win = doc.defaultView;
        const add = win.addEventListener.bind(win);
        win.addEventListener = (type, handler, ...args) => {
          if (type === "keydown") keydown = handler;
          return add(type, handler, ...args);
        };
      } });
      tab.win.dispatchEvent(new tab.win.KeyboardEvent("keydown", { code: "KeyY", altKey: true }));
      const event = { isTrusted: true, code: "KeyY", altKey: true, composedPath: () => [tab.doc.body], preventDefault() {} };
      for (const ignored of ["repeat", "isComposing", "ctrlKey", "metaKey", "shiftKey"]) keydown({ ...event, [ignored]: true });
      keydown({ ...event, composedPath: () => [tab.doc.createElement("textarea")] });
      await noSend(tab, "Ignored manual shortcut triggered translation");
      let prevented = false;
      keydown({ ...event, preventDefault() { prevented = true; } });
      await waitRequest(tab);
      assert(prevented, "Manual shortcut did not prevent its default action");
    }],
    ["fresh install and fabricated page events", async () => {
      const tab = await open({ shared: storage([]), host: "boards.4chan.org", path: "/g/" });
      tab.win.dispatchEvent(new tab.win.KeyboardEvent("keydown", { code: "KeyT", altKey: true, shiftKey: true }));
      tab.doc.dispatchEvent(new tab.win.Event("PostsInserted", { bubbles: true }));
      tab.win.dispatchEvent(new tab.win.Event("urlchange"));
      await noSend(tab, "Fresh install sent a request");
      assert(tab.watches.size === 0, "Fresh install attached a DOM observer");
      assert(tab.shared.values.size === 0, "Fabricated events wrote to storage");
    }],
    ["site adapters preserve opt-in boundaries for aliases, mobile hosts and generic pages", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["reddit.com", "4chan.org", "bilibili.com"]]]);
      const story = "<shreddit-post><p slot=title>Article title</p></shreddit-post>";
      const board = "<div class=post><blockquote class=postMessage>Public board text</blockquote></div>";
      const video = "<h1 class=video-title>Video title</h1>";
      const enabled = await Promise.all([
        open({ shared, host: "old.reddit.com", html: story }),
        open({ shared, host: "boards.4channel.org", path: "/g/", html: board }),
        open({ shared, host: "search.bilibili.com", path: "/video", html: video }),
      ]);
      await Promise.all(enabled.map(waitRequest));
      for (const [host, html] of [["m.reddit.com", story], ["m.bilibili.com", video], ["4chan.org", board]]) {
        const tab = await open({ shared, host, html });
        await noSend(tab, "Another host's consent was reused on " + host);
        assert(!tab.watches.size, "Unapproved host started observation on " + host);
      }
    }],
    ["provider ready, different site enabled", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["other.test"]]]) });
      tab.win.dispatchEvent(new tab.win.KeyboardEvent("keydown", { code: "KeyT", altKey: true, shiftKey: true }));
      await noSend(tab, "No matching opt-in but a request was sent");
      assert(tab.watches.size === 0, "Unapproved site attached a DOM observer");
    }],
    ["allow list, deny precedence, and alternate origins", async () => {
      const shared = storage([defaultKey, ["site-policy:example.test", site(true, ["/docs"], ["/docs/members"])]]);
      for (const options of [
        { path: "/docsets" }, { path: "/docs/MeMbErS" }, { path: "/docs/%6dembers/team" },
        { path: "/docs%2Fmembers" }, { path: "/docs?view=messages" }, { path: "/docs#/messages/abc" },
        { path: "/docs", scheme: "http:" }, { path: "/docs", host: "example.test:8443" },
      ]) {
        const tab = await open({ shared, ...options });
        await noSend(tab, "An unapproved path or origin sent text");
        assert(tab.watches.size === 0, "A blocked route attached a DOM observer");
      }
      const tab = await open({ shared, path: "/docs/guide", touch: true });
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(group => group.parts).includes("Public article text"), "Allowed path did not send article");
    }],
    ["permanent site block beats legacy consent and enable menu", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]], ["site-block:example.test", true]]);
      const tab = await open({ shared, host: "www.example.test" });
      tab.menu(/^Enable on/);
      await noSend(tab, "Permanent block allowed a request");
      assert(!shared.values.has("site-policy:example.test"), "Menu re-enabled a blocked site");
    }],
    ["privacy signals on an otherwise enabled route", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]]]);
      for (const options of [
        { path: "/a/%256Cogin" }, { path: "/account/billing" }, { path: "/?state=xyz&code=fixture" },
        { path: "/#access_token=fixture" }, { html: "<p>Private content</p><input type=password>" },
        { html: "<meta name=rating content=adult><p>Private content</p>" },
      ]) {
        const tab = await open({ shared, ...options });
        await noSend(tab, "Sensitive page sent text");
        assert(tab.watches.size === 0, "Sensitive page started observation");
      }
    }],
    ["Reddit mixed feed and marked thread/comments", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["reddit.com", "m.reddit.com"]]]);
      const story = "<span slot=title>Private post title</span><shreddit-nsfw-badge></shreddit-nsfw-badge>";
      const feed = await open({
        shared, host: "www.reddit.com", path: "/r/fixture",
        html: `<shreddit-post>${story}</shreddit-post><shreddit-post over18=false><span slot=title>Public Reddit title</span></shreddit-post>`,
      });
      await waitRequest(feed);
      assert(JSON.stringify(inputGroups(feed.requests[0])).includes("Public Reddit title"), "Safe item was skipped");
      assert(!feed.requests[0].details.data.includes("Private post title"), "NSFW item leaked from mixed list");
      const mobileFeed = await open({
        shared, host: "m.reddit.com", path: "/r/fixture",
        html: "<shreddit-post nsfw><p>Private mobile post</p></shreddit-post><shreddit-post><p>Public mobile post</p></shreddit-post>",
      });
      await waitRequest(mobileFeed);
      assert(mobileFeed.requests[0].details.data.includes("Public mobile post") &&
        !mobileFeed.requests[0].details.data.includes("Private mobile post"), "Mobile fallback missed post privacy metadata");
      for (const options of [
        { host: "www.reddit.com", html: `<shreddit-post id=t3_abc>${story}</shreddit-post>` },
        { host: "old.reddit.com", html: "<div class='thing link over18' data-fullname='t3_abc'><div class=entry><a class=title>Private title</a></div></div>" },
        { host: "m.reddit.com", html: "<shreddit-post id=t3_other><span slot=title>Unrelated title</span></shreddit-post>" },
      ]) {
        const tab = await open({
          ...options, shared, path: "/r/fixture/comments/abc/title",
          html: options.html + "<shreddit-comment><p slot=comment>Private comment text</p></shreddit-comment>",
        });
        await noSend(tab, "A marked or unclassified Reddit thread sent text");
      }
      const safe = await open({
        shared, host: "www.reddit.com", path: "/r/fixture/comments/abc/title",
        html: "<shreddit-post post-id=t3_abc><p slot=title>Public thread title</p></shreddit-post><shreddit-comment><p slot=comment>Public comment</p></shreddit-comment>",
      });
      await waitRequest(safe);
      assert(safe.requests[0].details.data.includes("Public comment"), "Safe thread comments did not translate");
    }],
    ["4chan board classification and synthetic native-style DOM event", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["4chan.org"]]]);
      const html = "<form id=delform name=delform><div class=post><blockquote class=postMessage>Board text sample</blockquote></div></form>";
      for (const path of ["/b/", "/pol/thread/123", "/unknown/"]) {
        const tab = await open({ shared, host: "boards.4chan.org", path, html });
        tab.doc.querySelector(".post").dispatchEvent(new tab.win.Event("PostsInserted", { bubbles: true }));
        await noSend(tab, "An NSFW or unclassified board sent text");
      }
      const safe = await open({ shared, host: "boards.4chan.org", path: "/g/", html });
      await waitRequest(safe);
      assert(safe.requests[0].details.data.includes("Board text sample"), "A worksafe board did not translate");
    }],
    ["Bilibili isolates comments retained across a protected route before opt-in", async () => {
      const tab = await open({
        host: "www.bilibili.com", path: "/messages",
        html: "<h1 class=video-title>Public video title</h1><bili-comments></bili-comments>",
        setup: doc => addShadowComment(doc, "Previous shadow comment"),
      });
      tab.navigate("/video/BVfixture");
      tab.doc.querySelector("h1").textContent = "New video title";
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(g => g.parts).join("|") === "New video title",
        "An existing shadow comment was sent after navigation");
    }],
    ["Bilibili public views and Linux.do topic classification", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["bilibili.com", "m.bilibili.com", "linux.do"]]]);
      const desktop = await open({
        shared, host: "www.bilibili.com", path: "/video/BVfixture",
        html: "<h1 class=video-title>Public video title</h1><bili-comments></bili-comments>",
        setup: doc => addShadowComment(doc, "Public shadow comment"),
      });
      await waitRequest(desktop);
      assert(desktop.requests[0].details.data.includes("Public shadow comment"), "Bilibili shadow comments did not translate");
      const mobile = await open({ shared, host: "m.bilibili.com", path: "/video/BVfixture", touch: true });
      await waitRequest(mobile);
      const topic = { shared, host: "linux.do", path: "/t/fixture/123", html: "<div class=topic-post><p class=cooked>Topic text</p></div>" };
      const privateTopic = await open({ ...topic, setup: doc => { doc.body.className = "archetype-private_message"; } });
      await noSend(privateTopic, "Linux.do private message sent text");
      const publicTopic = await open({ ...topic, setup: doc => { doc.body.className = "archetype-regular"; } });
      await waitRequest(publicTopic);
    }],
    ["Phoronix home cards translate after opt-in and on scroll, then restore", async () => {
      const tab = await open({
        host: "www.phoronix.com",
        html: "<div id=main><article><header><a href='/news/one'>First headline</a></header>" +
          "<div class=details>Story metadata</div><p>First summary</p></article>" +
          "<article style='margin-top:800px'><header><a href='/news/two'>Second headline</a></header></article></div>",
      });
      const main = tab.doc.querySelector("#main");
      const original = main.innerHTML;
      const [first, second] = main.querySelectorAll("header a");
      await noSend(tab, "Phoronix translated before site opt-in");
      tab.menu(/^Enable on/);
      await waitRequest(tab);
      const parts = inputGroups(tab.requests[0]).flatMap(group => group.parts);
      assert(parts.length === 2 && parts.includes("First headline") && parts.includes("First summary"),
        "The visible card title and summary should be the only parts in the first batch");
      complete(tab.requests[0]);
      await until(() => first.textContent === "Translated text", "Card headline did not render");
      second.scrollIntoView();
      await until(() => tab.requests.length === 2, "Scrolling to the next card did not translate it");
      assert(inputGroups(tab.requests[1])[0].parts[0] === "Second headline", "Wrong card after scrolling");
      complete(tab.requests[1]);
      await until(() => second.textContent === "Translated text", "Second headline did not render");
      tab.menu(/^Show Original Text/);
      assert(main.innerHTML === original && main.querySelector("a") === first, "Original cards or links were lost");
    }],
    ["Phoronix articles preserve bare text, inline links and review paragraphs", async () => {
      const shared = storage([defaultKey, ["site-policy:phoronix.com", site(true)]]);
      const tab = await open({
        shared, host: "phoronix.com", path: "/news/example",
        html: "<div id=main><article class=full><h1>Story headline</h1><div class=author>Byline</div>" +
          "<div class=content>Opening <a href='/news/source'>source link</a> continues.<br><br>Next paragraph." +
          "<p>Review paragraph.</p><code>Code sample</code><form>Form text</form><aside>Sidebar text</aside>" +
          "<span data-private>Private text</span></div></article></div>",
      });
      const article = tab.doc.querySelector("article");
      const original = article.innerHTML;
      const link = article.querySelector("a");
      await waitRequest(tab);
      const groups = inputGroups(tab.requests[0]);
      const parts = groups.flatMap(group => group.parts);
      const expected = ["Story headline", "Opening", "source link", "continues.", "Next paragraph.", "Review paragraph."];
      assert(parts.length === expected.length && expected.every(part => parts.includes(part)), "Incorrect article text selected");
      assert(groups.some(({ parts }) => parts.slice(0, 3).join("|") === "Opening|source link|continues."),
        "Inline link lost its surrounding sentence");
      complete(tab.requests[0]);
      await until(() => link.textContent === "Translated text", "Inline article text did not render");
      assert(article.querySelector("a") === link && link.getAttribute("href") === "/news/source" &&
        article.querySelectorAll("br").length === 2, "Rendering damaged the inline markup");
      tab.menu(/^Show Original Text/);
      assert(article.innerHTML === original, "Original article text was not restored");
    }],
    ["Phoronix review index links are scoped to the publication", async () => {
      const other = "phoronix.com.example.test";
      const shared = storage([defaultKey, ["enabled-sites", ["phoronix.com", other]]]);
      const html = "<div id=main><a href='/review/one'>Review title</a><br>" +
        "<strong><a href='/review/two'>Featured review</a></strong></div>";
      const index = await open({ shared, host: "www.phoronix.com", path: "/reviews", html });
      await waitRequest(index);
      const parts = inputGroups(index.requests[0]).flatMap(group => group.parts);
      assert(parts.includes("Review title") && parts.includes("Featured review"), "Review index titles were skipped");
      const unrelated = await open({ shared, host: other, path: "/reviews", html });
      await noSend(unrelated, "Publication-specific selectors ran on another host");
      const account = await open({ shared, host: "www.phoronix.com", path: "/account", html });
      await noSend(account, "Publication-specific selectors bypassed route exclusions");
    }],
    ["Phoronix paginated reviews and news archives keep ordinary text blocks", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["phoronix.com"]]]);
      const review = await open({
        shared, host: "www.phoronix.com", path: "/review/example/2",
        html: "<div id=main><article class=full><h1>Benchmark results</h1><div class=content>" +
          "<p>The <em>second run</em> finished sooner.</p></div>" +
          "<select><option>Next page option</option></select></article></div>",
      });
      await waitRequest(review);
      const parts = inputGroups(review.requests[0]).flatMap(group => group.parts);
      assert(parts.join("|") === "Benchmark results|The|second run|finished sooner.",
        "Nested review paragraphs were duplicated, skipped or mixed with the page selector");
      const archive = await open({
        shared, host: "www.phoronix.com", path: "/news",
        html: "<div id=main><table><tr><td><a href='/news/example'>Archive headline</a></td></tr></table></div>",
      });
      await waitRequest(archive);
      assert(inputGroups(archive.requests[0])[0].parts[0] === "Archive headline", "Archive table link was skipped");
    }],
    ["Arch homepage translates the public menu and news and restores the original links", async () => {
      const tab = await open({
        host: "archlinux.org",
        html: "<div id=page><header><div id=archnavbar><ul id=archnavbarlist>" +
          "<li><a href='/packages/'>Packages</a></li></ul></div><nav><p>Account tools</p></nav></header>" +
          "<div id=news><h3>Latest news</h3><div class=article-content>Read the " +
          "<a href='/news/example/'>release notes</a> today.<p>More details follow.</p></div></div>" +
          "<div id=pkg-updates><h3>Recent updates</h3><table><tr><td class=pkg-name>example-tool 2.1</td>" +
          "<td class=pkg-arch>x86_64</td></tr></table></div></div>",
      });
      const page = tab.doc.querySelector("#page");
      const original = page.innerHTML;
      const link = page.querySelector("#archnavbar a");
      await noSend(tab, "Arch homepage sent text before opt-in");
      tab.menu(/^Enable on/);
      await waitRequest(tab);
      const groups = inputGroups(tab.requests[0]);
      const parts = groups.flatMap(group => group.parts);
      const expected = ["Packages", "Latest news", "Read the", "release notes", "today.", "More details follow.", "Recent updates"];
      assert(parts.length === expected.length && expected.every(part => parts.includes(part)), "Wrong homepage text selected");
      assert(groups.some(group => group.parts.join("|") === "Read the|release notes|today."), "Inline news link lost its context");
      complete(tab.requests[0]);
      await until(() => link.textContent === "Translated text", "Public Arch menu did not translate");
      tab.menu(/^Show Original Text/);
      assert(page.innerHTML === original && page.querySelector("#archnavbar a") === link, "Original homepage links were lost");
    }],
    ["Arch package details translate descriptions and keep package identifiers", async () => {
      const tab = await open({
        shared: storage([defaultKey, ["site-policy:archlinux.org", site(true)]]),
        host: "archlinux.org", path: "/packages/extra/any/example-tool/",
        html: "<div id=pkgdetails><h2>example-tool 2.1</h2><table id=pkginfo>" +
          "<tr><th>Description</th><td itemprop=description>A tool for reading manuals</td></tr>" +
          "<tr><th>Architecture</th><td>x86_64</td></tr></table><div id=pkgdeps><h3>Dependencies</h3>" +
          "<ul id=pkgdepslist><li><a href='/packages/core/any/example-lib/'>example-lib</a>" +
          "<span> (optional)</span></li></ul></div></div>",
      });
      await waitRequest(tab);
      const parts = inputGroups(tab.requests[0]).flatMap(group => group.parts);
      const expected = ["Description", "A tool for reading manuals", "Architecture", "Dependencies", "(optional)"];
      assert(parts.length === expected.length && expected.every(part => parts.includes(part)), "Wrong package fields selected");
    }],
    ["ArchWiki translates the table of contents and scrolled notices while preserving technical markup", async () => {
      const tab = await open({
        shared: storage([defaultKey, ["site-policy:wiki.archlinux.org", site(true)]]),
        host: "wiki.archlinux.org", path: "/title/Installation_guide",
        setup: doc => { doc.body.className = "mediawiki ns-0 action-view"; },
        html: "<div id=page><nav id=vector-toc><ul><li><a class=vector-toc-link href='#network'>" +
          "<div class=vector-toc-text><span class=vector-toc-numb>1</span>Network setup</div></a></li></ul></nav>" +
          "<main><header><h1 id=firstHeading>Installation guide</h1></header><div id=mw-content-text>" +
          "<div class=mw-parser-output><div class=mw-heading><h2 id=network>Connect the network" +
          "<span class=mw-editsection><a href='?action=edit'>Edit section</a></span></h2></div>" +
          "<p>Install the <span class=archwiki-template-pkg><a href='/pkg'>example-pkg</a></span> package.</p>" +
          "<div class='archwiki-template-box archwiki-template-box-tip' style='margin-top:750px'>" +
          "<strong>Tip</strong> Review the <a href='/title/Networking'>network settings</a> before continuing." +
          "<code>tool --verify</code><span class=archwiki-template-man><a href='/man'>tool(1)</a></span>" +
          "<span class=archwiki-template-aur><a href='/pkg'>example-git</a></span><pre>shell command</pre>" +
          "</div></div></div></main><p>Personal toolbar</p></div>",
      });
      const page = tab.doc.querySelector("#page");
      const original = page.innerHTML;
      const notice = page.querySelector(".archwiki-template-box");
      const link = notice.querySelector("a");
      await waitRequest(tab);
      const parts = inputGroups(tab.requests[0]).flatMap(group => group.parts);
      const expected = ["Network setup", "Installation guide", "Connect the network", "Install the", "package."];
      assert(parts.length === expected.length && expected.every(part => parts.includes(part)), "Wrong initial wiki text selected");
      complete(tab.requests[0]);
      await until(() => page.querySelector("#firstHeading").textContent === "Translated text", "Wiki title did not render");
      notice.scrollIntoView();
      await until(() => tab.requests.length === 2, "Scrolled wiki notice did not translate");
      const note = inputGroups(tab.requests[1]);
      assert(note.length === 1 && note[0].parts.join("|") === "Tip|Review the|network settings|before continuing.",
        "Notice lost inline context or included a command or manual reference");
      complete(tab.requests[1]);
      await until(() => link.textContent === "Translated text", "Wiki link did not render");
      tab.menu(/^Show Original Text/);
      assert(page.innerHTML === original && notice.querySelector("a") === link, "Original wiki markup was lost");
    }],
    ["Arch host matching uses a domain boundary and keeps subdomain consent separate", async () => {
      const lookalikes = ["notarchlinux.org", "archlinux.org.example.test"];
      const shared = storage([defaultKey, ["site-policy:archlinux.org", site(true)],
        ...lookalikes.map(host => ["site-policy:" + host, site(true)])]);
      const html = "<header><div id=archnavbar><ul id=archnavbarlist>" +
        "<li><a href='/packages/'>Packages</a></li></ul></div></header>";
      for (const host of ["wiki.archlinux.org", "bbs.archlinux.org"]) {
        const tab = await open({ shared, host, html, setup: doc => { doc.body.className = "mediawiki ns-0 action-view"; } });
        await noSend(tab, "Arch homepage opt-in enabled " + host);
        tab.menu(/^Enable on/);
        await waitRequest(tab);
        assert(inputGroups(tab.requests[0])[0].parts[0] === "Packages", "Shared Arch menu missing on " + host);
      }
      for (const host of lookalikes) {
        const tab = await open({ shared, host, html: html + "<p>Ordinary prose</p>" });
        await waitRequest(tab);
        assert(inputGroups(tab.requests[0]).flatMap(group => group.parts).join("|") === "Ordinary prose",
          "Arch-specific rules applied to " + host);
      }
    }],
    ["ArchWiki edit, preview, special and challenge pages do not send text", async () => {
      const shared = storage([defaultKey, ["site-policy:wiki.archlinux.org", site(true)]]);
      for (const [path, classes] of [
        ["/title/Example?veaction=edit", "mediawiki ns-0 action-view"],
        ["/index.php?title=Example&action=submit", "mediawiki ns-0 action-view"],
        ["/title/Special:Watchlist", "mediawiki ns-0 action-view"],
        ["/index.php?title=Special%3AWatchlist", "mediawiki ns-0 action-view"],
        ["/", "mediawiki ns-special action-view"],
        ["/", ""],
      ]) {
        const tab = await open({ shared, host: "wiki.archlinux.org", path, html: "<h1 id=firstHeading>Private fixture</h1>",
          setup: doc => { doc.body.className = classes; } });
        await noSend(tab, "A protected wiki view sent text on " + path);
        assert(tab.watches.size === 0, "A protected wiki view started observation on " + path);
      }
    }],
    ["Amazon Japan homepage translates visible shopping cards after opt-in and restores links", async () => {
      const tab = await open({ host: "www.amazon.co.jp", path: "/ref=nav_logo",
        html: "<div id=store><header><p>個人のお届け先</p></header><div id=gwm-Deck>" +
          "<div data-card-metrics-id='single-creative-card_gateway_0'><div class=a-cardui-header>" +
          "<h3><span class=wdTitle>季節の特集</span></h3><span class=wdSubTitle>注目のアイテム</span></div></div>" +
          "<div data-card-metrics-id='multi-category-card_gateway_1'><a href='/b?node=123'>" +
          "<span class=a-truncate><span class=a-truncate-full>文房具</span>" +
          "<span class=aok-offscreen>読み上げ用の複製</span></span></a></div>" +
          "<div data-card-metrics-id='your-orders_gateway_2'><div class=a-cardui-header><h2>個人の注文履歴</h2></div></div>" +
          "<span class=a-price>価格は三千円</span></div></div>" });
      const store = tab.doc.querySelector("#store");
      const original = store.innerHTML;
      const link = store.querySelector("a");
      await noSend(tab, "Amazon sent text before site opt-in");
      tab.menu(/^Enable on/);
      await waitRequest(tab);
      const parts = inputGroups(tab.requests[0]).flatMap(group => group.parts);
      assert(parts.join("|") === "季節の特集|注目のアイテム|文房具", "Wrong Amazon homepage text selected");
      complete(tab.requests[0]);
      await until(() => link.querySelector(".a-truncate-full").textContent === "Translated text", "Category label did not render");
      tab.menu(/^Show Original Text/);
      assert(store.innerHTML === original && store.querySelector("a") === link, "Original Amazon homepage markup was lost");
    }],
    ["Amazon Japan sale cards stop translating if the page replaces a promotion with a personal card", async () => {
      const tab = await open({ shared: storage([defaultKey, ["site-policy:amazon.co.jp", site(true)]]),
        host: "www.amazon.co.jp", path: "/blackfriday/7/",
        html: "<div id=sale data-card-metrics-id='pcpo-offer_deals-events-atf-desktop_16'>" +
          "<a href='/b' class=a-link-normal><div aria-label='生活家電'><div aria-hidden=true>" +
          "<span class=a-truncate><span class=a-truncate-full>生活家電</span><span aria-hidden=true>複製</span></span>" +
          "</div></div></a><span class=a-price>参考価格二千円</span></div><div id=inactive aria-hidden=true></div>",
        setup: doc => {
          const copy = doc.querySelector("#sale").cloneNode(true);
          copy.removeAttribute("id");
          doc.querySelector("#inactive").append(copy);
        },
      });
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(group => group.parts).join("|") === "生活家電", "Wrong sale text selected");
      tab.doc.querySelector("#sale").setAttribute("data-card-metrics-id", "your-orders_gateway_0");
      await until(() => tab.requests[0].aborted, "Changing the card to a personal widget left its request active");
      tab.doc.querySelector(".a-truncate-full").textContent = "購入履歴";
      await sleep(300);
      assert(tab.requests.length === 1, "A personal card was queued after replacing a sale promotion");
    }],
    ["Amazon Japan search translates result titles as cards enter the viewport or acquire their marker", async () => {
      const tab = await open({ shared: storage([defaultKey, ["site-policy:amazon.co.jp", site(true)]]),
        host: "amazon.co.jp", path: "/-/en/s?k=private-query",
        html: "<h2>Search results for private-query</h2><div data-component-type='s-search-result' data-asin='B000000001'>" +
          "<a href='/dp/B000000001'><h2><span>最初のノート</span></h2></a><span class=a-price>千円</span></div>" +
          "<div id=next style='margin-top:800px'><h2><a href='/dp/B000000002'>次のノート</a></h2></div>" });
      await waitRequest(tab);
      assert(inputGroups(tab.requests[0]).flatMap(group => group.parts).join("|") === "最初のノート",
        "A search term, ASIN, price or offscreen result was sent");
      complete(tab.requests[0]);
      const next = tab.doc.querySelector("#next");
      next.scrollIntoView();
      await sleep(300);
      assert(tab.requests.length === 1, "Unmarked search result was sent");
      next.setAttribute("data-component-type", "s-search-result");
      await until(() => tab.requests.length === 2, "A search result added during scrolling was missed");
      assert(inputGroups(tab.requests[1]).flatMap(group => group.parts).join("|") === "次のノート", "Wrong second search result");
    }],
    ["Amazon Japan product descriptions, features and public reviews keep inline markup and omit purchase details", async () => {
      const shared = storage([defaultKey, ["site-policy:amazon.co.jp", site(true)]]);
      const tab = await open({ shared, host: "www.amazon.co.jp", path: "/鉛筆/dp/B000000001/ref=sr_1_1",
        html: "<main><h1><span id=productTitle>木の鉛筆</span></h1><div id=feature-bullets><ul><li>書きやすい</li></ul></div>" +
          "<div id=productDescription>毎日 <a href='/b'>学校で</a> 使えます。" +
          "<span class=a-price>五百円</span><span itemprop=price>千円</span></div>" +
          "<div id=productFactsDesktopExpander><h3 class=product-facts-title>商品の特徴</h3><ul><li>軽くて丈夫</li></ul></div>" +
          "<div id=aplus><p>メーカーの説明</p></div><div id=buybox><p>配送先と購入者</p></div>" +
          "<table id=productDetails_detailBullets_sections1><tr><th>ASIN</th><td>B000000001</td></tr></table></main>" });
      const main = tab.doc.querySelector("main");
      const original = main.innerHTML;
      const link = main.querySelector("a");
      await waitRequest(tab);
      const groups = inputGroups(tab.requests[0]);
      const parts = groups.flatMap(group => group.parts);
      const expected = ["木の鉛筆", "書きやすい", "毎日", "学校で", "使えます。", "商品の特徴", "軽くて丈夫", "メーカーの説明"];
      assert(parts.length === expected.length && expected.every(part => parts.includes(part)), "Wrong product fields selected");
      assert(groups.some(group => group.parts.join("|") === "毎日|学校で|使えます。"), "Inline product link lost its context");
      complete(tab.requests[0]);
      await until(() => link.textContent === "Translated text", "Inline product description did not render");
      tab.menu(/^Show Original Text/);
      assert(main.innerHTML === original && main.querySelector("a") === link, "Original product markup was lost");
      const reviews = await open({ shared, host: "www.amazon.co.jp", path: "/product-reviews/B000000001",
        html: "<div data-hook=review><span class=a-profile-name>レビュアーの名前</span>" +
          "<a data-hook=review-title><i><span class=a-icon-alt>星四つ</span></i><span>使いやすい</span></a>" +
          "<div data-hook=review-body>毎日使っています。</div></div><form><p>未公開のレビュー</p></form>" });
      await waitRequest(reviews);
      assert(inputGroups(reviews.requests[0]).flatMap(group => group.parts).join("|") === "使いやすい|毎日使っています。",
        "Wrong review text selected");
    }],
    ["Amazon Japan private routes stop translation, and other hosts keep their own rules", async () => {
      const other = "amazon.co.jp.example.test";
      const shared = storage([defaultKey, ["site-policy:amazon.co.jp", site(true)], ["site-policy:" + other, site(true)]]);
      const html = "<span id=productTitle>商品タイトル</span><p>Ordinary prose</p>";
      const options = { shared, host: "www.amazon.co.jp", html };
      const tab = await open({ ...options, path: "/gp/aw/d/B000000001" });
      await waitRequest(tab);
      tab.navigate("/gp/your-account/order-history");
      await until(() => tab.requests[0].aborted && tab.watches.size === 0, "Opening orders left the product request active");
      for (const path of ["/gp/css/homepage.html", "/gp/cart/view.html", "/gp/buy/spc/handlers/display.html",
        "/a/addresses", "/hz/wishlist/ls/fixture", "/ap/signin", "/review/create-review"]) {
        const privatePage = await open({ ...options, path });
        await noSend(privatePage, "Amazon sent text from " + path);
        assert(privatePage.watches.size === 0, "Amazon observed " + path);
      }
      const unrelated = await open({ shared, host: other, path: "/dp/B000000001", html });
      await waitRequest(unrelated);
      assert(inputGroups(unrelated.requests[0]).flatMap(group => group.parts).join("|") === "Ordinary prose",
        "Amazon-specific selectors reached an unrelated host");
    }],
    ["existing elements can become translation targets after insertion", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test", "phoronix.com"]]]);
      const generic = await open({ shared, html: "<div>Late heading</div>" });
      await noSend(generic, "A plain div was collected before becoming a heading");
      generic.doc.querySelector("div").setAttribute("role", "heading");
      await waitRequest(generic);
      const news = await open({
        shared, host: "www.phoronix.com", path: "/news/example",
        html: "<div id=main><article><div class=content>Late article body</div></article></div>",
      });
      await noSend(news, "An unclassified article container was collected");
      news.doc.querySelector("article").className = "full";
      await waitRequest(news);
    }],
    ["changing an eligible region to an editor cancels its translation", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]) });
      await waitRequest(tab);
      const paragraph = tab.doc.querySelector("p");
      paragraph.contentEditable = "true";
      await until(() => tab.requests[0].aborted, "A request stayed active after editing began");
      paragraph.textContent = "Draft text";
      await sleep(300);
      assert(tab.requests.length === 1 && paragraph.textContent === "Draft text", "The editor was translated");
      paragraph.textContent = "Published text";
      paragraph.contentEditable = "false";
      await until(() => tab.requests.length === 2, "Translation did not resume after editing");
      assert(inputGroups(tab.requests[1])[0].parts[0] === "Published text", "A draft was queued for later");
    }],
    ["a translated subtree entering an editor restores originals and preserves user edits", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]),
        html: "<section><p>Original article</p><p>Other article</p></section>" });
      await waitRequest(tab);
      complete(tab.requests[0]);
      const [first, second] = tab.doc.querySelectorAll("p");
      await until(() => [first, second].every(p => p.textContent === "Translated text"), "Initial translation failed");
      const section = tab.doc.querySelector("section");
      section.contentEditable = "true";
      second.firstChild.data = "Draft by the user";
      await until(() => first.textContent === "Original article", "Inherited editability left a translation in the editor");
      await sleep(300);
      assert(second.textContent === "Draft by the user" && tab.requests.length === 1, "Draft changed or was queued");
      section.contentEditable = "false";
      await until(() => tab.requests.length === 2, "New public text was skipped when editing ended");
      assert(inputGroups(tab.requests[1])[0].parts[0] === "Draft by the user", "The wrong text resumed");
    }],
    ["disable locally aborts and disconnects", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]) });
      await waitRequest(tab);
      tab.menu(/^Disable on/);
      assert(tab.requests[0].aborted && tab.watches.size === 0, "Local opt-out left a request or observer active");
      tab.doc.body.insertAdjacentHTML("beforeend", "<p>After opt-out</p>");
      await sleep(300);
      assert(tab.requests.length === 1, "New request after local opt-out");
    }],
    ["original view aborts and blocks subsequent work", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]) });
      await waitRequest(tab);
      tab.menu(/^Show Original Text/);
      assert(tab.requests[0].aborted && tab.watches.size === 0, "Original view did not stop translation");
      tab.doc.body.insertAdjacentHTML("beforeend", "<p>Original view text</p>");
      tab.win.dispatchEvent(new tab.win.Event("scroll"));
      await sleep(300);
      assert(tab.requests.length === 1, "Original view sent more text");
    }],
    ["SPA private navigation aborts and quarantines stale content", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]) });
      await waitRequest(tab);
      tab.navigate("/messages/conversation");
      assert(tab.requests[0].aborted && tab.watches.size === 0, "SPA navigation did not abort and disconnect");
      tab.doc.body.innerHTML = "<p>Private stale message text</p>";
      await sleep(300);
      tab.navigate("/public");
      await sleep(300);
      assert(tab.requests.length === 1, "A new or stale message was sent");
      tab.doc.body.innerHTML = "<p>New public text</p>";
      await until(() => tab.requests.length === 2, "Public SPA route did not resume");
      assert(!tab.requests[1].details.data.includes("Private stale message text"), "Stale text crossed routes");
    }],
    ["leaving a protected SPA view before first opt-in isolates only stale nodes", async () => {
      for (const manual of [true, false]) {
        const tab = await open({ path: "/messages", html: "<p>Previous message</p>" });
        assert(!tab.watches.size, "Unapproved site attached observers");
        tab.navigate("/news");
        tab.doc.body.insertAdjacentHTML("beforeend", "<p>New public story</p>");
        tab.menu(manual ? /^Translate Current View Once/ : /^Enable on/);
        await waitRequest(tab);
        assert(inputGroups(tab.requests[0]).flatMap(g => g.parts).join("|") === "New public story",
          "The previous message escaped isolation or the replacement view was skipped");
      }
    }],
    ["SPA URL checked without a URL notification", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]) });
      tab.win.history.pushState(null, "", "/private-messages");
      tab.doc.body.innerHTML = "<p>Private replacement text</p>";
      await noSend(tab, "SPA with no userscript URL notification sent text");
    }],
    ["remote disable and storage recheck before notification", async () => {
      const shared = storage([defaultKey, ["site-policy:example.test", site(true)]]);
      const tab = await open({ shared });
      await waitRequest(tab);
      const second = await open({ shared, path: "/other" });
      second.menu(/^Disable on/);
      assert(tab.requests[0].aborted && tab.watches.size === 0, "Remote opt-out left request or observer active");
      await noSend(second, "Opt-out raced a queued request");
      shared.write("site-policy:example.test", site(true));
      const pending = await open({ shared });
      shared.write("site-policy:example.test", site(false), { notifyTabs: false });
      pending.menu(/^Disable on/);
      assert(!shared.values.get("site-policy:example.test").enabled, "Stale Disable menu enabled the site");
      await noSend(pending, "Queued batch used stale consent");
      assert(pending.watches.size === 0, "Stale consent left an observer");

      shared.write("site-policy:example.test", site(true));
      const queued = await open({ shared, path: "/queued" });
      shared.write("site-policy:example.test", site(false), { notifyTabs: false });
      await noSend(queued, "Queued batch used stale consent before the storage notification");
    }],
    ["formatted credentials stay out of manual and automatic requests", async () => {
      for (const manual of [true, false]) {
        const tab = await open({ shared: storage([defaultKey, ["site-policy:example.test", site(!manual)]]),
          html: "<p><strong>Password:</strong> ExampleOnly</p><p>API <i>key</i>: <b>ExampleOnly</b></p>" +
            "<p>Access token: <span>Exam</span><em>pleOnly</em></p><p>Public story</p>" });
        if (manual) tab.menu(/^Translate Current View Once/);
        await waitRequest(tab);
        assert(inputGroups(tab.requests[0]).flatMap(g => g.parts).join("|") === "Public story",
          "An inline credential reached the request");
        tab.doc.querySelector("p:last-child").insertAdjacentHTML("afterbegin", "<strong>Password:</strong>");
        await until(() => tab.requests[0].aborted, "A newly sensitive paragraph kept its active request");
      }
    }],
    ...["automatic", "manual", "ChatGPT"].flatMap(mode => [
      [mode + " isolates credential rows and definition groups", async () => {
        const tab = await open({ shared: storage([defaultKey, ["site-policy:example.test", site(mode === "automatic")]]),
          html: "<style>p,dl,dd{margin:0}body{font:12px/14px sans-serif}</style>" +
            "<table><tr><th>Password:</th><td><p>TableExampleOnly</p></td></tr>" +
            "<tr><td>Access <b>token</b></td><td>OtherExampleOnly</td></tr>" +
            "<tr><th>Passcode</th><td><dl><dt>Code</dt><dd>NestedExampleOnly</dd></dl></td></tr>" +
            "<tr><th>Password policy</th><td>Public guidelines</td></tr></table>" +
            "<div role=row><span role=rowheader>API key</span><span role=cell>RowExampleOnly</span></div>" +
            "<dl><dt>API <em>key</em>:</dt><dd>FirstExampleOnly</dd><dd><p>SecondExampleOnly</p></dd>" +
            "<dt>Public term</dt><dd>Readable definition</dd>" +
            "<div><dt>Client secret</dt><dt>Alias</dt><dd>ThirdExampleOnly</dd></div></dl>" +
            "<p>Public story</p>" });
        const parts = await selectedParts(tab, mode);
        assert(parts.slice().sort().join("|") ===
          ["Password policy", "Public guidelines", "Public term", "Readable definition", "Public story"].sort().join("|"),
          "Wrong structured text selection: " + parts.join("|"));
      }],
      [mode + " excludes a document being edited", async () => {
        const tab = await open({ shared: storage([defaultKey, ["site-policy:example.test", site(mode === "automatic")]]),
          html: "<p>Draft in progress</p>", setup(doc) { doc.designMode = "on"; } });
        if (mode === "manual") tab.menu(/^Translate Current View Once/);
        if (mode === "ChatGPT") assert(!(await selectedParts(tab, mode)).length, "Draft appeared in preview");
        await noSend(tab, "Document editor sent draft text");
        assert(!tab.watches.size, "Document editor started translation tracking");
        tab.doc.querySelector("p").textContent = "Published article";
        tab.doc.designMode = "off";
        const parts = await selectedParts(tab, mode);
        assert(parts.join("|") === "Published article", "Published content did not resume safely");
      }],
      [mode + " isolates blocked Linux.do replies within one topic", async () => {
        const blocked = "/t/fixture/123/4";
        const tab = await open({ host: "linux.do", path: blocked,
          shared: storage([defaultKey, ["site-policy:linux.do", site(mode === "automatic", [], [blocked])]]),
          html: "<div class=topic-post><p class=cooked>Retained blocked reply</p></div>",
          setup(doc) { doc.body.className = "archetype-regular"; } });
        assert(!tab.watches.size, "Blocked reply started observation");
        tab.navigate("/t/fixture/123/5");
        tab.doc.body.insertAdjacentHTML("beforeend", "<div class=topic-post><p class=cooked>Public reply</p></div>");
        const parts = await selectedParts(tab, mode);
        assert(parts.join("|") === "Public reply", "Wrong Linux.do selection: " + parts.join("|"));
        if (mode !== "ChatGPT") {
          tab.navigate("/t/fixture/123/6");
          assert(!tab.requests[0].aborted, "Ordinary scrolling cancelled a public request");
          tab.navigate(blocked);
          assert(tab.requests[0].aborted, "Entering a blocked reply kept the request active");
        }
      }],
    ]),
    ["the last permission check rejects a mixed batch if any part changes before sending", async () => {
      for (const change of ["label", "editor", "edit", "block"]) {
        let changed = false;
        const shared = storage();
        const tab = await open({
          shared, html: "<p>Stable article</p><table><tr><th hidden>Title</th><td>ExampleOnly</td></tr></table>",
          setup(doc) {
            // Change the page during request serialization, after collection but
            // before the transport's permit check or any mutation callbacks.
            const json = doc.defaultView.JSON;
            const stringify = json.stringify;
            json.stringify = (value, ...args) => {
              const result = stringify(value, ...args);
              if (!changed && value?.input?.includes("ExampleOnly")) {
                changed = true;
                if (change === "label") doc.querySelector("th").textContent = "Password:";
                if (change === "editor") doc.designMode = "on";
                if (change === "edit") doc.querySelector("td").firstChild.data = "New article";
                if (change === "block") shared.write("site-block:example.test", true, { notifyTabs: false });
              }
              return result;
            };
          },
        });
        tab.menu(/^Translate Current View Once/);
        await until(() => changed, "Request did not reach serialization");
        if (change === "editor" || change === "block") {
          await noSend(tab, "A late " + change + " change was ignored");
        } else {
          await waitRequest(tab);
          assert(tab.requests.length === 1 && inputGroups(tab.requests[0]).flatMap(g => g.parts).join("|") === "Stable article",
            "A late " + change + " change escaped the final check");
        }
      }
    }],
    ["ChatGPT copy and apply recheck hidden field labels and document editing", async () => {
      for (const change of ["label", "editor"]) {
        const tab = await open({ html: "<dl><dt hidden>Title</dt><dd>ExampleOnly</dd></dl>" });
        const root = openSettings(tab, /^Translate with ChatGPT/);
        assert(root.querySelector("textarea").value.includes("ExampleOnly"), "Missing initial selection");
        let copied = false;
        let asked = false;
        Object.defineProperty(tab.win.navigator, "clipboard", { value: { writeText() { copied = true; } } });
        tab.win.prompt = () => { asked = true; };
        if (change === "label") tab.doc.querySelector("dt").textContent = "API key:";
        else tab.doc.designMode = "on";
        press(root.querySelector(".handoff button"));
        press(root.querySelector("button.primary"));
        assert(!copied && !asked && !tab.requests.length && root.textContent.includes("changed"),
          "A stale preview allowed copy or apply after " + change);
      }
    }],
    ["document editing cancels active work and restores only untouched translations", async () => {
      const tab = await open({ shared: storage([defaultKey, ["site-policy:example.test", site(true)]]),
        html: "<p>Public article</p><p>Other article</p>" });
      await waitRequest(tab);
      complete(tab.requests[0]);
      const [first, second] = tab.doc.querySelectorAll("p");
      await until(() => second.textContent === "Translated text", "Initial translation missing");
      tab.doc.body.insertAdjacentHTML("beforeend", "<p>Pending article</p>");
      await until(() => tab.requests.length === 2, "Missing pending translation");
      tab.doc.designMode = "on";
      second.firstChild.data = "Unpublished draft";
      await until(() => tab.requests[1].aborted, "Document editing did not cancel the request");
      assert(first.textContent === "Public article" && second.textContent === "Unpublished draft" && !tab.watches.size,
        "Document editing kept a translation or overwrote an edit");
      await sleep(250);
      assert(tab.requests.length === 2, "A draft was sent while editing");
    }],
    ["request data, input exclusions, and provider flags", async () => {
      const tab = await open({
        shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]),
        path: "/public?opaque=do-not-send#anchor",
        html: "<p>Public text<input value='private input'></p><div data-private><p>Private region</p></div>" +
          "<p>Authorization: Bearer token12345678901234567890</p><form><p>Private form text</p></form>",
      });
      await waitRequest(tab);
      const { details } = tab.requests[0];
      assert(details.url === "https://api.openai.com/v1/responses" && details.anonymous && details.redirect === "error", "Unexpected transport");
      assert(JSON.parse(details.data).store === false, "OpenAI storage was enabled");
      assert(details.headers.Authorization === "Bearer fixture-api-key", "Incorrect API authorization");
      assert(!/private|token123|fixture-api-key|do-not-send|example\.test|anchor/i.test(details.data), "Payload contained private data");
      assert(!("Cookie" in details.headers) && !("Referer" in details.headers), "Page headers were copied");
      complete(tab.requests[0]);
      await until(() => tab.doc.body.textContent.includes("Translated text"), "Normal response did not render");
      assert(diskKeys(tab.shared.values).length === 0, "Default settings persisted a translation");
    }],
    ["Violentmonkey Firefox translates public Reddit posts with redirect protection", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["reddit.com"]]]);
      const config = {
        shared, scriptHandler: "Violentmonkey", managerVersion: "2.50.0",
        host: "www.reddit.com", path: "/r/fixture",
        html: "<shreddit-post><p slot=title>Public Reddit post</p></shreddit-post>" +
          "<shreddit-post nsfw><p slot=title>Private marked post</p></shreddit-post>",
      };
      const tab = await open(config);
      await waitRequest(tab);
      const call = tab.requests[0];
      assert(call.fetchOptions?.redirect === "error" && call.fetchOptions.credentials === "omit" &&
        call.fetchOptions.mode === "same-origin" && call.fetchOptions.referrerPolicy === "no-referrer",
      "Violentmonkey did not use the isolated Firefox request with redirect and credential restrictions");
      assert(call.details.data.includes("Public Reddit post") && !call.details.data.includes("Private marked post"),
        "Violentmonkey did not preserve Reddit post filtering");
      complete(call);
      await until(() => tab.doc.body.textContent.includes("Translated text"), "Violentmonkey response did not render");

      for (const flags of [
        { browserName: "Chrome" }, { firefoxContent: false }, { injectInto: "page" }, { incognito: true },
      ]) {
        const blocked = await open({ ...config, ...flags });
        await noSend(blocked, "Violentmonkey sent text without a verified private transport");
        assert(blocked.watches.size === 0, "Violentmonkey started observation in an unsupported context");
      }
    }],
    ["provider compatibility and custom endpoint key binding", async () => {
      const providers = [
        ["anthropic", "https://api.anthropic.com/v1/messages", "x-api-key", false],
        ["gemini", "https://generativelanguage.googleapis.com/v1beta/interactions", "x-goog-api-key", true],
        ["xai", "https://api.x.ai/v1/responses", "Authorization", true],
        ["deepseek", "https://api.deepseek.com/chat/completions", "Authorization", false],
      ];
      for (const [provider, url, header, noStore] of providers) {
        const tab = await open({ shared: storage([
          ["api-key:" + provider, "fixture-provider-key"],
          ["settings", { provider }], ["enabled-sites", ["example.test"]],
        ]) });
        await waitRequest(tab);
        const { details } = tab.requests[0];
        assert(details.url === url && details.headers[header]?.endsWith("fixture-provider-key"), "Wrong provider request for " + provider);
        assert(!noStore || JSON.parse(details.data).store === false, "Storage was enabled for " + provider);
      }
      const custom = base => storage([
        ["settings", { provider: "custom", customBaseUrl: base, model: "fixture-model" }],
        ["api-key:custom", { baseUrl: "https://other.test/v1", value: "wrong-endpoint-key" }],
        ["enabled-sites", ["example.test"]],
      ]);
      const rejected = await open({ shared: custom("http://api.test/v1") });
      await noSend(rejected, "Insecure remote endpoint received a request");
      const local = await open({ shared: custom("http://localhost:11434/v1") });
      await waitRequest(local);
      assert(local.requests[0].details.url === "http://localhost:11434/v1/chat/completions" &&
        !local.requests[0].details.headers.Authorization, "Custom endpoint was wrong or received a key for a different URL");
    }],
    ["Anthropic and Gemini catalogs paginate, filter unsupported entries and keep page text local", async () => {
      for (const [provider, first, next, rejected, cursor, pages] of [
        ["anthropic", "claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "after_id=page-2", [
          { data: [{ id: "claude-haiku-5-5", type: "model" },
            { id: "claude-opus-5-5", type: "model", lifecycle: "retired" }], has_more: true, last_id: "page-2" },
          { data: [{ id: "claude-sonnet-5-5", type: "model" }] },
        ]],
        ["gemini", "gemini-3.5-flash-lite", "gemini-2.5-pro", "gemini-2.5-flash", "pageToken=page-2", [
          { models: [{ name: "models/gemini-3.5-flash-lite" },
            { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["embedContent"] }], nextPageToken: "page-2" },
          { models: [{ name: "models/gemini-2.5-pro" }] },
        ]],
      ]) {
        const shared = storage([["settings", { provider, model: first }], ["api-key:" + provider, "fixture-key"]]);
        const tab = await open({ shared });
        const form = openSettings(tab).querySelector("form");
        form.querySelector('[data-tab="api"]').click();
        for (const [index, page] of pages.entries()) {
          await until(() => tab.requests.length > index, "Missing catalog page for " + provider);
          const { details } = tab.requests[index];
          assert(details.method === "GET" && details.data === undefined && details.redirect === "error" &&
            (index === 0 || details.url.includes(cursor)), "Invalid catalog request for " + provider);
          details.onload({ status: 200, responseText: JSON.stringify(page) });
        }
        await until(() => !form.querySelector("button[type=submit]").disabled, "Catalog did not finish");
        const model = Array.from(form.querySelectorAll("select")).find(select => select.value === first);
        assert(model && Array.from(model.options, option => option.value).join() === [first, next].join(),
          "Catalog lost a page or admitted " + rejected);
      }
    }],
    ["xAI and DeepSeek reject partial output and render complete translations", async () => {
      for (const provider of ["xai", "deepseek"]) {
        const shared = storage([["settings", { provider, effort: "high" }], ["api-key:" + provider, "fixture-key"],
          ["enabled-sites", ["example.test"]]]);
        const tab = await open({ shared });
        const text = JSON.stringify({ translations: [{ id: 0, parts: ["Verified translation"] }] });
        for (const index of [0, 1]) {
          await until(() => tab.requests.length > index, "Missing translation request for " + provider);
          const { details } = tab.requests[index];
          const body = JSON.parse(details.data);
          const messages = body.input ?? body.messages;
          assert(JSON.parse(messages[1].content)[0].parts[0] === "Public article text" &&
            (body.reasoning?.effort ?? body.reasoning_effort) === "high", "Malformed request for " + provider);
          assert(tab.doc.querySelector("p").textContent === "Public article text", "Partial output was rendered");
          const data = provider === "xai"
            ? { status: index ? "completed" : "incomplete",
              output: [{ type: "message", content: [{ type: "output_text", text }] }] }
            : { choices: [{ finish_reason: index ? "stop" : "length", message: { content: text } }] };
          details.onload({ status: 200, responseText: JSON.stringify(data) });
        }
        await until(() => tab.doc.querySelector("p").textContent === "Verified translation",
          "Complete output was rejected for " + provider);
      }
    }],
    ["GPT-6.3 Astra offers supported options and sends low effort after catalog refresh", async () => {
      const model = "gpt-6.3-astra";
      const shared = storage([defaultKey, ["settings", { provider: "openai", model }]]);
      const tab = await open({ shared });
      const root = openSettings(tab);
      root.querySelector('[data-tab="api"]').click();
      const form = root.querySelector("form");
      const values = select => Array.from(select.options, option => option.value);
      const selects = Array.from(form.querySelectorAll("select"));
      const models = selects.find(select => values(select).includes(model));
      assert(models?.value === model, "Astra missing from the built-in list");
      const catalog = tab.requests.find(call => call.details.url.endsWith("/models"));
      catalog.details.onload({ status: 200, responseText: JSON.stringify({ data: [{ id: model }] }) });
      await until(() => !models.disabled, "Catalog did not finish");
      const effort = selects.find(select => values(select).includes("low"));
      const speed = selects.find(select => values(select).includes("fast"));
      assert(effort?.value === "low" && values(effort).join() === "default,low,medium,high,xhigh,max",
        "Astra reasoning options or initial level are wrong");
      assert(speed?.value === "standard" && values(speed).join() === "standard,fast", "Wrong Astra tiers");
      form.requestSubmit();
      await until(() => !form.isConnected, "Astra settings dialog did not finish closing");
      tab.menu(/^Translate Current View Once/);
      await until(() => tab.requests.length === 2, "Astra translation did not start");
      const { url, data } = tab.requests[1].details;
      const body = JSON.parse(data);
      assert(url === "https://api.openai.com/v1/responses" && body.model === model &&
        body.reasoning?.effort === "low" && body.service_tier === "default" && body.store === false,
        "Astra request lost the selected options");
      complete(tab.requests[1]);
      await until(() => tab.doc.querySelector("p").textContent === "Translated text", "Astra response did not render");
    }],
    ["Astra upgrades inferred options while preserving explicit API defaults", async () => {
      const model = "gpt-6.3-astra";
      for (const inferred of [true, false]) {
        const settings = { provider: "openai", model, effort: "default", speed: "ultrafast",
          modelOptions: { provider: "openai", model, effort: inferred ? [] : ["low"], speeds: ["ultrafast"] } };
        const tab = await open({ shared: storage([defaultKey, ["settings", settings], ["enabled-sites", ["example.test"]]]) });
        await waitRequest(tab);
        const body = JSON.parse(tab.requests[0].details.data);
        assert(body.model === model && body.service_tier === "default" &&
          (inferred ? body.reasoning?.effort === "low" : !Object.hasOwn(body, "reasoning")),
          "Astra migration lost the user's preference or reused unsupported options");
      }
    }],
    ["a missing catalog model cannot silently replace a global choice on a disabled site", async () => {
      const settings = { provider: "openai", model: "gpt-6.2-sol", effort: "high", speed: "fast" };
      const shared = storage([defaultKey, ["settings", settings]]);
      const tab = await open({ shared });
      const root = openSettings(tab);
      root.querySelector('[data-tab="api"]').click();
      const form = root.querySelector("form");
      const catalog = tab.requests.find(call => call.details.url.endsWith("/models"));
      catalog.details.onload({ status: 200, responseText: JSON.stringify({ data: [{ id: "gpt-6-luna" }] }) });
      await until(() => !form.querySelector("button[type=submit]").disabled, "Catalog did not finish");
      const enable = form.querySelector("input[type=checkbox]");
      enable.checked = true;
      form.requestSubmit();
      assert(root.querySelector("dialog").open && !shared.values.get("site-policy:example.test")?.enabled,
        "A site was enabled without an explicit model choice");
      enable.checked = false;
      form.querySelector("textarea").value = "/articles";
      form.requestSubmit();
      const saved = shared.values.get("settings");
      assert(saved.model === settings.model && saved.effort === settings.effort && saved.speed === settings.speed,
        "A missing model overwrote the previous settings");
      assert(shared.values.get("site-policy:example.test")?.allow[0] === "/articles",
        "An unavailable model blocked privacy changes");
    }],
    ["newer OpenAI generations from the model list can be selected and used", async () => {
      const shared = storage();
      const tab = await open({ shared });
      const settingsRoot = openSettings(tab);
      settingsRoot.querySelector('[data-tab="api"]').click();
      const isCatalog = call => call.details.url === "https://api.openai.com/v1/models";
      await until(() => tab.requests.some(isCatalog), "The settings dialog did not load the model list");
      const catalog = tab.requests.find(isCatalog);
      const listed = ["gpt-6-luna", "gpt-7-luna", "gpt-7-luna-2027-02-01", "gpt-6.3-sol", "gpt-5.9-luna",
        "gpt-7-luna-mini", "gpt-image-3"];
      catalog.details.onload({ status: 200, finalUrl: catalog.details.url,
        responseText: JSON.stringify({ data: listed.map(id => ({ id })) }) });
      const selects = () => Array.from(settingsRoot.querySelectorAll("select"));
      const values = select => Array.from(select.options, option => option.value);
      const modelSelect = () => selects().find(select => values(select).includes("gpt-6-luna"));
      await until(() => values(modelSelect()).includes("gpt-7-luna"), "A newer Luna generation was not offered");
      assert(["gpt-7-luna-2027-02-01", "gpt-6.3-sol"].every(id => values(modelSelect()).includes(id)),
        "A newer dated snapshot or Sol generation was not offered");
      assert(!["gpt-5.9-luna", "gpt-7-luna-mini", "gpt-image-3"].some(id => values(modelSelect()).includes(id)),
        "An older or unrelated model was offered");
      // The dialog ignores synthetic change events, so pick the model without one and save.
      modelSelect().value = "gpt-7-luna";
      settingsRoot.querySelector("form").requestSubmit();
      const saved = shared.values.get("settings");
      assert(saved.model === "gpt-7-luna", "The new generation was not saved");
      assert(saved.modelOptions.effort.length === 0 && saved.effort === "default",
        "An unconfirmed effort was saved for the inferred model");
      assert(saved.modelOptions.speeds.length === 0, "An unconfirmed speed tier was offered for an inferred model");
      tab.menu(/^Enable on/);
      const isTranslation = call => call.details.url === "https://api.openai.com/v1/responses";
      await until(() => tab.requests.some(isTranslation), "No translation request with the new generation");
      const body = JSON.parse(tab.requests.find(isTranslation).details.data);
      assert(body.model === "gpt-7-luna" && body.service_tier === "default" && !Object.hasOwn(body, "reasoning"),
        "The translation request did not use the new generation with standard speed");
    }],
    ["previously inferred OpenAI options use API defaults after an update", async () => {
      const model = "gpt-7-luna-2027-02-01";
      const settings = { provider: "openai", model, effort: "none", speed: "fast",
        modelOptions: { provider: "openai", model, effort: ["none"], initial: "none", speeds: ["fast"] } };
      const tab = await open({ shared: storage([defaultKey, ["settings", settings], ["enabled-sites", ["example.test"]]]) });
      await waitRequest(tab);
      const body = JSON.parse(tab.requests[0].details.data);
      assert(body.model === model && !Object.hasOwn(body, "reasoning") && body.service_tier === "default",
        "Saved options for an inferred snapshot leaked into the request");
    }],
    ["saving a stale settings dialog preserves a newer translation endpoint", async () => {
      const initial = { provider: "custom", customBaseUrl: "https://first.test/v1", model: "fixture" };
      const shared = storage([["settings", initial]]);
      const tab = await open({ shared });
      const settingsRoot = openSettings(tab);
      const form = settingsRoot.querySelector("form");
      const latest = { ...initial, customBaseUrl: "https://second.test/v1" };
      shared.write("settings", latest);
      form.requestSubmit();
      assert(shared.values.get("settings").customBaseUrl === latest.customBaseUrl,
        "A stale dialog restored the previous endpoint for all sites");
      assert(settingsRoot.querySelector("dialog").open && form.textContent.includes("another tab"),
        "The dialog did not explain the settings conflict");
    }],
    ["cache expiry, opt-in and generation reset", async () => {
      const contextlessKey = "translation:v2:" + "2".repeat(64);
      const expiredKey = "translation:v3:" + "3".repeat(64);
      const shared = storage([
        defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }],
        [oldCacheKey, { text: "Legacy cached text", savedAt: Date.now() }],
        [contextlessKey, { text: "Fresh but contextless", savedAt: Date.now(), generation }],
        [expiredKey, { output: ["Expired text"], savedAt: Date.now() - 86400001, generation }],
      ]);
      const tab = await open({ shared });
      await waitRequest(tab);
      assert(diskKeys(shared.values).length === 0, "Legacy or expired cache was not physically deleted");
      complete(tab.requests[0]);
      await until(() => diskKeys(shared.values).length === 1, "Opted-in cache did not persist");
      const keys = diskKeys(shared.values);
      shared.write("translation-cache-policy", { persistent: true, generation: "b".repeat(32) });
      await until(() => tab.requests.length === 2, "Old cache was reused after reset");
      await until(() => keys.every(key => !shared.values.has(key)), "Reset left an old generation on disk");
    }],
    ["persistent translations distinguish sentences and reuse matching context across tabs", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }]]);
      const source = "<p>Admission is <em>free</em> today.</p>";
      const first = await open({ shared, html: source });
      await waitRequest(first);
      complete(first.requests[0], part => part === "free" ? "무료" : "번역");
      await until(() => first.doc.querySelector("em").textContent === "무료", "First translation did not render");
      const second = await open({ shared, html: "<p>Please <em>free</em> the memory.</p>" });
      await waitRequest(second);
      assert(inputGroups(second.requests[0])[0].parts.join("|") === "Please|free|the memory.",
        "A different sentence reused a word from the first translation");
      complete(second.requests[0], part => part === "free" ? "해제" : "번역");
      await until(() => second.doc.querySelector("em").textContent === "해제", "Second meaning did not render");
      const revisit = await open({ shared, html: source });
      await until(() => revisit.doc.querySelector("em").textContent === "무료", "Matching sentence missed the disk cache");
      assert(revisit.requests.length === 0, "Identical context sent a new request");
    }],
    ["persistent translations preserve repeated pieces by their position", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }]]);
      const html = "<p><b>free</b> the space to stay <em>free</em>.</p>";
      const first = await open({ shared, html });
      await waitRequest(first);
      assert(inputGroups(first.requests[0])[0].parts.join("|") === "free|the space to stay|free", "Unexpected grouping");
      complete(first.requests[0], (_part, index) => ["해제", "중간", "여유"][index]);
      await until(() => first.doc.querySelector("em").textContent === "여유", "Initial positions did not render");
      const revisit = await open({ shared, html });
      await until(() => revisit.doc.querySelector("b").textContent === "해제", "Cached group did not render");
      assert(revisit.doc.querySelector("em").textContent === "여유" && revisit.requests.length === 0,
        "Identical words at different positions shared one disk value");
      const [key] = diskKeys(shared.values);
      shared.write(key, { ...shared.values.get(key), output: ["해제"] });
      const incomplete = await open({ shared, html });
      await waitRequest(incomplete);
      assert(inputGroups(incomplete.requests[0])[0].parts.length === 3, "A partial cache entry split the request context");
    }],
    ["a completed paragraph is retranslated with unchanged inline links after a partial edit", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]),
        html: "<p><a href='/word'>free</a> admission today</p><p>Independent paragraph</p>" });
      await waitRequest(tab);
      const p = tab.doc.querySelector("p");
      const link = p.firstChild;
      complete(tab.requests[0], part => part === "free" ? "무료" : "번역");
      await until(() => link.textContent === "무료", "Initial context did not render");
      p.lastChild.data = " the buffer";
      await until(() => tab.requests.length === 2, "Changed context was not requested");
      assert(inputGroups(tab.requests[1]).flatMap(g => g.parts).join("|") === "free|the buffer",
        "Changed context dropped the link, sent a translation, or affected a different paragraph");
      complete(tab.requests[1], part => part === "free" ? "해제" : "버퍼");
      await until(() => link.textContent === "해제", "Old translation remained in the link");
      p.lastChild.replaceWith(" admission today");
      await until(() => link.textContent === "무료", "Replaced text did not restore its original context");
      assert(tab.requests.length === 2 && p.firstChild === link, "Cache miss or link replacement");
      tab.menu(/^Show Original Text/);
      assert(p.textContent === "free admission today", "The restored original did not match the page");
    }],
    ["manual context edits restore the group and wait for fresh consent", async () => {
      const tab = await open({ html: "<p><em>free</em> admission today</p>" });
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      complete(tab.requests[0], part => part === "free" ? "무료" : "번역");
      const p = tab.doc.querySelector("p");
      await until(() => p.firstChild.textContent === "무료", "Manual text did not render");
      await sleep(200);
      p.lastChild.data = " the buffer";
      await until(() => p.textContent === "free the buffer", "Stale manual translation remained");
      await sleep(300);
      assert(tab.requests.length === 1, "New text inherited manual consent");
      tab.menu(/^Translate Current View Once/);
      await until(() => tab.requests.length === 2, "Explicit second translation failed");
      assert(inputGroups(tab.requests[1])[0].parts.join("|") === "free|the buffer", "Manual context was incomplete");
    }],
    ["the tab cache distinguishes matching visible prefixes with different source context", async () => {
      const prefix = "X".repeat(455) + " free";
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]),
        html: "<p style='width:220px;overflow-wrap:anywhere;font:16px/22px monospace'>" + prefix + " Y".repeat(220) + "</p>" });
      await waitRequest(tab);
      const original = inputGroups(tab.requests[0])[0].parts;
      assert(original.length === 1, "Fixture must only expose the first part");
      complete(tab.requests[0], text => text.replaceAll("X", "A"));
      const p = tab.doc.querySelector("p");
      await until(() => p.textContent.startsWith("A"), "Original prefix translation missing");
      p.firstChild.data = prefix + " Z".repeat(220);
      await until(() => tab.requests.length === 2, "Tab cache ignored changed source context");
      assert(inputGroups(tab.requests[1])[0].parts.join("|") === original.join("|"),
        "The visible prefix changed or offscreen context was transmitted");
    }],
    ["a changing paragraph does not resend unrelated in-flight text", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }]]);
      const tab = await open({ shared, html: "<p><em>Live</em> update zero</p><p>Stable article</p>" });
      const [live, stable] = tab.doc.querySelectorAll("p");
      await waitRequest(tab);
      const sent = call => inputGroups(call).flatMap(group => group.parts).join("|");
      assert(sent(tab.requests[0]) === "Live|update zero|Stable article", "Missing initial batch");
      for (let i = 1; i <= 4; i++) {
        live.lastChild.data = " update " + i;
        await sleep(250);
      }
      const stableCount = tab.requests.filter(call => sent(call).includes("Stable article")).length;
      const aborts = tab.requests.filter(call => call.aborted).length;
      assert(tab.requests.length === 1 && stableCount === 1 && !aborts,
        `Before reply: ${tab.requests.length} requests, ${stableCount} stable copies, ${aborts} aborts`);
      complete(tab.requests[0], text => text === "Stable article" ? "Stable translation" : "Obsolete");
      await until(() => tab.requests.length === 2, "Latest paragraph was not requested");
      assert(stable.textContent === "Stable translation" && live.textContent === "Live update 4" &&
        sent(tab.requests[1]) === "Live|update 4", "Lost a stable result or retried the wrong context");
      assert(diskKeys(shared.values).length === 1, "Obsolete context was persisted");
      complete(tab.requests[1], text => text === "Live" ? "Current" : "translation");
      await until(() => live.textContent === "Current translation", "Latest translation missing");
      await sleep(300);
      assert(tab.requests.length === 2 && diskKeys(shared.values).length === 2, "Unexpected extra request or cache entry");
      live.lastChild.data = " update zero";
      await until(() => tab.requests.length === 3, "Obsolete response was reused from memory");
      assert(sent(tab.requests[2]) === "Live|update zero", "Stable article was sent again on a later edit");
    }],
    ["manual in-flight text replacement keeps only the unchanged selection", async () => {
      const tab = await open({ html: "<p>Stable article</p><p>Initial title</p>" });
      tab.menu(/^Translate Current View Once/);
      await waitRequest(tab);
      const [stable, title] = tab.doc.querySelectorAll("p");
      title.textContent = "Revised title";
      await sleep(250);
      assert(!tab.requests[0].aborted && tab.requests.length === 1, "Manual edit retried an unrelated paragraph");
      complete(tab.requests[0]);
      await until(() => stable.textContent === "Translated text", "Unchanged manual result was discarded");
      await sleep(300);
      assert(title.textContent === "Revised title" && tab.requests.length === 1, "Edited text inherited manual consent");
      tab.menu(/^Translate Current View Once/);
      await until(() => tab.requests.length === 2, "Manual retry skipped the revised title");
      assert(inputGroups(tab.requests[1]).flatMap(g => g.parts).join("|") === "Revised title", "Manual retry scope changed");
    }],
    ["mixed in-flight requests still abort on privacy changes and explicit cancellation", async () => {
      for (const reason of ["credential", "field", "editor", "block", "original"]) {
        const shared = storage([defaultKey, ["site-policy:example.test", site(true)],
          ["translation-cache-policy", { persistent: true, generation }]]);
        const tab = await open({ shared, html: "<p>Stable article</p><table><tr><th hidden>Title</th><td>Initial title</td></tr></table>" });
        await waitRequest(tab);
        const title = tab.doc.querySelector("td");
        title.firstChild.data = "Ordinary revision";
        await sleep(0);
        assert(!tab.requests[0].aborted, "An ordinary edit preempted the privacy check");
        if (reason === "credential") title.firstChild.data = "Password: ExampleOnly";
        if (reason === "field") tab.doc.querySelector("th").textContent = "Password:";
        if (reason === "editor") title.contentEditable = "true";
        if (reason === "block") shared.write("site-block:example.test", true);
        if (reason === "original") tab.menu(/^Show Original Text/);
        await until(() => tab.requests[0].aborted, "Mixed request was not cancelled for " + reason);
        complete(tab.requests[0]);
        await sleep(300);
        assert(!diskKeys(shared.values).length && tab.doc.querySelector("p").textContent === "Stable article",
          "Cancelled result escaped into the cache or page");
        const retry = tab.requests.slice(1).flatMap(call => inputGroups(call).flatMap(group => group.parts));
        assert(retry.every(text => text === "Stable article") &&
          (!["block", "original"].includes(reason) || !retry.length), "Unsafe retry after " + reason);
      }
    }],
    ["an in-flight edit stores only the updated sentence under its own key", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }]]);
      const html = "<p><em>free</em> admission today</p>";
      const tab = await open({ shared, html });
      await waitRequest(tab);
      tab.doc.querySelector("p").lastChild.data = " the buffer";
      await until(() => tab.requests.length === 2, "Changed sentence was not requested again");
      assert(tab.requests[0].aborted, "Obsolete sentence request stayed active");
      complete(tab.requests[1], part => part === "free" ? "해제" : "번역");
      await until(() => tab.doc.querySelector("em").textContent === "해제", "Changed sentence did not render");
      const revisit = await open({ shared, html });
      await waitRequest(revisit);
      assert(inputGroups(revisit.requests[0])[0].parts.join("|") === "free|admission today",
        "An edited sentence wrote to the previous context's disk key");
    }],
    ["a rate limit permits tab and persistent cache hits without early network requests", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]],
        ["translation-cache-policy", { persistent: true, generation }]]);
      const seed = await open({ shared, html: "<p>Disk article</p>" });
      await waitRequest(seed);
      complete(seed.requests[0], () => "From disk");
      await until(() => diskKeys(shared.values).length === 1, "Disk cache was not seeded");
      const tab = await open({ shared, html: "<p>Tab article</p>" });
      await waitRequest(tab);
      complete(tab.requests[0], () => "From memory");
      const first = tab.doc.querySelector("p");
      await until(() => first.textContent === "From memory", "Tab cache was not seeded");
      tab.doc.body.insertAdjacentHTML("beforeend", "<p>Uncached article</p>");
      await until(() => tab.requests.length === 2, "No request to rate limit");
      rateLimit(tab.requests[1], "600");
      await sleep(0);
      tab.menu(/^Show Original Text/);
      assert(first.textContent === "Tab article", "Original toggle failed");
      tab.doc.body.insertAdjacentHTML("beforeend", "<p>Disk article</p>");
      tab.menu(/^Show Translated Text/);
      await until(() => first.textContent === "From memory" && tab.doc.body.textContent.includes("From disk"),
        "Provider cooldown blocked a cached translation");
      await sleep(350);
      assert(tab.requests.length === 2 && tab.doc.body.textContent.includes("Uncached article"),
        "An uncached request bypassed the deadline");
    }],
    ["cached text behind a full batch of misses still renders during Retry-After", async () => {
      const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]),
        html: "<style>p{font-size:8px;line-height:9px;margin:0}</style><p>Cached tail</p>" });
      await waitRequest(tab);
      complete(tab.requests[0]);
      const tail = tab.doc.querySelector("p");
      await until(() => tail.textContent === "Translated text", "Tail did not translate");
      tail.insertAdjacentHTML("beforebegin", "<p>New paragraph</p>".repeat(24));
      await until(() => tab.requests.length === 2, "No uncached batch");
      rateLimit(tab.requests[1], "600");
      await sleep(0);
      tab.menu(/^Show Original Text/);
      tab.menu(/^Show Translated Text/);
      await until(() => tail.textContent === "Translated text", "The first batch hid a later cache hit");
      assert(tab.requests.length === 2, "Sent another batch before the deadline");
    }],
    ...["Tampermonkey", "Violentmonkey"].map(scriptHandler =>
      [scriptHandler + " honors delay-seconds and HTTP-date Retry-After", async () => {
        for (const useDate of [false, true]) {
          const tab = await open({ scriptHandler, shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]) });
          await waitRequest(tab);
          const clock = freezeTime(tab.win);
          rateLimit(tab.requests[0], useDate ? new Date(clock.now + 600_000).toUTCString() : "600");
          await sleep(0);
          clock.advance(120_000);
          assert(tab.requests.length === 1, "Retried at the old two-minute cap");
          tab.navigate("/next-article");
          await until(() => clock.scheduledAt(clock.now + 480_000), "Navigation lost the provider deadline");
          clock.advance(479_999);
          assert(tab.requests.length === 1, "Retried before the provider deadline after navigation");
          clock.advance(1);
          await until(() => tab.requests.length === 2, "Did not retry when the provider deadline arrived");
          complete(tab.requests[1]);
        }
      }]),
    ["switching providers preserves each translation endpoint's deadline", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]]]);
      const tab = await open({ shared });
      await waitRequest(tab);
      const clock = freezeTime(tab.win);
      const deadline = clock.now + 600_000;
      rateLimit(tab.requests[0], "600");
      await until(() => clock.scheduledAt(deadline), "Provider cooldown was not scheduled");
      shared.write("settings", { provider: "custom", customBaseUrl: "https://other.test/v1", model: "fixture" });
      await until(() => {
        clock.advance(200);
        return tab.requests.length === 2;
      }, "A different endpoint inherited the first provider's cooldown");
      assert(tab.requests[1].details.url === "https://other.test/v1/chat/completions", "Wrong endpoint was called");
      shared.write("settings", { provider: "openai" });
      await until(() => clock.scheduledAt(deadline), "Returning to the first provider lost its deadline");
      clock.advance(deadline - clock.now - 1);
      assert(tab.requests.length === 2, "Returning to the first provider retried early");
      clock.advance(1);
      await until(() => tab.requests.length === 3, "First provider did not resume after the deadline");
    }],
    ["429 falls back on invalid or missing headers and handles very long delays", async () => {
      const longSeconds = 3_000_000;
      for (const [header, wait] of [[null, 15_000], ["600oops", 15_000], ["2", 2000], [String(longSeconds), longSeconds * 1000]]) {
        const tab = await open({ shared: storage([defaultKey, ["enabled-sites", ["example.test"]]]) });
        await waitRequest(tab);
        const clock = freezeTime(tab.win);
        const deadline = clock.now + wait;
        rateLimit(tab.requests[0], header);
        await sleep(0);
        if (wait > 2 ** 31 - 1) clock.advance(2 ** 31 - 1);
        clock.advance(deadline - clock.now - 1);
        assert(tab.requests.length === 1, "Invalid header or timer overflow caused an early retry");
        clock.advance(1);
        await until(() => tab.requests.length === 2, "Retry did not follow its expected wait");
      }
    }],
    ["token usage is counted per model, including rejected output, and shown in settings", async () => {
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]]]);
      const tab = await open({ shared, html: "<p>Public article text</p><p style='margin-top:2000px'>Later text</p>" });
      const respond = (call, text, usage) => call.details.onload({
        status: 200, finalUrl: call.details.url,
        responseText: JSON.stringify({ status: "completed", usage,
          output: [{ type: "message", content: [{ type: "output_text", text }] }] }),
      });
      await waitRequest(tab);
      const first = tab.requests[0];
      const translations = inputGroups(first).map(({ id, parts }) => ({ id, parts: parts.map(() => "Translated") }));
      respond(first, JSON.stringify({ translations }),
        { input_tokens: 120, output_tokens: 80, output_tokens_details: { reasoning_tokens: 30 } });
      await until(() => tab.doc.querySelector("p").textContent === "Translated", "First translation did not complete");
      tab.win.scrollTo(0, 2000);
      await until(() => tab.requests.length > 1, "No second request after scrolling");
      respond(tab.requests[1], "not json", { input_tokens: 50, output_tokens: 7 });
      await sleep(0);
      const records = Array.from(shared.values).filter(([name]) => name.startsWith("token-usage:"));
      assert(records.length === 1 && !JSON.stringify(records).includes("article"), "Usage storage includes page text or duplicate records");
      const panel = openUsagePanel(tab);
      await until(() => panel.textContent.includes("OpenAI · gpt-6-luna: 2 requests · 170 input · 87 output tokens"),
        "The settings dialog did not count the accepted and rejected responses exactly once");
    }],
    ["usage counts cached and thinking tokens according to the endpoint", async () => {
      for (const [provider, usage, expected] of [
        ["custom", { prompt_tokens: 214, completion_tokens: 217, cache_read_input_tokens: 128 }, "214 input · 217 output"],
        ["anthropic", { input_tokens: 12, cache_read_input_tokens: 128, cache_creation_input_tokens: 60, output_tokens: 5 }, "200 input · 5 output"],
        ["gemini", { total_input_tokens: 11, total_output_tokens: 90, total_thought_tokens: 245 }, "11 input · 335 output"],
      ]) {
        const settings = provider === "custom" ? { provider, customBaseUrl: "https://llm.test/v1", model: "fixture" } : { provider };
        const shared = storage([["settings", settings], ["enabled-sites", ["example.test"]], ["api-key:" + provider, "fixture-api-key"]]);
        const tab = await open({ shared });
        await waitRequest(tab);
        const call = tab.requests[0];
        const text = JSON.stringify({ translations: [{ id: 0, parts: ["Translated"] }] });
        const data = {
          custom: { choices: [{ message: { content: text }, finish_reason: "stop" }] },
          anthropic: { stop_reason: "end_turn", content: [{ type: "text", text }] },
          gemini: { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text }] }] },
        }[provider];
        call.details.onload({ status: 200, finalUrl: call.details.url, responseText: JSON.stringify({ ...data, usage }) });
        await until(() => tab.doc.querySelector("p").textContent === "Translated", "Missing translation from " + provider);
        const panel = openUsagePanel(tab);
        await until(() => panel.textContent.includes(expected), "Incorrect token totals for " + provider);
      }
    }],
    ["independent tab storage snapshots retain both responses and legacy usage", async () => {
      const name = "OpenAI · gpt-6-luna";
      const entries = [defaultKey, ["enabled-sites", ["example.test", "other.test"]],
        ["token-usage", { since: 1000, models: { [name]: { requests: 1, input: 10, output: 5 } } }]];
      // Managers can deliver other tabs' writes after both responses have been recorded.
      const first = await open({ shared: storage(structuredClone(entries)) });
      const second = await open({ host: "other.test", shared: storage(structuredClone(entries)) });
      await Promise.all([waitRequest(first), waitRequest(second)]);
      complete(first.requests[0], () => "First translation", { input_tokens: 120, output_tokens: 80 });
      complete(second.requests[0], () => "Second translation", { input_tokens: 50, output_tokens: 7 });
      await until(() => first.doc.querySelector("p").textContent === "First translation" &&
        second.doc.querySelector("p").textContent === "Second translation", "Tabs did not finish");
      const merged = storage([...first.shared.values, ...second.shared.values]);
      const reader = await open({ shared: merged });
      const panel = openUsagePanel(reader);
      await until(() => panel.textContent.includes(name + ": 3 requests · 180 input · 92 output tokens"),
        "A concurrent response or the existing totals were lost");
    }],
    ["model overflow retains every token and reset ignores old-period writers", async () => {
      const models = Object.fromEntries(Array.from({ length: 40 }, (_, index) =>
        ["Custom · model-" + index, { requests: 1, input: 2, output: 3 }]));
      const shared = storage([defaultKey, ["enabled-sites", ["example.test"]], ["token-usage", { since: 1000, models }]]);
      const tab = await open({ shared });
      await waitRequest(tab);
      complete(tab.requests[0], () => "Counted", { input_tokens: 100, output_tokens: 80 });
      await until(() => tab.doc.querySelector("p").textContent === "Counted", "Missing translation for the 41st model");
      const before = openUsagePanel(tab);
      await until(() => before.textContent.includes("Other models: 1 request · 100 input · 80 output tokens"),
        "Overflow usage was lost");
      assert(before.querySelectorAll(".usage-lines > p:not(.hint)").length === 41, "Wrong number of individual models and overflow rows");
      shared.write("token-usage", { generation: "b".repeat(32), since: Date.now() });
      const fresh = await open({ shared });
      await waitRequest(fresh);
      complete(fresh.requests[0], () => "After reset", { input_tokens: 12, output_tokens: 7 });
      await until(() => fresh.doc.querySelector("p").textContent === "After reset", "No translation after reset");
      const after = openUsagePanel(fresh);
      await until(() => after.textContent.includes("OpenAI · gpt-6-luna: 1 request · 12 input · 7 output tokens"),
        "New usage missing after reset");
      assert(!after.textContent.includes("Other models") && !after.textContent.includes("Custom ·"), "Old counters reappeared");
    }],
    ["incognito, undetectable private state, and obsolete redirect transport", async () => {
      for (const options of [{ incognito: true }, { incognito: null }, { managerVersion: "4.9" }]) {
        const shared = storage([defaultKey, ["enabled-sites", ["example.test"]], [oldCacheKey, { text: "Legacy fixture", savedAt: Date.now() }]]);
        const tab = await open({ shared, ...options });
        await noSend(tab, "Untrusted privacy or transport context sent text");
        assert(tab.watches.size === 0, "Untrusted context started watching the DOM");
        if (options.incognito !== undefined) assert(shared.values.has(oldCacheKey), "Private context wrote to storage");
      }
    }],
  ];

  const failures = [];
  for (const [name, run] of cases) {
    try {
      await run();
    } catch (error) {
      failures.push(`${name}: ${error.message}\n${error.stack}`);
    } finally {
      for (const frame of opened.splice(0)) frame.remove();
    }
  }
  return { count: cases.length, failures };
}

const engine = process.env.VT_BROWSER || "firefox";

function launchBrowser(profile, url) {
  const options = { stdio: ["ignore", "ignore", "pipe"] };
  if (engine === "chromium") {
    return spawn(process.env.CHROMIUM || "chromium", [
      "--headless", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
      "--window-size=1280,900", "--lang=en-US", `--user-data-dir=${profile}`, url,
    ], options);
  }
  writeFileSync(join(profile, "user.js"), [
    'user_pref("app.update.auto", false);',
    'user_pref("app.normandy.enabled", false);',
    'user_pref("extensions.update.enabled", false);',
    'user_pref("network.captive-portal-service.enabled", false);',
    'user_pref("network.connectivity-service.enabled", false);',
    'user_pref("toolkit.telemetry.enabled", false);',
    'user_pref("intl.accept_languages", "en-US, en");',
  ].join("\n"));
  return spawn(process.env.FIREFOX || "firefox", [
    "--headless", "--no-remote", "--profile", profile, url,
  ], options);
}

test(`privacy regression suite in ${engine}`, { timeout: 120_000 }, async t => {
  assert(["firefox", "chromium"].includes(engine), "Set VT_BROWSER to firefox or chromium");
  const profile = mkdtempSync(join(tmpdir(), `viewport-translator-${engine}-`));
  let resolveResult;
  const result = new Promise(resolve => { resolveResult = resolve; });
  const server = createServer(async (request, response) => {
    if (request.url === "/result" && request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      response.end("ok");
      resolveResult(JSON.parse(Buffer.concat(chunks)));
    } else if (request.url === "/source") {
      response.end(source);
    } else if (request.url === "/") {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(`<!doctype html><body><script>
        (${browserTests.toString()})().catch(error => ({ failures: [error.stack] })).then(result =>
          fetch("/result", { method: "POST", body: JSON.stringify(result) }));
      </script>`);
    } else {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end("<!doctype html><html lang=en><head><meta charset=utf-8></head><body></body></html>");
    }
  });
  let browser;
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      browser.kill();
      await once(browser, "close");
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let logs = "";
  browser = launchBrowser(profile, `http://127.0.0.1:${server.address().port}/`);
  browser.stderr.on("data", chunk => { logs = (logs + chunk).slice(-2000); });
  const report = await Promise.race([result, once(browser, "exit").then(([code]) => {
    throw new Error(`${engine} exited (${code})\n${logs}`);
  })]);
  assert.deepEqual(report.failures, []);
  t.diagnostic(`${report.count} browser scenarios passed with mocked userscript storage and HTTP requests.`);
});
