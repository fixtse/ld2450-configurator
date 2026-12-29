// The LD2450 Zones page in Home Assistant's sidebar. The page itself runs in a
// frame on the same origin, so its styles stay apart from Home Assistant's. It
// reaches Home Assistant through `frame.ldzHost`: the logged-in user's session.
class Ld2450ZonesPanel extends HTMLElement {
  constructor() {
    super();
    const listeners = new Set();
    this.listeners = listeners;
    this.host = {
      hass: null,
      narrow: false,
      onUpdate: (listener) => listeners.add(listener),
      toggleMenu: () => this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true })),
    };
  }

  // Home Assistant sets these; hass is replaced on every state change
  set hass(hass) {
    this.host.hass = hass;
    this.start();
    this.notify();
  }

  set narrow(narrow) {
    this.host.narrow = narrow;
    this.notify();
  }

  set panel(panel) {
    this.page = panel.config.page;
    this.start();
  }

  notify() {
    this.listeners.forEach((listener) => listener());
  }

  connectedCallback() {
    // The insets keep the page clear of a phone's status and navigation bars
    this.style.cssText =
      "display:block;box-sizing:border-box;height:100vh;height:100dvh;background:#1f2639;" +
      "padding:var(--safe-area-inset-top,0px) 0 var(--safe-area-inset-bottom,0px)";
    this.start();
  }

  disconnectedCallback() {
    // A frame reloads when it is put back
    this.frame?.remove();
    this.frame = null;
    this.listeners.clear();
  }

  start() {
    if (this.frame || !this.isConnected || !this.page || !this.host.hass) return;
    this.frame = document.createElement("iframe");
    this.frame.title = "LD2450 Zones";
    this.frame.allow = "fullscreen; autoplay";
    this.frame.style.cssText = "display:block;width:100%;height:100%;border:0";
    this.frame.ldzHost = this.host;
    this.frame.src = this.page;
    this.append(this.frame);
  }
}

if (!customElements.get("ld2450-zones-panel")) customElements.define("ld2450-zones-panel", Ld2450ZonesPanel);
