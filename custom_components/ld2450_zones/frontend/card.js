// The map of a sensor's zones as a dashboard card:
//   type: custom:ld2450-zones-card
//   entity: binary_sensor.…_any_zone_occupancy
// That entity has everything the card needs in its attributes: `zones`, each
// area with the entity ID of its occupancy (whose attributes tell why it is occupied), and `targets`, the entity IDs of X and Y.
(() => {
  const NAME = "ld2450-zones-card";
  if (customElements.get(NAME)) return;

  // The same colors as on the page
  const COLORS = [
    "#2ecc71", "#3498db", "#f39c12", "#b07cd8", "#ff6b5e", "#1abc9c", "#e67e22", "#f1c40f", "#ff6fb5", "#c6e05a",
    "#5b8cff", "#c98f5f", "#4fd8e8", "#d94f8c", "#8fd694", "#ffb38a", "#8e7bff", "#b5a642", "#f2a7e0", "#4aa88a",
  ];
  const colorOf = ({ slot }) => COLORS[slot - 1] || `hsl(${(slot * 137.5) % 360} 65% 62%)`;
  const MILLIMETRES = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, yd: 914.4 };
  const PEOPLE_ICON = "M12,4A4,4 0 0,1 16,8A4,4 0 0,1 12,12A4,4 0 0,1 8,8A4,4 0 0,1 12,4M12,14C16.42,14 20,15.79 20,18V20H4V18C4,15.79 7.58,14 12,14Z";

  const duration = (s) => (s > 90 ? `${Math.ceil(s / 60)} min` : `${s} s`);
  // Why a zone is occupied, from the attributes of its entity
  const reasonText = ({ reason, left_by: door }, people) =>
    ({
      visible: people > 1 ? `${people} people detected` : "Someone detected",
      still: "Probably sitting still",
      left: `Left by ${door}`,
      moved: "Went out of this zone",
      lost: "No longer detected",
    })[reason] || "Occupied";

  const isMap = (state) => Array.isArray(state?.attributes.zones);

  const inside = ([x, y], points) => {
    let result = false;
    points.forEach(([xi, yi], i) => {
      const [xj, yj] = points[(i || points.length) - 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
    });
    return result;
  };

  // Area centroid: sits better in uneven shapes than the average of the corners
  const centre = (points) => {
    let [area, cx, cy] = [0, 0, 0];
    points.forEach(([x1, y1], i) => {
      const [x2, y2] = points[(i + 1) % points.length];
      const cross = x1 * y2 - x2 * y1;
      area += cross;
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
    });
    return Math.abs(area) < 1 ? points[0] : [cx / (3 * area), cy / (3 * area)];
  };

  // The two ends of a door on the wall it belongs to
  const doorEnds = (door, zones) => {
    const wall = door && zones.find((z) => z.slot === door.zone)?.points;
    if (!wall || door.edge >= wall.length) return null;
    const [a, b] = [wall[door.edge], wall[(door.edge + 1) % wall.length]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!length) return null;
    return [door.at - door.width / 2, door.at + door.width / 2].map((d) => {
      const part = Math.max(0, Math.min(length, d)) / length;
      return [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
    });
  };

  const make = (tag, attributes = {}, ...children) => {
    const element = document.createElement(tag);
    Object.entries(attributes).forEach(([k, v]) => element.setAttribute(k, v));
    element.append(...children);
    return element;
  };
  const draw = (tag, attributes = {}, ...children) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.entries(attributes).forEach(([k, v]) => element.setAttribute(k, v));
    element.append(...children);
    return element;
  };

  const STYLE = `
    :host { display: block; height: 100%; }
    ha-card { height: 100%; box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; padding: 16px; gap: 12px; }
    .title { font-size: var(--ha-font-size-l, 16px); font-weight: 500; color: var(--primary-text-color); }
    .now { color: var(--secondary-text-color); font-size: 14px; line-height: 20px; }
    .why { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; }
    .why::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: var(--c); box-sizing: border-box; }
    .why.waiting::before { background: none; border: 2px solid var(--c); }
    .why b { color: var(--primary-text-color); font-weight: 500; }
    .why .wait { margin-left: auto; font-variant-numeric: tabular-nums; }
    svg.map { display: block; width: 100%; flex: 1 1 auto; min-height: 160px; }
    .zone { cursor: pointer; outline: none; }
    .shape { fill: var(--c); fill-opacity: .1; stroke: var(--c); stroke-opacity: .55; stroke-width: 1.5px; vector-effect: non-scaling-stroke; transition: fill-opacity .3s, stroke-opacity .3s; }
    .zone:focus-visible .shape { stroke-opacity: 1; stroke-width: 3px; }
    .occupied .shape { fill-opacity: .45; stroke-opacity: 1; stroke-width: 3.5px; animation: breathe 2s ease-in-out infinite; }
    .waiting .shape { fill-opacity: .25; stroke-width: 2px; animation: none; }
    @keyframes breathe { 50% { fill-opacity: .25; } }
    .entry .shape { stroke-dasharray: 8 5; fill-opacity: .06; }
    .exclusion .shape { --c: var(--secondary-text-color); fill: url(#hatch); fill-opacity: .6; stroke-opacity: .4; }
    .hatch { stroke: var(--secondary-text-color); }
    .door { stroke: var(--c); stroke-width: 5px; stroke-linecap: round; vector-effect: non-scaling-stroke; }
    text { fill: var(--primary-text-color); text-anchor: middle; dominant-baseline: middle; paint-order: stroke; stroke: var(--ha-card-background, var(--card-background-color, #fff)); stroke-linejoin: round; font-weight: 500; pointer-events: none; }
    text.name { font-size: calc(13 * var(--px)); stroke-width: calc(4 * var(--px)); }
    .occupied text.name { font-weight: 700; }
    text.badge { font-size: calc(11 * var(--px)); stroke-width: calc(3 * var(--px)); display: none; }
    .occupied text.badge { display: block; }
    .sensor { fill: var(--secondary-text-color); }
    .target { transition: transform .4s linear; pointer-events: none; }
    .target circle { fill: var(--primary-color); stroke: var(--ha-card-background, var(--card-background-color, #fff)); stroke-width: 2px; vector-effect: non-scaling-stroke; }
    .target circle.halo { fill-opacity: .25; stroke: none; }
    .target.ignored { opacity: .35; }
    .target[hidden] { display: none; }
    .list { display: flex; flex-wrap: wrap; gap: 8px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 13px; line-height: 20px; padding: 4px 12px 4px 8px; border-radius: 16px; cursor: pointer; background: none; color: var(--secondary-text-color); border: 1px solid var(--divider-color); }
    .chip::before { content: ""; width: 10px; height: 10px; border-radius: 50%; border: 2px solid var(--c); box-sizing: border-box; }
    .chip svg { display: none; width: 16px; height: 16px; fill: currentColor; margin: 0 -4px 0 -2px; }
    .chip.occupied { color: var(--primary-text-color); font-weight: 500; border-color: var(--c); background: color-mix(in srgb, var(--c) 30%, transparent); }
    .chip.occupied::before { background: var(--c); }
    .chip.occupied svg { display: block; }
    .chip:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    .message { color: var(--secondary-text-color); padding: 24px 0; text-align: center; }
    .stale svg.map, .stale .list { opacity: .5; }
    @media (prefers-reduced-motion: reduce) { .shape, .target { transition: none; } .occupied .shape { animation: none; } }
  `;

  class Ld2450ZonesCard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this.sizes = new ResizeObserver(() => this.fit());
    }

    static getStubConfig(hass) {
      const entity = Object.keys(hass.states).find((id) => id.startsWith("binary_sensor.") && isMap(hass.states[id]) && hass.states[id].attributes.targets);
      return { entity: entity || "" };
    }

    static getConfigForm() {
      const labels = { entity: "Sensor (its “Any zone occupancy” entity)", title: "Title", list: "Show the list of zones", exclusions: "Show exclusion zones" };
      return {
        schema: [
          { name: "entity", required: true, selector: { entity: { filter: { integration: "ld2450_zones", domain: "binary_sensor" } } } },
          { name: "title", selector: { text: {} } },
          { name: "list", default: true, selector: { boolean: {} } },
          { name: "exclusions", default: true, selector: { boolean: {} } },
        ],
        computeLabel: ({ name }) => labels[name],
      };
    }

    setConfig(config) {
      if (config.entity && typeof config.entity !== "string") throw new Error("entity must be an entity ID");
      this.config = { list: true, exclusions: true, ...config };
      this.shape = null;
      this.update();
    }

    getCardSize() {
      return 7;
    }

    getGridOptions() {
      return { columns: 12, rows: 7, min_columns: 6, min_rows: 4 };
    }

    connectedCallback() {
      this.update();
    }

    disconnectedCallback() {
      clearInterval(this.timer);
      this.timer = null;
      this.sizes.disconnect();
      this.shape = null; // built again when it is put back
    }

    set hass(hass) {
      this._hass = hass;
      this.update();
    }

    update() {
      if (!this.config || !this._hass || !this.isConnected) return;
      const state = this._hass.states[this.config.entity];
      const { zones, targets = [] } = state?.attributes || {};
      // Only rebuilt when the zones are changed, so the animations are not interrupted
      const shape = JSON.stringify([this.config, zones, targets, isMap(state) ? "" : state?.state]);
      if (shape !== this.shape) {
        this.shape = shape;
        this.zones = zones || [];
        this.targets = targets;
        this.build(state);
      }
      if (isMap(state)) this.refresh(state);
    }

    build(state) {
      this.sizes.disconnect();
      const card = make("ha-card");
      this.shadowRoot.replaceChildren(make("style", {}, STYLE), card);
      this.card = card;
      this.items = [];
      this.map = null;
      if (this.config.title) card.append(make("div", { class: "head" }, make("span", { class: "title" }, this.config.title)));
      if (!isMap(state) || !this.zones.length) {
        const text = !this.config.entity
          ? "Choose a sensor in the settings of this card."
          : !state
          ? `${this.config.entity} was not found.`
          : state.state === "unavailable"
          ? "The sensor is unavailable."
          : !isMap(state)
          ? "Choose the sensor's “Any zone occupancy” entity."
          : "No zones yet. Draw them in LD2450 Zones in the sidebar.";
        card.append(make("div", { class: "message" }, text));
        return;
      }

      this.now = make("div", { class: "now", "aria-live": "polite" });
      this.map = draw("svg", { class: "map", role: "group", "aria-label": "Map of the zones" });
      this.map.append(
        draw("defs", {}, draw("pattern", { id: "hatch", width: 160, height: 160, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, draw("line", { class: "hatch", x1: 0, y1: 0, x2: 0, y2: 160, "stroke-width": 40 })))
      );
      card.append(this.now, this.map);

      // Areas at the bottom, doors on top of them
      const order = ["zone", "exclusion", "entry"];
      const shown = this.zones
        .filter((z) => z.points.length >= 3 && (z.type !== "exclusion" || this.config.exclusions))
        .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
      const labels = [];
      shown.forEach((zone) => {
        const group = draw("g", { class: `zone ${zone.type}`, style: `--c: ${colorOf(zone)}` });
        const ends = zone.type === "entry" && doorEnds(zone.door, this.zones);
        if (ends) {
          const [[x1, y1], [x2, y2]] = ends;
          group.append(draw("line", { class: "door", x1, y1, x2, y2 }, draw("title", {}, zone.name)));
        } else {
          group.append(draw("polygon", { class: "shape", points: zone.points.map((p) => p.join(",")).join(" ") }, draw("title", {}, zone.name)));
        }
        this.map.append(group);
        if (zone.type !== "zone") return;
        // In a group of its own, so that no other zone covers it
        const [x, y] = centre(zone.points);
        const label = draw("g", { class: "zone", transform: `translate(${x} ${y})` }, draw("text", { class: "name" }, zone.name), draw("text", { class: "badge" }, "● Occupied"));
        labels.push(label);
        const elements = [group, label];
        this.clickable(group, zone);
        if (this.config.list) {
          const icon = draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: PEOPLE_ICON }));
          const chip = make("button", { type: "button", class: "chip", style: `--c: ${colorOf(zone)}` }, icon, zone.name);
          chip.addEventListener("click", () => this.moreInfo(zone.entity_id));
          elements.push(chip);
        }
        this.items.push({ zone, elements, chip: elements[2] });
      });
      this.sensor = draw("circle", { class: "sensor" }, draw("title", {}, "Sensor"));
      this.dots = this.targets.map(() => draw("g", { class: "target", hidden: "" }, draw("circle", { class: "halo" }), draw("circle", { class: "dot" })));
      this.map.append(this.sensor, ...labels, ...this.dots);
      if (this.config.list && this.items.length) card.append(make("div", { class: "list" }, ...this.items.map((i) => i.chip)));

      const points = [[0, 0], ...shown.flatMap((z) => z.points)];
      const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
      const margin = 0.04 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 100;
      this.box = [Math.min(...xs) - margin, Math.min(...ys) - margin, Math.max(...xs) + margin, Math.max(...ys) + margin];
      const [x1, y1, x2, y2] = this.box;
      this.map.setAttribute("viewBox", `${x1} ${y1} ${x2 - x1} ${y2 - y1}`);
      // As tall as the shape needs at the card's width, within reason
      this.map.style.aspectRatio = Math.max(0.8, Math.min(2.4, (x2 - x1) / (y2 - y1)));
      this.sizes.observe(this.map);
      this.fit();
    }

    // Labels and dots keep their size on the screen; --px is one pixel in mm
    fit() {
      const size = this.map?.getBoundingClientRect();
      if (!size?.width || !size.height) return;
      const [x1, y1, x2, y2] = this.box;
      const px = Math.max((x2 - x1) / size.width, (y2 - y1) / size.height);
      this.map.style.setProperty("--px", `${px}px`);
      this.map.querySelectorAll("text.badge").forEach((t) => t.setAttribute("y", 16 * px));
      this.sensor.setAttribute("r", 5 * px);
      this.map.querySelectorAll(".dot").forEach((c) => c.setAttribute("r", 7 * px));
      this.map.querySelectorAll(".halo").forEach((c) => c.setAttribute("r", 15 * px));
    }

    refresh(state) {
      if (!this.map) return;
      const { states } = this._hass;
      this.card.classList.toggle("stale", state.state === "unavailable");
      const people = this.targets.map((ids) => this.position(ids)).filter((p) => p && !this.isIgnored(p));
      const occupied = this.items.filter((item) => {
        const { zone, elements, chip } = item;
        const on = states[zone.entity_id]?.state === "on";
        const attributes = states[zone.entity_id]?.attributes || {};
        this.followClock(zone.entity_id, states[zone.entity_id]);
        item.clearsAt = on && attributes.clears_at ? Date.parse(attributes.clears_at) : null;
        item.reason = on ? reasonText(attributes, people.filter((p) => inside(p, zone.points)).length) : "";
        elements.forEach((e) => {
          e.classList.toggle("occupied", on);
          e.classList.toggle("waiting", item.clearsAt !== null);
        });
        const label = `${zone.name}: ${on ? `occupied, ${item.reason}` : "clear"}`;
        elements[0].setAttribute("aria-label", label);
        chip?.setAttribute("aria-label", label);
        return on;
      });
      this.explain(occupied);

      this.targets.forEach((ids, i) => {
        const point = this.position(ids);
        const dot = this.dots[i];
        dot.toggleAttribute("hidden", !point);
        if (!point) return;
        dot.style.transform = `translate(${point[0]}px, ${point[1]}px)`;
        dot.classList.toggle("ignored", this.isIgnored(point));
      });
    }

    // Where a target is, or null without one: it then reports nothing, or 0, 0 with older firmware
    position(ids) {
      const point = ids.map((id) => {
        const target = this._hass.states[id];
        return parseFloat(target?.state) * (MILLIMETRES[target?.attributes.unit_of_measurement] || 1);
      });
      return point.every(Number.isFinite) && (point[0] !== 0 || point[1] !== 0) ? point : null;
    }

    isIgnored(point) {
      return this.zones.some((z) => z.type === "exclusion" && inside(point, z.points));
    }

    // The clock of this device can differ from Home Assistant's: a change that
    // has just come in tells by how much
    followClock(id, state) {
      this.seen = this.seen || new Map();
      const before = this.seen.get(id);
      if (before && state && before !== state) this.clockOffset = Date.now() - Date.parse(state.last_updated);
      this.seen.set(id, state);
    }

    // One line for each occupied zone with the reason, and when it clears
    explain(occupied) {
      const key = JSON.stringify(occupied.map((i) => [i.zone.slot, i.reason, i.clearsAt !== null]));
      if (key !== this.now.dataset.key) {
        this.now.dataset.key = key;
        occupied.forEach((item) => (item.wait = make("span", { class: "wait", "aria-hidden": "true" })));
        this.now.replaceChildren(
          ...(occupied.length
            ? occupied.map((i) => make("div", { class: `why${i.clearsAt !== null ? " waiting" : ""}`, style: `--c: ${colorOf(i.zone)}` }, make("b", {}, i.zone.name), i.reason, i.wait))
            : ["Nobody"])
        );
      }
      this.waiting = occupied.filter((i) => i.clearsAt !== null);
      occupied.forEach((i) => i.clearsAt === null && this.badge(i, "● Occupied"));
      this.countDown();
      if (this.waiting.length && !this.timer) this.timer = setInterval(() => this.countDown(), 1000);
      if (!this.waiting.length && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    }

    countDown() {
      this.waiting.forEach((item) => {
        const left = Math.max(0, Math.ceil((item.clearsAt - Date.now() + (this.clockOffset || 0)) / 1000));
        const text = `Clears in ${duration(left)}`;
        if (item.wait.textContent !== text) item.wait.textContent = text;
        this.badge(item, text);
      });
    }

    badge({ elements }, text) {
      const badge = elements[1].querySelector(".badge");
      if (badge.textContent !== text) badge.textContent = text;
    }

    clickable(element, zone) {
      element.setAttribute("tabindex", "0");
      element.setAttribute("role", "button");
      element.addEventListener("click", () => this.moreInfo(zone.entity_id));
      element.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        this.moreInfo(zone.entity_id);
      });
    }

    moreInfo(entityId) {
      if (entityId) this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId } }));
    }
  }

  customElements.define(NAME, Ld2450ZonesCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: NAME,
    name: "LD2450 Zones",
    description: "Live map of a sensor's zones that shows which are occupied, and why",
    preview: true,
    documentationURL: "https://github.com/fixtse/ld2450-configurator#dashboard-card",
  });
})();
