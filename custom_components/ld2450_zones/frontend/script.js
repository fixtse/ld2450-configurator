document.addEventListener("DOMContentLoaded", () => {
  // ==========================
  // Toast Notification System
  // ==========================
  function showToast(message, type = "info", duration = 4000) {
    // Create toast container if it doesn't exist
    let toastContainer = document.getElementById("toast-container");
    if (!toastContainer) {
      toastContainer = document.createElement("div");
      toastContainer.id = "toast-container";
      toastContainer.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        z-index: 10000;
        display: flex;
        flex-direction: column;
        gap: 10px;
        pointer-events: none;
      `;
      document.body.appendChild(toastContainer);
    }

    // Create toast element
    const toast = document.createElement("div");
    toast.style.cssText = `
      background: ${getToastBackground(type)};
      color: white;
      padding: 12px 16px;
      border-radius: 8px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 14px;
      font-weight: 500;
      max-width: 400px;
      word-wrap: break-word;
      transform: translateX(100%);
      transition: transform 0.3s ease-out, opacity 0.3s ease-out;
      opacity: 0;
      pointer-events: auto;
      cursor: pointer;
      border-left: 4px solid ${getToastBorderColor(type)};
    `;

    // Add icon based on type
    const icon = getToastIcon(type);
    toast.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px;">
        <span style="font-size: 16px;">${icon}</span>
        <span class="toast-message"></span>
      </div>
    `;
    toast.querySelector(".toast-message").textContent = message;

    // Add to container
    toastContainer.appendChild(toast);

    // Animate in
    setTimeout(() => {
      toast.style.transform = "translateX(0)";
      toast.style.opacity = "1";
    }, 10);

    // Click to dismiss
    toast.addEventListener("click", () => {
      removeToast(toast);
    });

    // Auto remove after duration
    setTimeout(() => {
      removeToast(toast);
    }, duration);

    return toast;
  }

  function removeToast(toast) {
    if (toast && toast.parentNode) {
      toast.style.transform = "translateX(100%)";
      toast.style.opacity = "0";
      setTimeout(() => {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      }, 300);
    }
  }

  function getToastBackground(type) {
    switch (type) {
      case "success":
        return "linear-gradient(135deg, #10b981, #059669)";
      case "error":
        return "linear-gradient(135deg, #ef4444, #dc2626)";
      case "warning":
        return "linear-gradient(135deg, #f59e0b, #d97706)";
      case "info":
      default:
        return "linear-gradient(135deg, #3b82f6, #2563eb)";
    }
  }

  function getToastBorderColor(type) {
    switch (type) {
      case "success":
        return "#065f46";
      case "error":
        return "#991b1b";
      case "warning":
        return "#92400e";
      case "info":
      default:
        return "#1e40af";
    }
  }

  function getToastIcon(type) {
    switch (type) {
      case "success":
        return "✓";
      case "error":
        return "✕";
      case "warning":
        return "⚠";
      case "info":
      default:
        return "ℹ";
    }
  }

  // Canvas and context
  const canvas = document.getElementById("visualizationCanvas");
  const ctx = canvas.getContext("2d");

  // Variables for device selection
  const deviceSelect = document.getElementById("device-select");
  let selectedEntities = [];
  let settingsEntities = [];
  let targets = [];

  // ==========================
  //   === Live Data ===
  // ==========================
  // Set by panel.js: { hass, narrow, onUpdate, toggleMenu }
  const host = window.frameElement?.ldzHost || window.ldzHost;
  const command = (name, data = {}) => host.hass.callWS({ type: `ld2450_zones/${name}`, ...data });
  const callService = (service, data) => host.hass.callService(...service.split("."), data);
  // Home Assistant rejects with { code, message }, or with a number when the connection is down
  const errorText = (error) => error?.message || "Home Assistant is not reachable";

  // Follows the selected entities. Home Assistant's own page keeps the connection
  // and restores it after a drop.
  class LiveConnection {
    constructor() {
      this.entityIds = [];
      this.states = new Map();
      this.lastData = Date.now(); // last moment the states were known to be current
      host.onUpdate(() => this.update());
      setInterval(() => this.check(), 1000);
    }

    watch(entityIds) {
      this.entityIds = entityIds;
      this.states.clear();
      this.lastData = Date.now();
      this.update();
    }

    update() {
      let changed = false;
      this.entityIds.forEach((id) => {
        const state = host.hass.states[id];
        // Unchanged entities keep the same object
        if (!state || this.states.get(id)?.source === state) return;
        this.states.set(id, { entity_id: id, state: state.state, attributes: state.attributes, source: state });
        changed = true;
      });
      if (!changed || this.updateScheduled) return;
      this.updateScheduled = true;
      setTimeout(() => {
        this.updateScheduled = false;
        processEntityStates([...this.states.values()]);
      }, 50);
    }

    check() {
      if (host.hass.connected !== false) this.lastData = Date.now();
      if (this.entityIds.length && !document.hidden) setDataStale(Date.now() - this.lastData > 15000);
    }
  }

  const liveConnection = new LiveConnection();

  // Only a long outage is worth telling: the positions on the map are then old.
  let dataStale = false;
  function setDataStale(stale) {
    if (stale === dataStale) return;
    dataStale = stale;
    if (stale) targets = [];
    renderToolbar();
    drawVisualization();
  }

  function processEntityStates(entityStates) {
    const value = (suffix) => entityStates.find((e) => e.entity_id.endsWith(suffix));
    updateDetectionGeometry(entityStates);
    targets = [1, 2, 3].map((number) => {
      const field = (name) => value(`target_${number}_${name}`);
      const [x, y] = [getEntityStateMM(field("x")), getEntityStateMM(field("y"))];
      return {
        number,
        active: x !== 0 || y !== 0, // no target reports 0, 0
        x,
        y,
        speed: getEntityStateMM(field("speed")),
      };
    });
    // Someone disappeared: get the time their zone clears
    const people = targets.filter((t) => t.active).length;
    if (people < peopleSeen) setTimeout(loadPolygonZones, 400);
    peopleSeen = people;
    if (calibration && calibration.recording) recordCalibration();
    if (calibration && calibration.guide && calibration.guide.running) recordGuide();
    if (isPersistenceEnabled) {
      targets
        .filter((t) => t.active)
        .forEach(({ x, y }) => persistentDots.push({ x, y }));
      persistentDots.splice(0, persistentDots.length - 1000);
    }
    drawVisualization();
  }

  let peopleSeen = 0;
  let installationAngle = 0;
  let detectionRange = 6000;

  // ==========================
  //   === Persistence State ===
  // ==========================
  let isPersistenceEnabled = false; // Flag to toggle persistence
  let persistentDots = []; // Array to store persistent dots

  const persistenceButton = document.getElementById("persistenceToggleButton");

  // Event listener to toggle persistence
  persistenceButton.addEventListener("click", () => {
    isPersistenceEnabled = !isPersistenceEnabled;
    persistenceButton.setAttribute("aria-pressed", isPersistenceEnabled);

    persistentDots = [];
    drawVisualization();
  });

  // The map is drawn in CSS pixels. `view` is the visible area: its top-left
  // corner in mm and the zoom in pixels per mm.
  const canvasSize = { width: 960, height: 600 };
  const view = { x0: -6000, y0: 0, k: 0.08 };
  // "fit": the zones, "full": the sensor's range, null: zoomed or moved by the user, kept on resize
  let viewMode = "fit";

  function scaleX(value) {
    return (value - view.x0) * view.k;
  }

  function unscaleX(value) {
    return value / view.k + view.x0;
  }

  function scaleY(value) {
    return (value - view.y0) * view.k;
  }

  function unscaleY(value) {
    return value / view.k + view.y0;
  }

  // Zoom around a point given in canvas pixels
  function zoomView(factor, px, py) {
    const [x, y] = [unscaleX(px), unscaleY(py)];
    view.k = Math.max(0.02, Math.min(1, view.k * factor));
    view.x0 = x - px / view.k;
    view.y0 = y - py / view.k;
    setViewMode(null);
    drawVisualization();
  }

  // One button for both views: it offers the one that is not shown
  const hasZones = () => radarZones !== null || polygonZones.some((z) => z.points.length >= 3);
  const nextView = () => (hasZones() && viewMode !== "fit" ? "fit" : "full");
  function setViewMode(mode) {
    viewMode = mode;
    updateViewToggle();
  }

  function updateViewToggle() {
    const button = document.getElementById("view-toggle");
    const next = nextView();
    if (button.dataset.next === next) return;
    button.dataset.next = next;
    button.title = next === "fit" ? "Fit zones" : "Show full range";
    button.setAttribute("aria-label", button.title);
  }

  // Show the zones and the sensor, or the sensor's full range
  function fitView(full = false) {
    const points = [...polygonZones, ...(radarZones ? radarZones.zones : [])].flatMap((z) => z.points);
    if (polyEdit) points.push(...polyEdit.points);
    points.push([0, 0]);
    if (full || points.length < 4) {
      for (let a = -60; a <= 60; a += 10) {
        const angle = ((a - installationAngle) * Math.PI) / 180;
        points.push([-Math.sin(angle) * detectionRange, Math.cos(angle) * detectionRange]);
      }
    }
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pad = Math.min(64, canvasSize.width / 10); // leaves room for labels and the view buttons
    view.k = Math.min(
      0.5,
      Math.max(100, canvasSize.width - 2 * pad) / Math.max(500, x2 - x1),
      Math.max(100, canvasSize.height - 2 * pad) / Math.max(500, y2 - y1)
    );
    view.x0 = (x1 + x2) / 2 - canvasSize.width / 2 / view.k;
    view.y0 = (y1 + y2) / 2 - canvasSize.height / 2 / view.k;
    setViewMode(full ? "full" : "fit");
    drawVisualization();
  }

  /// Returns the entity's state converted from whatever unit is configured in the UI converted to millimeters
  function getEntityStateMM(entity) {
    const state = entity ? parseFloat(entity.state) || 0 : 0;
    let result = state;

    // Check if entity and attributes exist before accessing unit_of_measurement
    if (!entity || !entity.attributes || !entity.attributes.unit_of_measurement) {
      return Math.round(result);
    }

    // cm, in, ft, km, m, mi, nmi, yd are supported in home assistant
    switch (entity.attributes.unit_of_measurement) {
      case "mm":
        break; // Avoid checking every unit for the most common case
      case "in":
        result = state * 25.4; // Convert inches to millimeters
        break;
      case "ft":
        result = state * 304.8; // Convert feet to millimeters
        break;
      case "km":
        result = state * 1000000; // Convert kilometers to millimeters
        break;
      case "m":
        result = state * 1000; // Convert meters to millimeters
        break;
      case "mi":
        result = state * 1.609e6; // Convert miles to millimeters
        break;
      case "nmi":
        result = state * 1.852e6; // Convert nautical miles to millimeters
        break;
      case "yd":
        result = state * 914.4; // Convert yards to millimeters
        break;
    }
    return Math.round(result);
  }

  function drawVisualization() {
    ctx.clearRect(0, 0, canvasSize.width, canvasSize.height);
    drawGrid();
    drawRadarBackground();
    drawPolygonZones();
    if (calibration) drawCalibration();
    if (isPersistenceEnabled) drawPersistentDots();
    drawSensor();
    targets.forEach((target) => target.active && drawTarget(target));
    updateZoneOccupancy();
    updateViewToggle();
    renderDetections();
  }

  function drawRadarBackground() {
    const centerX = scaleX(0);
    const centerY = scaleY(0);
    const halfDetectionAngle = 60;
    const startAngleRadians = ((-halfDetectionAngle - shownAngle()) / 180) * Math.PI;
    const endAngleRadians = ((halfDetectionAngle - shownAngle()) / 180) * Math.PI;

    const startAngle = Math.PI / 2 + startAngleRadians;
    const endAngle = Math.PI / 2 + endAngleRadians;

    const radius = scaleY(detectionRange) - scaleY(0);

    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.arc(centerX, centerY, radius, startAngle, endAngle, false);
    ctx.closePath();

    ctx.fillStyle = "rgba(168, 216, 234, 0.15)";
    ctx.fill();

    ctx.strokeStyle = "rgba(168, 216, 234, 0.5)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawSensor() {
    ctx.beginPath();
    ctx.arc(scaleX(0), scaleY(0), 6, 0, 2 * Math.PI);
    ctx.fillStyle = "#a8d8ea";
    ctx.fill();
    drawLabel("Sensor", scaleX(0), scaleY(0) - 16, "#a8d8ea", 11);
  }

  function drawTarget(target) {
    const [tx, ty] = previewPoint([target.x, target.y]);
    const x = scaleX(tx);
    const y = scaleY(ty);
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, 2 * Math.PI);
    const excluded = isTargetExcluded(target);
    ctx.fillStyle = excluded ? "rgba(150, 160, 185, 0.2)" : "rgba(255, 82, 82, 0.25)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, 2 * Math.PI);
    ctx.fillStyle = excluded ? "#77819c" : "#ff5252";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = "700 11px Ubuntu, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.fillText(target.number, x, y + 0.5);
  }

  // ==========================
  //   === Persistent Dots ===
  // ==========================
  function drawPersistentDots() {
    ctx.fillStyle = "rgba(255, 138, 128, 0.6)";
    persistentDots.forEach((dot) => {
      if (dot.x === 0 && dot.y === 0) return;
      ctx.beginPath();
      const [x, y] = previewPoint([dot.x, dot.y]);
      ctx.arc(scaleX(x), scaleY(y), 2.5, 0, 2 * Math.PI);
      ctx.fill();
    });
  }

  // One line per metre, labelled along the left and bottom edges
  function drawGrid() {
    const { width, height } = canvasSize;
    ctx.lineWidth = 1;
    ctx.font = "11px Ubuntu, sans-serif";
    ctx.textBaseline = "alphabetic";
    const line = (v, vertical) => {
      const p = Math.round(vertical ? scaleX(v) : scaleY(v)) + 0.5;
      ctx.strokeStyle = v === 0 ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.08)";
      ctx.beginPath();
      ctx.moveTo(vertical ? p : 0, vertical ? 0 : p);
      ctx.lineTo(vertical ? p : width, vertical ? height : p);
      ctx.stroke();
      ctx.fillStyle = "rgba(213, 220, 238, 0.6)";
      ctx.textAlign = "left";
      if (vertical) ctx.fillText(`${v / 1000} m`, p + 4, height - 6);
      else if (p < height - 24) ctx.fillText(`${v / 1000} m`, 6, p - 4);
    };
    for (let x = Math.ceil(unscaleX(0) / 1000) * 1000; x <= unscaleX(width); x += 1000) line(x, true);
    for (let y = Math.ceil(unscaleY(0) / 1000) * 1000; y <= unscaleY(height); y += 1000) line(y, false);
  }

  function getMousePos(evt) {
    const rect = canvas.getBoundingClientRect();
    return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
  }

  // Match the canvas to its container, at the screen's real resolution
  function updateCanvasSize() {
    const container = document.getElementById("map");
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const ratio = window.devicePixelRatio || 1;
    const resized = width !== canvasSize.width || height !== canvasSize.height;
    Object.assign(canvasSize, { width, height });
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (resized && viewMode && !polyEdit && !calibration) fitView(viewMode === "full");
    else drawVisualization();
  }

  // ==========================
  //   === Fetch Entity State ===
  // ==========================
  async function fetchEntityState(entityId) {
    if (!entityId) {
      console.error("Attempted to fetch entity with undefined ID.");
      return null;
    }

    return host.hass.states[entityId] || null;
  }

  // ==========================
  //   === Device Dropdown ===
  // ==========================
  // Populate device selection drop-down
  async function fetchDevices() {
    for (let delay = 500; ; delay = Math.min(delay * 2, 5000)) {
      try {
        await populateDeviceDropdown(await command("devices"));
        return;
      } catch (error) {
        console.debug("Could not load the sensors, will retry:", error);
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  async function populateDeviceDropdown(devices) {
    const deviceSelect = document.getElementById("device-select");
    deviceSelect.innerHTML = '<option value="" disabled selected>Select a device</option>';

    devices.forEach((device) => {
      const option = document.createElement("option");
      option.value = device.id;
      option.textContent = device.name;
      deviceSelect.appendChild(option);
    });

    // Auto-select the first device if available
    if (devices.length > 0) {
      const firstDevice = devices[0];
      deviceSelect.value = firstDevice.id;

      // Trigger the device selection to establish connection
      await populateEntityDropdown(firstDevice.id);
      targets = [];
      persistentDots = []; // Clear persistent dots when a new device is selected
      drawVisualization();
    }
  }

  // ==========================
  //   === Entity Dropdown ===
  // ==========================
  // Populate entity selection drop-down based on selected device
  async function populateEntityDropdown(deviceId) {
    const entities = Object.values(host.hass.entities)
      .filter((e) => e.device_id === deviceId)
      .map((e) => e.entity_id);
    const named = (entityId) => ({ id: entityId, name: entityId });
    selectedEntities = filterRequiredEntities(entities).map(named);
    settingsEntities = filterSettingsEntities(entities).map(named);
    if (selectedEntities.length === 0) {
      showToast("No relevant entities found for this device.", "warning");
      return;
    }
    // Show settings button if settings entities are available
    updateSettingsButtonVisibility();
    liveConnection.watch(selectedEntities.map((e) => e.id));
    loadPolygonZones();
  }

  // Function to filter required entities based on naming conventions
  function filterRequiredEntities(entities) {
    const requiredSuffixes = [
      "target_1_x",
      "target_1_y",
      "target_1_speed",
      "target_2_x",
      "target_2_y",
      "target_2_speed",
      "target_3_x",
      "target_3_y",
      "target_3_speed",

      // Configured Values
      "max_distance",
      "installation_angle",
      "upside_down_mounting",
    ];

    return entities.filter((entityId) => {
      return requiredSuffixes.some((suffix) => entityId.endsWith(suffix));
    });
  }

  // Function to filter settings entities for device configuration
  function filterSettingsEntities(entities) {
    const settingsSuffixes = [
      // Basic Device Configuration
      "inverse_mounting",
      "upside_down_mounting", // Alternative naming
      "inverted_mounting", // Alternative naming
      "aggressive_target_clearing",

      // Timing & Detection Settings
      "off_delay",
      "timeout",
      "zone_1_off_delay",
      "zone_2_off_delay",
      "zone_3_off_delay",
      "aggressive_timeout",

      // Range & Distance Settings
      "max_distance",
      "installation_angle",

      // Sensor Calibration
      "illuminance_offset_ui",
      "illuminance_offset",
      "temperature_offset",
      "humidity_offset",
      "pressure_offset",

      // LED Controls
      "on_board_led",
      "status_led",

      // Additional Settings and Controls
      "bluetooth",
      "multi_target_tracking",
      "reboot_sensor",
      "ld2450_factory_reset",
      "ld2450_restart",
    ];

    const filtered = entities.filter((entityId) => {
      return settingsSuffixes.some((suffix) => entityId.endsWith(suffix));
    });

    return filtered;
  }

  // ==========================
  // === Settings Management ===
  // ==========================

  // Update settings button visibility based on available settings entities
  function updateSettingsButtonVisibility() {
    const settingsButton = document.getElementById("settings-button");
    if (settingsEntities.length > 0) {
      settingsButton.style.display = "flex";
    } else {
      settingsButton.style.display = "none";
    }
  }

  // Settings entity descriptions and labels
  const settingsConfig = {
    // Basic Device Configuration
    inverse_mounting: {
      label: "Upside Down Mounting",
      description:
        "Enable if the sensor is physically mounted upside down. The sensor firmware will automatically correct coordinate calculations.",
      type: "switch",
      category: "Detection Area",
      order: 1,
    },
    upside_down_mounting: {
      label: "Upside Down Mounting",
      description:
        "Enable if the sensor is physically mounted upside down. The sensor firmware will automatically correct coordinate calculations.",
      type: "switch",
      category: "Detection Area",
      order: 1,
    },
    inverted_mounting: {
      label: "Upside Down Mounting",
      description:
        "Enable if the sensor is physically mounted upside down. The sensor firmware will automatically correct coordinate calculations.",
      type: "switch",
      category: "Detection Area",
      order: 1,
    },
    aggressive_target_clearing: {
      label: "Stale Target Reset",
      description: "Automatically clear targets that haven't updated recently",
      type: "switch",
      category: "Basic Configuration",
      order: 4,
    },
    multi_target_tracking: {
      label: "Multi-Target Tracking",
      description: "Enable tracking of multiple targets simultaneously",
      type: "switch",
      category: "Basic Configuration",
      order: 5,
    },
    bluetooth: {
      label: "Bluetooth",
      description: "Enable or disable Bluetooth functionality on the device",
      type: "switch",
      category: "Basic Configuration",
      order: 6,
    },

    // Timing & Detection Settings
    off_delay: {
      label: "Global Off Delay",
      description: "Global delay before marking occupancy as off (0-300 seconds)",
      type: "number",
      category: "Detection Timing",
      min: 0,
      max: 300,
      step: 1,
      unit: "s",
      order: 1,
    },
    timeout: {
      label: "Occupancy Off Delay",
      description: "Delay before marking occupancy as off (0-300 seconds)",
      type: "number",
      category: "Detection Timing",
      min: 0,
      max: 300,
      step: 1,
      unit: "s",
      order: 2,
    },
    zone_1_off_delay: {
      label: "Zone 1 Off Delay",
      description: "Delay before Zone 1 occupancy turns off (0-300 seconds)",
      type: "number",
      category: "Detection Timing",
      min: 0,
      max: 300,
      step: 1,
      unit: "s",
      order: 3,
    },
    zone_2_off_delay: {
      label: "Zone 2 Off Delay",
      description: "Delay before Zone 2 occupancy turns off (0-300 seconds)",
      type: "number",
      category: "Detection Timing",
      min: 0,
      max: 300,
      step: 1,
      unit: "s",
      order: 4,
    },
    zone_3_off_delay: {
      label: "Zone 3 Off Delay",
      description: "Delay before Zone 3 occupancy turns off (0-300 seconds)",
      type: "number",
      category: "Detection Timing",
      min: 0,
      max: 300,
      step: 1,
      unit: "s",
      order: 5,
    },
    aggressive_timeout: {
      label: "Aggressive Timeout",
      description: "Timeout for aggressive target clearing (1-10 seconds)",
      type: "number",
      category: "Detection Timing",
      min: 1,
      max: 10,
      step: 1,
      unit: "s",
      order: 7,
    },

    // Detection Area Settings
    max_distance: {
      label: "Max Detection Distance",
      description: "Maximum detection range of the sensor (0-600 centimeters)",
      type: "number",
      category: "Detection Area",
      min: 0,
      max: 600,
      step: 10,
      unit: "cm",
      order: 2,
    },
    installation_angle: {
      label: "Installation Angle",
      description: "Mounting angle of the sensor (-45° to +45°)",
      type: "number",
      category: "Detection Area",
      min: -45,
      max: 45,
      step: 1,
      unit: "°",
      order: 3,
    },

    // Sensor Calibration
    illuminance_offset_ui: {
      label: "Illuminance Offset",
      description: "Offset value for illuminance sensor readings (0 to +100 lux)",
      type: "number",
      category: "Sensor Calibration",
      min: 0,
      max: 100,
      step: 5,
      unit: "lx",
      order: 1,
    },
    illuminance_offset: {
      label: "Illuminance Offset (Alt)",
      description: "Alternative illuminance sensor offset (0 to +100 lux)",
      type: "number",
      category: "Sensor Calibration",
      min: 0,
      max: 100,
      step: 5,
      unit: "lx",
      order: 2,
    },
    temperature_offset: {
      label: "Temperature Offset",
      description: "Offset value for temperature sensor readings (-50 to 0°C)",
      type: "number",
      category: "Sensor Calibration",
      min: -50,
      max: 0,
      step: 0.1,
      unit: "°C",
      order: 3,
    },
    humidity_offset: {
      label: "Humidity Offset",
      description: "Offset value for humidity sensor readings (0 to +50%)",
      type: "number",
      category: "Sensor Calibration",
      min: 0,
      max: 50,
      step: 1,
      unit: "%",
      order: 4,
    },
    pressure_offset: {
      label: "Pressure Offset",
      description: "Offset value for pressure sensor readings (-50 to 0 hPa)",
      type: "number",
      category: "Sensor Calibration",
      min: -50,
      max: 0,
      step: 1,
      unit: "hPa",
      order: 5,
    },

    // LED & Display Controls
    on_board_led: {
      label: "ESP32 LED",
      description: "Control the onboard ESP32 status LED",
      type: "light",
      category: "LED Controls",
      order: 1,
    },
    status_led: {
      label: "Status LED",
      description: "Control the device status LED",
      type: "light",
      category: "LED Controls",
      order: 2,
    },

    // Device Control Buttons
    reboot_sensor: {
      label: "Reboot Sensor",
      description: "Restart the ESPHome Device",
      type: "button",
      category: "Device Control",
      buttonText: "Reboot",
      order: 1,
    },
    ld2450_restart: {
      label: "Restart LD2450",
      description: "Restart the LD2450 Sensor",
      type: "button",
      category: "Device Control",
      buttonText: "Restart",
      order: 2,
    },
    ld2450_factory_reset: {
      label: "Factory Reset",
      description: "Reset the LD2450 sensor to factory defaults",
      type: "button",
      category: "Device Control",
      buttonText: "Factory Reset",
      order: 3,
    },
  };

  // Store original values for cancel
  let originalSettingsValues = {};

  // ==========================
  // === Confirmation Modal ===
  // ==========================

  // Custom confirmation modal to replace browser confirm()
  function showConfirmationModal(message, title = "Confirm Action") {
    return new Promise((resolve) => {
      const modal = document.getElementById("confirmation-modal");
      const titleElement = document.getElementById("confirmation-title");
      const messageElement = document.getElementById("confirmation-message");
      const confirmButton = document.getElementById("confirmation-confirm");
      const cancelButton = document.getElementById("confirmation-cancel");
      const closeButton = document.getElementById("confirmation-close");

      // Set content
      titleElement.textContent = title;
      messageElement.textContent = message;

      // Show modal
      modal.style.display = "flex";

      // Handle confirm
      const handleConfirm = () => {
        modal.style.display = "none";
        cleanup();
        resolve(true);
      };

      // Handle cancel
      const handleCancel = () => {
        modal.style.display = "none";
        cleanup();
        resolve(false);
      };

      // Cleanup event listeners
      const cleanup = () => {
        confirmButton.removeEventListener("click", handleConfirm);
        cancelButton.removeEventListener("click", handleCancel);
        closeButton.removeEventListener("click", handleCancel);
        modal.removeEventListener("click", handleModalClick);
      };

      // Click outside to close
      const handleModalClick = (e) => {
        if (e.target === modal) {
          handleCancel();
        }
      };

      // Add event listeners
      confirmButton.addEventListener("click", handleConfirm);
      cancelButton.addEventListener("click", handleCancel);
      closeButton.addEventListener("click", handleCancel);
      modal.addEventListener("click", handleModalClick);
    });
  }

  // Custom prompt modal to replace browser prompt()
  function showPromptModal(message, title = "Enter Value", defaultValue = "", placeholder = "") {
    return new Promise((resolve) => {
      const modal = document.getElementById("prompt-modal");
      const titleElement = document.getElementById("prompt-title");
      const messageElement = document.getElementById("prompt-message");
      const inputElement = document.getElementById("prompt-input");
      const confirmButton = document.getElementById("prompt-confirm");
      const cancelButton = document.getElementById("prompt-cancel");
      const closeButton = document.getElementById("prompt-close");

      // Set content
      titleElement.textContent = title;
      messageElement.textContent = message;
      inputElement.value = defaultValue;
      inputElement.placeholder = placeholder;

      // Show modal
      modal.style.display = "flex";

      // Focus the input and select all text
      setTimeout(() => {
        inputElement.focus();
        if (defaultValue) {
          inputElement.select();
        }
      }, 100);

      // Handle confirm
      const handleConfirm = () => {
        const value = inputElement.value.trim();
        modal.style.display = "none";
        cleanup();
        resolve(value || null);
      };

      // Handle cancel
      const handleCancel = () => {
        modal.style.display = "none";
        cleanup();
        resolve(null);
      };

      // Handle Enter key in input
      const handleKeyPress = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          handleConfirm();
        } else if (e.key === "Escape") {
          e.preventDefault();
          handleCancel();
        }
      };

      // Cleanup event listeners
      const cleanup = () => {
        confirmButton.removeEventListener("click", handleConfirm);
        cancelButton.removeEventListener("click", handleCancel);
        closeButton.removeEventListener("click", handleCancel);
        inputElement.removeEventListener("keydown", handleKeyPress);
        modal.removeEventListener("click", handleModalClick);
      };

      // Click outside to close
      const handleModalClick = (e) => {
        if (e.target === modal) {
          handleCancel();
        }
      };

      // Add event listeners
      confirmButton.addEventListener("click", handleConfirm);
      cancelButton.addEventListener("click", handleCancel);
      closeButton.addEventListener("click", handleCancel);
      inputElement.addEventListener("keydown", handleKeyPress);
      modal.addEventListener("click", handleModalClick);
    });
  }

  // Open settings modal
  function openSettingsModal() {
    const modal = document.getElementById("settings-modal");

    // Fetch current entity states and populate modal
    populateSettingsModal();

    // Show modal
    modal.style.display = "flex";

    // Click outside to close
    modal.addEventListener("click", (e) => {
      if (e.target === modal) {
        closeSettingsModal();
      }
    });
  }

  // Close settings modal
  function closeSettingsModal() {
    const modal = document.getElementById("settings-modal");
    modal.style.display = "none";
  }

  // Populate settings modal with current entity states
  async function populateSettingsModal() {
    const sectionsContainer = document.getElementById("settings-sections");
    sectionsContainer.innerHTML = "";

    // Store values
    originalSettingsValues = {};

    try {
      // Fetch current states for all settings entities
      const entityStates = await Promise.all(settingsEntities.map((entity) => fetchEntityState(entity.id)));

      // Group entities by category
      const categories = {};

      settingsEntities.forEach((entity, index) => {
        const entityState = entityStates[index];
        if (!entityState) return;

        // Extract entity for lookup
        const suffix = entity.id.split(".").pop().split("_").slice(-2).join("_");
        const fullSuffix = entity.id.split(".").pop();

        let config = settingsConfig[suffix] || settingsConfig[fullSuffix];

        if (!config) {
          for (const [key, value] of Object.entries(settingsConfig)) {
            if (entity.id.endsWith(key)) {
              config = value;
              break;
            }
          }
        }

        if (!config) {
          // Default config for unknown entities
          const domain = entity.id.split(".")[0];
          let defaultType = "number";

          if (domain === "switch") {
            defaultType = "switch";
          } else if (domain === "light") {
            defaultType = "light";
          } else if (entityState.attributes?.device_class === "switch") {
            defaultType = "switch";
          }

          config = {
            label: entity.id
              .split(".")
              .pop()
              .replace(/_/g, " ")
              .replace(/\b\w/g, (l) => l.toUpperCase()),
            description: `Control ${entity.id.split(".").pop()}`,
            type: defaultType,
            category: "Other Settings",
          };
        }

        const category = config.category;
        if (!categories[category]) {
          categories[category] = [];
        }

        categories[category].push({
          entity,
          entityState,
          config,
        });

        // Store original value for cancel functionality
        originalSettingsValues[entity.id] = entityState.state;
      });

      // Define category order for sorting
      const categoryOrder = {
        "Detection Area": 1,
        "Basic Configuration": 2,
        "Detection Timing": 3,
        "Range Settings": 4,
        "Sensor Calibration": 5,
        "Movement Sensitivity": 6,
        "Still Sensitivity": 7,
        "LED Controls": 8,
        "Other Settings": 99,
      };

      // Sort categories by priority then create sections
      const sortedCategories = Object.entries(categories).sort(([a], [b]) => {
        const orderA = categoryOrder[a] || 50;
        const orderB = categoryOrder[b] || 50;
        return orderA - orderB;
      });

      sortedCategories.forEach(([categoryName, entities]) => {
        // Sort entities within each category by their order
        entities.sort((a, b) => {
          const orderA = a.config.order || 999;
          const orderB = b.config.order || 999;
          return orderA - orderB;
        });

        const section = createSettingsSection(categoryName, entities);
        sectionsContainer.appendChild(section);
      });
    } catch (error) {
      console.error("Error fetching settings entities:", error);
      sectionsContainer.innerHTML = "<p>Error loading settings. Please try again.</p>";
    }
  }

  // Create a settings section
  function createSettingsSection(categoryName, entities) {
    const section = document.createElement("div");
    section.className = "settings-section";

    const title = document.createElement("div");
    title.className = "settings-section-title";
    title.textContent = categoryName;
    section.appendChild(title);

    entities.forEach(({ entity, entityState, config }) => {
      const item = createSettingsItem(entity, entityState, config);
      section.appendChild(item);
    });

    return section;
  }

  // Create individual settings item
  function createSettingsItem(entity, entityState, config) {
    const item = document.createElement("div");
    item.className = "settings-item";

    const info = document.createElement("div");
    info.className = "settings-item-info";

    const label = document.createElement("div");
    label.className = "settings-item-label";
    label.textContent = config.label;
    info.appendChild(label);

    const description = document.createElement("div");
    description.className = "settings-item-description";
    description.textContent = config.description;
    info.appendChild(description);

    const control = document.createElement("div");
    control.className = "settings-item-control";

    if (config.type === "switch" || config.type === "light") {
      const toggleWrapper = document.createElement("label");
      toggleWrapper.className = "toggle-switch";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = entityState.state === "on";
      checkbox.dataset.entityId = entity.id;
      checkbox.dataset.type = config.type;

      const slider = document.createElement("span");
      slider.className = "toggle-slider";

      toggleWrapper.appendChild(checkbox);
      toggleWrapper.appendChild(slider);
      control.appendChild(toggleWrapper);
    } else if (config.type === "number") {
      const numberContainer = document.createElement("div");
      numberContainer.className = "settings-number-container";
      numberContainer.style.display = "flex";
      numberContainer.style.alignItems = "center";
      numberContainer.style.gap = "var(--space-sm)";

      const input = document.createElement("input");
      input.type = "number";
      input.className = "settings-number-input";
      input.value = parseFloat(entityState.state) || 0;
      input.min = config.min || 0;
      input.max = config.max || 100;
      input.step = config.step || 1;
      input.dataset.entityId = entity.id;
      input.dataset.type = "number";

      // Add validation event listeners
      const validateInput = () => {
        const value = parseFloat(input.value);
        const min = parseFloat(input.min);
        const max = parseFloat(input.max);

        if (isNaN(value) || value < min || value > max) {
          input.classList.add("invalid");
          input.title = `Value must be between ${min} and ${max}`;
        } else {
          input.classList.remove("invalid");
          input.title = "";
        }
      };

      input.addEventListener("input", validateInput);
      input.addEventListener("blur", validateInput);

      // Initial validation
      setTimeout(validateInput, 0);

      numberContainer.appendChild(input);

      // Add unit before reset button if it exists
      if (config.unit) {
        const unit = document.createElement("span");
        unit.textContent = config.unit;
        unit.style.marginLeft = "var(--space-sm)";
        unit.style.color = "var(--text-secondary)";
        unit.style.fontSize = "var(--font-size-sm)";
        numberContainer.appendChild(unit);
      }

      // Add reset button
      const resetButton = document.createElement("button");
      resetButton.className = "settings-reset-button";
      resetButton.textContent = "↺";
      resetButton.title = `Reset to 0`;
      resetButton.style.cssText = `
        padding: 4px 8px;
        border: 1px solid var(--border-color);
        border-radius: var(--radius-sm);
        background-color: var(--surface-color);
        color: var(--text-secondary);
        font-size: 14px;
        cursor: pointer;
        transition: all 0.2s ease;
        min-width: auto;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
      `;

      resetButton.addEventListener("click", () => {
        input.value = 0;
        validateInput();
        // Trigger input event to ensure any change handlers are called
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });

      resetButton.addEventListener("mouseenter", () => {
        resetButton.style.backgroundColor = "var(--surface-hover)";
        resetButton.style.color = "var(--text-primary)";
      });

      resetButton.addEventListener("mouseleave", () => {
        resetButton.style.backgroundColor = "var(--surface-color)";
        resetButton.style.color = "var(--text-secondary)";
      });

      numberContainer.appendChild(resetButton);

      control.appendChild(numberContainer);
    } else if (config.type === "button") {
      const button = document.createElement("button");
      button.className = "settings-button";
      button.textContent = config.buttonText || "Execute";
      button.dataset.entityId = entity.id;
      button.dataset.type = "button";

      button.addEventListener("click", async () => {
        button.disabled = true;
        button.textContent = "Executing...";

        try {
          await callService("button.press", { entity_id: entity.id });
          showToast(`${config.label} executed successfully`, "success");
        } catch (error) {
          showToast(`Failed to execute ${config.label}: ${errorText(error)}`, "error");
        } finally {
          button.disabled = false;
          button.textContent = config.buttonText || "Execute";
        }
      });

      control.appendChild(button);
    }

    item.appendChild(info);
    item.appendChild(control);

    return item;
  }

  // Save settings
  async function saveSettings() {
    const modal = document.getElementById("settings-modal");
    const inputs = modal.querySelectorAll("input[data-entity-id]");

    // Validate all inputs
    let hasValidationErrors = false;
    const invalidInputs = [];

    inputs.forEach((input) => {
      if (input.dataset.type === "number") {
        const value = parseFloat(input.value);
        const min = parseFloat(input.min);
        const max = parseFloat(input.max);

        if (isNaN(value) || value < min || value > max) {
          input.classList.add("invalid");
          hasValidationErrors = true;
          invalidInputs.push({
            input,
            entityId: input.dataset.entityId,
            value,
            min,
            max,
          });
        } else {
          input.classList.remove("invalid");
        }
      }
    });

    // show a message on validation errors and don't save
    if (hasValidationErrors) {
      const errorMessages = invalidInputs
        .map(({ input, value, min, max }) => {
          const label = input.closest(".settings-item").querySelector(".settings-item-label").textContent;
          return `• ${label}: ${isNaN(value) ? "Invalid number" : `Must be between ${min} and ${max}`}`;
        })
        .join("\n");

      showToast(`Please fix the following validation errors before saving:\n\n${errorMessages}`, "error", 8000);
      return;
    }

    const saveButton = document.getElementById("settings-save");
    const originalText = saveButton.textContent;
    saveButton.textContent = "Saving...";
    saveButton.disabled = true;

    try {
      const promises = [];

      inputs.forEach((input) => {
        const entityId = input.dataset.entityId;
        const type = input.dataset.type;

        if (type === "switch") {
          const isChecked = input.checked;
          const currentState = originalSettingsValues[entityId];

          if ((isChecked && currentState !== "on") || (!isChecked && currentState !== "off")) {
            promises.push(callService(`switch.turn_${isChecked ? "on" : "off"}`, { entity_id: entityId }));
          }
        } else if (type === "light") {
          const isChecked = input.checked;
          const currentState = originalSettingsValues[entityId];

          if ((isChecked && currentState !== "on") || (!isChecked && currentState !== "off")) {
            promises.push(callService(`light.turn_${isChecked ? "on" : "off"}`, { entity_id: entityId }));
          }
        } else if (type === "number") {
          const value = parseFloat(input.value);
          const currentValue = parseFloat(originalSettingsValues[entityId]);

          if (value !== currentValue) {
            promises.push(callService("number.set_value", { entity_id: entityId, value }));
          }
        }
      });

      if (promises.length > 0) {
        await Promise.all(promises);
        console.log("Settings saved successfully");
      }

      closeSettingsModal();
    } catch (error) {
      console.error("Error saving settings:", error);
      showToast("Failed to save settings. Please try again.", "error");
    } finally {
      saveButton.textContent = originalText;
      saveButton.disabled = false;
    }
  }

  // Function to cancel settings changes
  function cancelSettings() {
    closeSettingsModal();
  }

  // Setup settings button event listener
  function setupSettingsModal() {
    const settingsButton = document.getElementById("settings-button");
    const settingsClose = document.getElementById("settings-close");
    const settingsSave = document.getElementById("settings-save");
    const settingsCancel = document.getElementById("settings-cancel");

    settingsButton.addEventListener("click", openSettingsModal);
    settingsClose.addEventListener("click", closeSettingsModal);
    settingsSave.addEventListener("click", saveSettings);
    settingsCancel.addEventListener("click", cancelSettings);

    // Handle ESC key
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const modal = document.getElementById("settings-modal");
        if (modal.style.display === "flex") {
          closeSettingsModal();
        }
      }
    });
  }

  // ==========================
  // === Handle Device Selection ===
  // ==========================
  // Handle device selection change
  function handleDeviceSelection() {
    deviceSelect.addEventListener("change", async (event) => {
      const selectedDeviceId = event.target.value;
      if (selectedDeviceId) {
        await populateEntityDropdown(selectedDeviceId);
        targets = [];
        persistentDots = []; // Clear persistent dots when a new device is selected
        drawVisualization();
      } else {
        // Clear entities and hide settings button when no device selected
        selectedEntities = [];
        settingsEntities = [];
        updateSettingsButtonVisibility();
      }
    });
  }

  // Coverage drawn on the map: max distance (cm) and installation angle
  function updateDetectionGeometry(entityStates) {
    const value = (suffix, fallback) => {
      const number = parseFloat(entityStates.find((e) => e.entity_id.endsWith(suffix))?.state);
      return Number.isFinite(number) ? number : fallback;
    };
    const range = value("max_distance", 600) * 10;
    const angle = value("installation_angle", 0);
    if (range === detectionRange && angle === installationAngle) return;
    detectionRange = range;
    installationAngle = angle;
    if (calibration && !calibration.saving) {
      // Loaded late or changed elsewhere: carry on from the new angle
      if (calibration.angle === calibration.start) calibration.angle = angle;
      calibration.start = angle;
      updateCalibrationFields();
    }
    if (viewMode && !polyEdit && !calibration) fitView(viewMode === "full");
  }

  // ==========================
  // === Detected Now ===
  // ==========================
  // The people on the map, by the number on their dot
  function renderDetections() {
    const rows = targets
      .filter((t) => t.active)
      .map((t) => {
        const excluded = isTargetExcluded(t);
        const inside = polygonZones.filter((z) => z.points.length >= 3 && pointInPolygon(t.x, t.y, z.points));
        const zone = inside.find((z) => z.type === "zone") || inside.find((z) => z.type === "entry");
        return {
          number: t.number,
          excluded,
          place: excluded ? "Ignored, in an exclusion zone" : zone ? zone.name : "Outside your zones",
          detail: `${(Math.hypot(t.x, t.y) / 1000).toFixed(1)} m · ${t.speed ? "moving" : "still"}`,
        };
      });
    const last = polygonZones.filter((z) => clearsIn(z) !== null).map((z) => z.name);
    const key = JSON.stringify([rows, last, dataStale]);
    const list = document.getElementById("detection-list");
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    const span = (cls, text) => {
      const s = document.createElement("span");
      s.className = cls;
      s.textContent = text;
      return s;
    };
    list.replaceChildren(
      ...rows.map((r) => {
        const item = document.createElement("li");
        item.classList.toggle("excluded", r.excluded);
        item.append(span("detection-dot", r.number), span("detection-place", r.place), span("detection-detail", r.detail));
        return item;
      })
    );
    const none = document.getElementById("detections-none");
    none.hidden = rows.length > 0;
    none.textContent = dataStale ? "Waiting for Home Assistant" : last.length ? `Nobody. Last seen in ${last.join(", ")}` : "Nobody";
  }

  function setupMobileFullscreen() {
    const fullscreenButton = document.getElementById("fullscreen-button");
    const canvasContainer = document.getElementById("canvas-container");
    const canvas = document.getElementById("visualizationCanvas");

    if (!fullscreenButton) return;

    let isFullscreen = false;
    let orientationHintShown = false;

    // Show orientation hint
    function showOrientationHint() {
      if (orientationHintShown) return;
      orientationHintShown = true;

      // Create a temporary overlay hint
      const hint = document.createElement("div");
      hint.style.cssText = `
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        background: rgba(0, 0, 0, 0.9);
        color: white;
        padding: 20px;
        border-radius: 12px;
        z-index: 10000;
        text-align: center;
        font-size: 16px;
        max-width: 300px;
        backdrop-filter: blur(10px);
      `;
      hint.innerHTML = `
        <div style="margin-bottom: 15px; font-size: 24px;">📱 ↻</div>
        <div style="font-weight: 600; margin-bottom: 8px;">Rotate to Landscape</div>
        <div style="font-size: 14px; opacity: 0.9;">For better zone editing experience</div>
        <div style="margin-top: 10px; font-size: 12px; opacity: 0.7;">This hint will auto-hide in 4 seconds</div>
      `;

      document.body.appendChild(hint);

      setTimeout(() => {
        if (hint.parentNode) {
          hint.parentNode.removeChild(hint);
        }
        orientationHintShown = false;
      }, 4000);
    }

    function isLandscape() {
      if (screen.orientation) {
        return screen.orientation.angle === 90 || screen.orientation.angle === -90 || screen.orientation.angle === 270;
      }
      return window.innerWidth > window.innerHeight;
    }

    // Update fullscreen button icon
    function updateFullscreenIcon() {
      const icon = fullscreenButton.querySelector(".fullscreen-icon");
      icon.textContent = isFullscreen ? "⛷" : "⛶"; // Exit vs Enter fullscreen icons
      fullscreenButton.setAttribute("aria-label", isFullscreen ? "Exit fullscreen mode" : "Enter fullscreen mode");
    }

    // Enter fullscreen mode
    async function enterFullscreen() {
      try {
        // Request fullscreen
        if (canvasContainer.requestFullscreen) {
          await canvasContainer.requestFullscreen();
        } else if (canvasContainer.webkitRequestFullscreen) {
          await canvasContainer.webkitRequestFullscreen();
        } else if (canvasContainer.mozRequestFullScreen) {
          await canvasContainer.mozRequestFullScreen();
        } else if (canvasContainer.msRequestFullscreen) {
          await canvasContainer.msRequestFullscreen();
        }

        // Request landscape orientation
        if (screen.orientation && screen.orientation.lock) {
          try {
            await screen.orientation.lock("landscape-primary");
            console.log("Locked to landscape-primary");
          } catch (e) {
            try {
              // Fallback to general landscape
              await screen.orientation.lock("landscape");
              console.log("Locked to landscape");
            } catch (e2) {
              console.log("Orientation lock failed:", e2);
              // Show user message to rotate manually
              showOrientationHint();
            }
          }
        } else {
          console.log("Screen orientation API not available");
          showOrientationHint();
        }

        // Apply fullscreen styles
        canvasContainer.classList.add("fullscreen");
        isFullscreen = true;
        updateFullscreenIcon();

        setTimeout(() => {
          if (!isLandscape()) {
            showOrientationHint();
          }
        }, 500);

        // Resize canvas for fullscreen
        setTimeout(() => {
          updateCanvasSize();
        }, 100);
      } catch (error) {
        console.log("Failed to enter fullscreen:", error);
      }
    }

    // Exit fullscreen mode
    async function exitFullscreen() {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
          await document.webkitExitFullscreen();
        } else if (document.mozCancelFullScreen) {
          await document.mozCancelFullScreen();
        } else if (document.msExitFullscreen) {
          await document.msExitFullscreen();
        }
      } catch (error) {
        console.log("Failed to exit fullscreen:", error);
      }
    }

    // Handle fullscreen button
    fullscreenButton.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (isFullscreen) {
        exitFullscreen();
      } else {
        enterFullscreen();
      }
    });

    // Handle fullscreen change events
    const fullscreenChangeHandler = () => {
      const isCurrentlyFullscreen = !!(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
      );

      if (!isCurrentlyFullscreen && isFullscreen) {
        canvasContainer.classList.remove("fullscreen");
        isFullscreen = false;
        updateFullscreenIcon();

        // Restore original canvas size
        updateCanvasSize();

        if (screen.orientation && screen.orientation.unlock) {
          try {
            screen.orientation.unlock();
          } catch (e) {
            console.log("Orientation unlock not supported or failed:", e);
          }
        }
      }
    };

    // Listen for fullscreen changes
    document.addEventListener("fullscreenchange", fullscreenChangeHandler);
    document.addEventListener("webkitfullscreenchange", fullscreenChangeHandler);
    document.addEventListener("mozfullscreenchange", fullscreenChangeHandler);
    document.addEventListener("MSFullscreenChange", fullscreenChangeHandler);

    // Handle orientation changes in fullscreen
    window.addEventListener("orientationchange", () => {
      if (isFullscreen) {
        setTimeout(() => {
          updateCanvasSize();
          if (isLandscape()) {
            console.log("Device is now in landscape orientation");
          }
        }, 500);
      }
    });

    // Listen for screen orientation changes
    if (screen.orientation) {
      screen.orientation.addEventListener("change", () => {
        if (isFullscreen) {
          setTimeout(() => {
            updateCanvasSize();
            console.log("Orientation changed to:", screen.orientation.angle + "°");
          }, 300);
        }
      });
    }

    // Handle window resize in fullscreen
    window.addEventListener("resize", () => {
      if (isFullscreen) {
        setTimeout(() => {
          updateCanvasSize();
        }, 100);
      }
    });

    // Initialize icon
    updateFullscreenIcon();
  }

  // ==========================
  // === Initialize the App ===
  // ==========================

  // ==========================
  // ===   Polygon Zones    ===
  // ==========================
  // Stored by the integration, which also makes the occupancy sensors
  const POLY_COLORS = [
    "#2ecc71", "#3498db", "#f39c12", "#b07cd8", "#ff6b5e", "#1abc9c", "#e67e22", "#f1c40f", "#ff6fb5", "#c6e05a",
    "#5b8cff", "#c98f5f", "#4fd8e8", "#d94f8c", "#8fd694", "#ffb38a", "#8e7bff", "#b5a642", "#f2a7e0", "#4aa88a",
  ];
  const TRASH_ICON =
    '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9,3V4H4V6H5V19A2,2 0 0,0 7,21H17A2,2 0 0,0 19,19V6H20V4H15V3H9M7,6H17V19H7V6M9,8V17H11V8H9M13,8V17H15V8H13Z" /></svg>';
  const EXCLUSION_COLOR = "#9aa3b2";
  const POLY_MAX_POINTS = 16;
  const POLY_SNAP_PX = 8;
  const ZONE_TYPES = {
    zone: { label: "Detection", help: "Reports when someone is inside." },
    exclusion: { label: "Exclusion", help: "Targets inside are ignored by every other zone. Use it for fans, curtains or detections through a wall." },
    entry: {
      label: "Entry/exit",
      help: "Marks where people come in and leave. Someone who disappears anywhere else, for example by sitting still, keeps their zone occupied.",
    },
  };
  let polygonZones = []; // every slot, used or not; the backend sets how many there are
  let clearTimes = new Map(); // slot -> when an occupied zone without anybody visible will clear
  let polyDevice = null; // device the zones above belong to
  let radarZones = null; // zones in the sensor itself that can be copied: { zones, limited_by }
  let settings = null; // what people do here, and the times: { usage, off_delay, hold, hold_without_doors }
  let mapEntity = null; // the entity for the dashboard card
  let polyLoaded = false; // false until its zones have been read once
  let polySaving = false;
  let polyHoverSlot = null; // zone under the pointer (canvas or list)
  let polyGuides = null; // alignment guides shown while snapping
  let polyCursor = null; // next corner preview while drawing, in mm
  // Active edit: { slot, mode: "draw" | "edit", name, type, points, original, history, selected, hover,
  // isDoor, door (see "Doors"), doors (those on this zone's walls, each with its slot) }
  let polyEdit = null;
  // Active pointer gesture: { type: "vertex" | "shape" | "pan" | "pinch", ... }
  let polyGesture = null;
  const polyPointers = new Map();

  const polyZone = (slot) => polygonZones.find((z) => z.slot === slot);
  const polyColor = (slot) => {
    const { type } = polyEdit && polyEdit.slot === slot ? polyEdit : polyZone(slot);
    return type === "exclusion" ? EXCLUSION_COLOR : POLY_COLORS[slot - 1] || extraColor(slot);
  };

  // Colors past the list: hues far apart from one slot to the next
  function extraColor(slot) {
    const hue = (slot * 137.5) % 360;
    const channel = (n) => {
      const k = (n + hue / 30) % 12;
      return Math.round(255 * (0.65 - 0.25 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
    };
    return `#${channel(0)}${channel(8)}${channel(4)}`;
  }

  // Exclusion zones are numbered instead of named. A zone keeps its number when
  // another one is deleted; new ones take the lowest free number.
  const EXCLUSION_NAME = /^Exclusion \d+$/;
  function exclusionName(slot) {
    const own = polyZone(slot);
    if (own.type === "exclusion" && own.points.length && EXCLUSION_NAME.test(own.name)) return own.name;
    const used = polygonZones.filter((z) => z.slot !== slot && z.type === "exclusion" && z.points.length).map((z) => z.name);
    let n = 1;
    while (used.includes(`Exclusion ${n}`)) n++;
    return `Exclusion ${n}`;
  }
  const editedName = () =>
    polyEdit.type === "exclusion" ? exclusionName(polyEdit.slot) : polyEdit.name.trim() || `Zone ${polyEdit.slot}`;
  const polySnapshot = () => JSON.stringify([polyEdit.name, polyEdit.type, polyEdit.points]);
  const polyDirty = () => polyEdit !== null && polySnapshot() !== polyEdit.original;
  const polyModalOpen = () => [...document.querySelectorAll(".modal-overlay")].some((m) => m.style.display !== "none");

  function pointInPolygon(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // Uses the shape being edited, so its effect shows before saving
  function isTargetExcluded(t) {
    return polygonZones.some((z) => {
      const { type, points } = polyEdit && polyEdit.slot === z.slot ? polyEdit : z;
      return type === "exclusion" && points.length >= 3 && pointInPolygon(t.x, t.y, points);
    });
  }

  function isZoneOccupied(zone) {
    if (zone.type === "exclusion") return false;
    return zone.occupied || isSomeoneIn(zone);
  }

  const isSomeoneIn = (zone) =>
    targets.some((t) => t.active && !isTargetExcluded(t) && pointInPolygon(t.x, t.y, zone.points));

  // Milliseconds until an occupied zone clears by itself, or null while somebody is visible in it
  function clearsIn(zone) {
    if (!zone.occupied || !clearTimes.has(zone.slot) || isSomeoneIn(zone)) return null;
    return Math.max(0, clearTimes.get(zone.slot) - Date.now());
  }

  async function loadPolygonZones() {
    const deviceId = deviceSelect.value;
    if (!deviceId) return;
    const deviceChanged = deviceId !== polyDevice;
    if (deviceChanged) {
      polyDevice = deviceId;
      polyLoaded = false;
      polyEdit = null;
      calibration = null;
      polygonZones = [];
      radarZones = mapEntity = settings = null;
      document.querySelector("#usage details").open = false;
      renderPolygonPanel();
    }
    try {
      const data = await command("zones", { device_id: deviceId });
      // The device or the edit state may have changed while this was loading.
      if (deviceId !== polyDevice || polyEdit !== null || calibration !== null) return;
      // Kept apart: it changes every time, and the list is only rebuilt when the zones do
      clearTimes = new Map(data.zones.filter((z) => z.clears_in != null).map((z) => [z.slot, Date.now() + z.clears_in * 1000]));
      data.zones.forEach((z) => delete z.clears_in);
      const shown = () => JSON.stringify([polygonZones, radarZones, mapEntity, settings]);
      const before = shown();
      polygonZones = data.zones;
      radarZones = data.radar_zones || null;
      mapEntity = data.map_entity || null;
      settings = data.settings || null;
      const changed = shown() !== before;
      const firstLoad = !polyLoaded;
      polyLoaded = true;
      if (firstLoad) fitView();
      if (changed || firstLoad) renderPolygonPanel();
      drawVisualization();
    } catch (error) {
      console.debug("Could not load the zones, will retry:", error);
      if (!polyLoaded && deviceId === polyDevice) setTimeout(loadPolygonZones, 1000);
    }
  }

  // ---------- Editing ----------
  async function confirmDiscard() {
    if (!polyDirty()) return true;
    return showConfirmationModal(`Discard your changes to ${editedName()}?`, "Unsaved changes");
  }

  async function startPolygonEdit(slot) {
    if (calibration || polySaving || (polyEdit && polyEdit.slot === slot) || !(await confirmDiscard())) return;
    const zone = polyZone(slot);
    polyEdit = {
      slot,
      // Only used if the zone is given another type
      name: EXCLUSION_NAME.test(zone.name) ? `Zone ${slot}` : zone.name,
      type: zone.points.length ? zone.type || "zone" : "zone",
      points: copyPoints(zone.points),
      isDoor: Boolean(doorParent(zone.door)),
      door: doorParent(zone.door) ? { ...zone.door } : null,
      doors: attachedDoors(slot).map((z) => ({ slot: z.slot, ...z.door })),
      redrawFrom: null,
      history: [],
      selected: null,
      hover: null,
    };
    polyEdit.original = polySnapshot();
    polyEdit.mode = polyEdit.points.length >= 3 ? "edit" : "draw";
    polyCursor = null;
    renderPolygonPanel();
    drawVisualization();
  }

  function addPolygonZone() {
    const free = polygonZones.find((z) => z.points.length === 0);
    if (!free) showToast(`All ${polygonZones.length} zones are in use. Delete one first.`, "warning");
    else startPolygonEdit(free.slot);
  }

  // ---------- Doors ----------
  // A door is an entry/exit zone attached to a wall (side) of a detection zone:
  // { zone, edge, at, width } = slot, side index, distance in mm from the side's
  // first corner to the door's centre, and width. Its points follow from that.
  const DOOR_WIDTH = 900;
  const DOOR_MIN_WIDTH = 400;
  const DOOR_MAX_WIDTH = 4000;
  const isDetection = (z) => z.points.length >= 3 && z.type !== "exclusion" && z.type !== "entry";
  const copyPoints = (points) => points.map((p) => [...p]);

  function wallOf(points, edge) {
    const a = points[edge];
    const b = points[(edge + 1) % points.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { a, length, along: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] };
  }

  const onWall = ({ a, along }, distance) => [a[0] + along[0] * distance, a[1] + along[1] * distance];
  const alongWall = ({ a, along }, [x, y]) => (x - a[0]) * along[0] + (y - a[1]) * along[1];

  // The door's two sides, as distances along its wall, kept within the wall
  function doorSpan(door, wall) {
    const half = Math.min(door.width, wall.length) / 2;
    const at = Math.max(half, Math.min(wall.length - half, door.at));
    return [at - half, at + half];
  }

  // Does the door still have its wall?
  function doorParent(door) {
    const zone = door && polyZone(door.zone);
    return zone && isDetection(zone) && door.edge < zone.points.length ? zone : null;
  }

  function doorFrame(door, points) {
    const wall = wallOf(points, door.edge);
    return doorSpan(door, wall).map((d) => onWall(wall, d));
  }

  const doorMargin = (centre) => Math.hypot(...centre) * 0.03;

  // Entry/exit zone around a door of the zone with these points: deep enough
  // into the room to catch the last position seen before someone walks out, a
  // little beyond the door and to its sides. The radar gets less exact with
  // distance, so all margins grow with it.
  function doorZone(door, points) {
    const { along } = wallOf(points, door.edge);
    const [p1, p2] = doorFrame(door, points);
    const centre = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
    const area = points.reduce((sum, [x1, y1], i) => {
      const [x2, y2] = points[(i + 1) % points.length];
      return sum + x1 * y2 - x2 * y1;
    }, 0);
    const inward = area > 0 ? [-along[1], along[0]] : [along[1], -along[0]];

    const extra = doorMargin(centre);
    const sides = 150 + extra;
    const outside = 300 + extra;
    let inside = 600 + extra;
    // Leave most of a narrow room or hallway outside the exit zone
    let depth = 50;
    while (depth < 3000 && pointInPolygon(centre[0] + inward[0] * depth, centre[1] + inward[1] * depth, points)) depth += 50;
    inside = Math.min(inside, Math.max(400, depth * 0.45));

    const corner = ([x, y], s, d) =>
      [x + along[0] * s + inward[0] * d, y + along[1] * s + inward[1] * d].map((v) => Math.round(v / 10) * 10);
    return [corner(p1, -sides, inside), corner(p2, sides, inside), corner(p2, sides, -outside), corner(p1, -sides, -outside)];
  }

  // Closest wall to a point: { edge, at, distance }, among the given sides
  function closestEdge(point, points, edges = points.map((_, i) => i)) {
    let best = null;
    edges.forEach((edge) => {
      const wall = wallOf(points, edge);
      const at = Math.max(0, Math.min(wall.length, alongWall(wall, point)));
      const [x, y] = onWall(wall, at);
      const distance = Math.hypot(point[0] - x, point[1] - y);
      if (wall.length >= DOOR_MIN_WIDTH && (!best || distance < best.distance)) best = { edge, at, distance };
    });
    return best;
  }

  // A door of this width on the wall closest to a point of the map
  function doorAt(point, width) {
    let best = null;
    polygonZones.filter(isDetection).forEach((zone) => {
      const found = closestEdge(point, zone.points);
      if (!found) return;
      // Zones often share a wall: the side the pointer is on decides
      const score = found.distance - (pointInPolygon(point[0], point[1], zone.points) ? 30 : 0);
      if (!best || score < best.score) best = { ...found, zone: zone.slot, score };
    });
    if (!best) return null;
    const door = { zone: best.zone, edge: best.edge, at: best.at, width };
    const [from, to] = doorSpan(door, wallOf(polyZone(best.zone).points, best.edge));
    return { ...door, at: Math.round((from + to) / 2) };
  }

  function setDoor(door) {
    polyEdit.door = door;
    polyEdit.points = doorZone(door, polyZone(door.zone).points);
    polyEdit.mode = "edit";
  }

  async function addDoor() {
    const free = polygonZones.find((z) => z.points.length === 0);
    if (!free) {
      showToast(`All ${polygonZones.length} zones are in use. Delete one first.`, "warning");
      return;
    }
    if (!polygonZones.some(isDetection)) {
      showToast("Draw a zone first. Doors go on its walls.", "warning");
      return;
    }
    await startPolygonEdit(free.slot);
    if (!polyEdit || polyEdit.slot !== free.slot) return;
    const names = polygonZones.filter((z) => z.points.length).map((z) => z.name);
    let name = "Door";
    for (let n = 2; names.includes(name); n++) name = `Door ${n}`;
    Object.assign(polyEdit, { name, type: "entry", isDoor: true });
    polyEdit.original = polySnapshot();
    polyChanged();
  }

  // Turns an entry/exit zone drawn by hand into a door on the closest wall
  function attachToWall() {
    const centre = polygonCenter(polyEdit.points);
    const door = doorAt(centre, DOOR_WIDTH);
    if (!door) return;
    const wall = wallOf(polyZone(door.zone).points, door.edge);
    const spots = polyEdit.points.map((p) => alongWall(wall, p));
    const width = Math.max(...spots) - Math.min(...spots) - 2 * (150 + doorMargin(centre));
    polyRemember();
    polyEdit.isDoor = true;
    polyEdit.selected = null;
    setDoor(doorAt(centre, Math.round(Math.max(600, Math.min(DOOR_MAX_WIDTH, width)) / 10) * 10));
    polyChanged();
  }

  // Moves one side of the door being edited; the other one stays
  function dragDoorEnd(index, point, start) {
    const wall = wallOf(polyZone(start.zone).points, start.edge);
    const span = doorSpan(start, wall);
    const fixed = span[1 - index];
    const d = Math.round(alongWall(wall, point) / 10) * 10;
    const [low, high] =
      index === 0
        ? [Math.max(0, fixed - DOOR_MAX_WIDTH), fixed - DOOR_MIN_WIDTH]
        : [fixed + DOOR_MIN_WIDTH, Math.min(wall.length, fixed + DOOR_MAX_WIDTH)];
    if (low > high) return;
    const moved = Math.max(low, Math.min(high, d));
    setDoor({ ...start, at: Math.round((moved + fixed) / 2), width: Math.round(Math.abs(moved - fixed)) });
  }

  const doorEndAt = (pos, radius) => {
    const ends = doorFrame(polyEdit.door, polyZone(polyEdit.door.zone).points);
    const distances = ends.map(([x, y]) => Math.hypot(scaleX(x) - pos.x, scaleY(y) - pos.y));
    const index = distances[0] <= distances[1] ? 0 : 1;
    return distances[index] <= radius ? index : null;
  };

  const attachedDoors = (slot) =>
    polygonZones.filter((z) => z.points.length >= 3 && z.door && z.door.zone === slot && doorParent(z.door));

  // Keeps the doors on their walls after the zone being edited changed from
  // `before` ({ points, doors }). Moving the zone takes them along; when its
  // shape changes, each one stays as close as possible to where it was.
  function reattachDoors(before) {
    const { points } = polyEdit;
    if (!before.doors.length || points.length < 3 || before.points.length < 3) return;
    const same = points.length === before.points.length;
    const shift = (i) => [points[i][0] - before.points[i][0], points[i][1] - before.points[i][1]];
    if (same && points.every((_, i) => shift(i).every((v, a) => v === shift(0)[a]))) {
      polyEdit.doors = before.doors;
      return;
    }
    polyEdit.doors = before.doors.map((door) => {
      const [p1, p2] = doorFrame(door, before.points);
      const centre = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      const found = (same && closestEdge(centre, points, [door.edge])) || closestEdge(centre, points);
      return found ? { ...door, edge: found.edge, at: Math.round(found.at) } : door;
    });
  }

  const shapeBefore = () => ({ points: copyPoints(polyEdit.points), doors: polyEdit.doors });

  // A zone's door as shown: follows its wall while that zone is being edited
  function shownDoor(zone) {
    if (!zone.door) return null;
    if (polyEdit && polyEdit.slot === zone.door.zone) {
      const door = polyEdit.doors.find((d) => d.slot === zone.slot);
      if (!door || polyEdit.mode === "draw" || polyEdit.points.length < 3) return null;
      return { points: doorZone(door, polyEdit.points), frame: doorFrame(door, polyEdit.points) };
    }
    const parent = doorParent(zone.door);
    if (!parent) return null;
    return { points: zone.points, frame: doorFrame(zone.door, parent.points) };
  }

  function endPolygonEdit() {
    polyEdit = null;
    polyGesture = null;
    polyGuides = null;
    polyCursor = null;
    canvas.style.cursor = "";
    renderPolygonPanel();
    drawVisualization();
  }

  async function cancelPolygonEdit() {
    if (polyEdit && !polySaving && (await confirmDiscard())) endPolygonEdit();
  }

  function polyRemember() {
    polyEdit.history.push(JSON.stringify([polyEdit.mode, polyEdit.points, polyEdit.isDoor, polyEdit.door, polyEdit.doors]));
    if (polyEdit.history.length > 100) polyEdit.history.shift();
  }

  function polyChanged() {
    renderPolygonPanel();
    drawVisualization();
  }

  function undoPolygonEdit() {
    if (!polyEdit || !polyEdit.history.length) return;
    [polyEdit.mode, polyEdit.points, polyEdit.isDoor, polyEdit.door, polyEdit.doors] = JSON.parse(polyEdit.history.pop());
    polyEdit.selected = null;
    polyEdit.hover = null;
    polyChanged();
  }

  function finishDrawing() {
    if (!polyEdit || polyEdit.mode !== "draw" || polyEdit.isDoor) return;
    if (polyEdit.points.length < 3) {
      showToast("A zone needs at least 3 corners.", "warning");
      return;
    }
    polyRemember();
    polyEdit.mode = "edit";
    if (polyEdit.redrawFrom) reattachDoors(polyEdit.redrawFrom);
    polyCursor = null;
    polyGuides = null;
    polyChanged();
  }

  function redrawPolygon() {
    polyRemember();
    polyEdit.redrawFrom = shapeBefore();
    polyEdit.points = [];
    polyEdit.mode = "draw";
    polyEdit.selected = null;
    polyChanged();
  }

  // Ready-made rectangle in the middle of the view, a quick start for most rooms.
  function insertRectangle() {
    polyRemember();
    const { width, height } = canvasSize;
    const half = (Math.min(width, height) * 0.2) / view.k;
    const cx = unscaleX(width / 2);
    const cy = unscaleY(height / 2);
    polyEdit.points = [[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half]].map(
      (p) => p.map((v) => Math.round(v / 50) * 50)
    );
    polyEdit.mode = "edit";
    if (polyEdit.redrawFrom) reattachDoors(polyEdit.redrawFrom);
    polyChanged();
  }

  function deleteCorner(index) {
    if (polyEdit.isDoor || index === null || index === undefined || index >= polyEdit.points.length) return;
    if (polyEdit.mode === "edit" && polyEdit.points.length <= 3) {
      showToast("A zone needs at least 3 corners.", "warning");
      return;
    }
    polyRemember();
    const before = shapeBefore();
    polyEdit.points.splice(index, 1);
    reattachDoors(before);
    polyEdit.selected = null;
    polyEdit.hover = null;
    polyChanged();
  }

  async function savePolygonZone() {
    if (!polyEdit || polySaving) return;
    const { slot, points, door } = polyEdit;
    const name = editedName();
    if (points.length < 3) {
      showToast("A zone needs at least 3 corners.", "warning");
      return;
    }
    polySaving = true;
    renderPolygonPanel();
    try {
      // Doors follow the wall they are on
      const doors = polyEdit.doors
        .map(({ slot: doorSlot, ...d }) => ({ slot: doorSlot, points: doorZone(d, points), door: d }))
        .filter((d) => JSON.stringify([d.points, d.door]) !== JSON.stringify([polyZone(d.slot).points, polyZone(d.slot).door]));
      await command("save", {
        device_id: polyDevice,
        zone: { slot, name, type: polyEdit.type, points, door },
        doors,
      });
      doors.forEach((d) => Object.assign(polyZone(d.slot), d));
      Object.assign(polyZone(slot), { name, points, door, type: polyEdit.type });
      polySaving = false;
      endPolygonEdit();
      await loadPolygonZones();
      const sensor = polyZone(slot)?.occupancy_entity;
      showToast(sensor ? `${name} saved (${sensor})` : `${name} saved`, "success");
    } catch (error) {
      polySaving = false;
      renderPolygonPanel();
      showToast(`Could not save ${name}: ${errorText(error)}`, "error");
    }
  }

  async function deletePolygonZone(slot) {
    const zone = polyZone(slot);
    const doors = attachedDoors(slot);
    const what = doors.length ? `${zone.name} and its ${doors.length === 1 ? "door" : `${doors.length} doors`}` : zone.name;
    const confirmed = await showConfirmationModal(
      isDetection(zone)
        ? `Delete ${what}? Its occupancy sensor is deleted too, so automations that use it stop working.`
        : `Delete ${what}?`,
      "Delete zone"
    );
    if (!confirmed) return;
    try {
      await command("delete", { device_id: polyDevice, slots: [...doors.map((d) => d.slot), slot] });
      if (polyEdit && polyEdit.slot === slot) endPolygonEdit();
    } catch (error) {
      showToast(`Could not delete ${zone.name}: ${errorText(error)}`, "error");
    }
    await loadPolygonZones();
  }

  // ---------- Panel and toolbar ----------
  function polyButton(label, handler, { cls = "", title = "", disabled = false } = {}) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `zone-btn ${cls}`;
    b.disabled = disabled;
    if (title) {
      b.title = title;
      b.setAttribute("aria-label", title);
    }
    b.addEventListener("click", handler);
    return b;
  }

  function renderPolygonPanel() {
    const list = document.getElementById("polygon-zone-list");
    document.querySelector(".zone-panel-head").hidden = calibration !== null;
    renderUsage();
    renderRadarZones();
    document.getElementById("card-button").hidden = !mapEntity || polyEdit !== null || calibration !== null;
    const calibrate = document.getElementById("calibrate-button");
    calibrate.hidden = !angleEntity();
    calibrate.disabled = !polyLoaded || polyEdit !== null || calibration !== null;
    if (calibration) {
      renderCalibrationPanel(list);
      renderToolbar();
      return;
    }
    const used = polygonZones.filter((z) => z.points.length >= 3);
    const visible = polygonZones.filter((z) => z.points.length >= 3 || (polyEdit && polyEdit.slot === z.slot));
    // Doors are listed below the zone they are on
    const shown = visible
      .filter((z) => !doorParent(z.door))
      .flatMap((z) => [z, ...visible.filter((d) => doorParent(d.door) === z)]);
    document.getElementById("polygon-count").textContent = polyLoaded ? used.length : "";
    const add = document.getElementById("polygon-add");
    add.disabled = !polyLoaded || polyEdit !== null || used.length === polygonZones.length;
    document.getElementById("door-add").disabled = add.disabled;

    list.replaceChildren(...shown.map((z) => (polyEdit && polyEdit.slot === z.slot ? polygonEditor(z) : polygonRow(z))));
    if (!shown.length) {
      const empty = document.createElement("p");
      empty.className = "zone-empty";
      empty.textContent = !polyDevice
        ? "Add a sensor in Settings → Devices & services → LD2450 Zones."
        : polyLoaded
        ? "No zones yet. Add one, then click its corners on the map."
        : "Loading zones…";
      list.appendChild(empty);
    }
    renderToolbar();
    updateZoneOccupancy();
  }

  // ---------- What people do here ----------
  const USAGES = {
    walk_through: { label: "Walk through", examples: "Hallway, stairs, entrance" },
    move_around: { label: "Move around", examples: "Kitchen, bathroom, laundry" },
    sit_or_sleep: { label: "Sit or sleep", examples: "Living room, bedroom, office" },
  };
  const TIMES = ["off_delay", "hold", "hold_without_doors"];
  const duration = (s) => (s >= 60 && s % 60 === 0 ? `${s / 60} min` : `${s} s`);
  let usageBusy = false;

  function renderUsage() {
    const box = document.getElementById("usage");
    box.hidden = !settings || polyEdit !== null || calibration !== null;
    if (box.hidden) return;
    const { usage } = settings;
    // Open until something is chosen; then one line that can be opened again
    const details = box.querySelector("details");
    if (!usage) details.open = true;
    box.classList.toggle("ask", !usage);
    document.getElementById("usage-current").textContent = usage ? USAGES[usage].label : "";
    const choices = document.getElementById("usage-choices");
    if (!choices.children.length)
      Object.entries(USAGES).forEach(([id, { label, examples }]) => {
        const b = polyButton(label, () => id !== settings.usage && changeSettings({ usage: id }));
        b.dataset.usage = id;
        const example = document.createElement("small");
        example.textContent = examples;
        b.append(example);
        choices.append(b);
      });
    choices.querySelectorAll("button").forEach((b) => {
      b.setAttribute("aria-pressed", b.dataset.usage === usage);
      b.disabled = usageBusy;
    });
    const hasDoors = polygonZones.some((z) => z.type === "entry" && z.points.length >= 3);
    document.getElementById("usage-help").textContent = !usage
      ? "Sets how long zones stay occupied, and the Timeout of the sensor's own Presence entity."
      : `${USAGES[usage].examples}.` + (usage !== "walk_through" && !hasDoors ? " Add the doors, so it can clear soon after someone leaves." : "");
    document.getElementById("usage-times").hidden = !usage;
    // Only one of the two waiting times is in use, depending on the doors
    const wait = hasDoors ? "hold" : "hold_without_doors";
    const still = Math.max(settings[wait], settings.off_delay);
    document.getElementById("usage-effect").textContent = !usage
      ? ""
      : hasDoors
      ? `Clears after ${duration(settings.off_delay)}, or ${duration(still)} if someone sits still`
      : `Clears ${duration(still)} after nobody is visible`;
    TIMES.forEach((key) => {
      const input = document.getElementById(`time-${key}`);
      input.parentElement.hidden = key !== "off_delay" && key !== wait;
      input.disabled = usageBusy;
      if (document.activeElement !== input) input.value = settings[key];
    });
  }

  async function changeSettings(change) {
    const deviceId = polyDevice;
    usageBusy = true;
    renderUsage();
    try {
      await command("settings", { device_id: deviceId, ...change });
      showToast(change.usage ? `Times set for: ${USAGES[change.usage].label.toLowerCase()}` : "Time saved", "success");
    } catch (error) {
      showToast(`Could not save: ${errorText(error)}`, "error");
    }
    usageBusy = false;
    renderUsage();
    await loadPolygonZones();
    if (change.usage && settings?.usage === change.usage) document.querySelector("#usage details").open = false;
  }

  function setupUsage() {
    document.querySelector("#usage summary").addEventListener("click", (e) => {
      if (settings && !settings.usage) e.preventDefault();
    });
    TIMES.forEach((key) => {
      const input = document.getElementById(`time-${key}`);
      input.addEventListener("change", () => {
        const value = Math.round(Number(input.value));
        const valid = input.value !== "" && value >= 0 && value <= 3600;
        if (!valid) showToast("Enter 0 to 3600 seconds", "error");
        if (valid && value !== settings[key]) changeSettings({ [key]: value });
        else input.value = settings[key];
      });
    });
  }

  // ---------- Zones in the sensor itself ----------
  let radarBusy = false;
  function renderRadarZones() {
    const box = document.getElementById("radar-zones");
    box.hidden = !radarZones || polyEdit !== null || calibration !== null;
    if (box.hidden) return;
    const n = radarZones.zones.length;
    document.getElementById("radar-zones-title").textContent = `This sensor has ${n} zone${n === 1 ? "" : "s"} of its own`;
    document.getElementById("radar-zones-limit").hidden = !radarZones.limited_by;
    box.querySelectorAll("button").forEach((b) => (b.disabled = radarBusy));
  }

  async function finishRadarZones(copy) {
    const { zones, limited_by: limitedBy } = radarZones;
    const deviceId = polyDevice;
    const openUp = copy && limitedBy && document.querySelector("#radar-zones-limit input").checked;
    radarBusy = true;
    renderRadarZones();
    try {
      await command("radar_zones", { device_id: deviceId, take_over: copy });
      if (copy) showToast(`${zones.length === 1 ? "Zone" : `${zones.length} zones`} copied. Click one to change its name or shape.`, "success");
      if (openUp) await callService("select.select_option", { entity_id: limitedBy, option: "Disabled" });
    } catch (error) {
      showToast(`Could not finish: ${errorText(error)}`, "error");
    }
    radarBusy = false;
    renderRadarZones();
    await loadPolygonZones();
  }

  function drawRadarZones() {
    if (!radarZones || polyEdit || calibration) return;
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = "#b8c1d8";
    ctx.lineWidth = 1.5;
    radarZones.zones.forEach(({ name, points }) => {
      tracePolygon(points, true);
      ctx.stroke();
      const [cx, cy] = polygonCenter(points);
      drawLabel(name, scaleX(cx), scaleY(cy), "#b8c1d8");
    });
    ctx.setLineDash([]);
  }

  // ---------- Dashboard card ----------
  function setupCardModal() {
    const modal = document.getElementById("card-modal");
    const code = document.getElementById("card-code");
    const button = document.getElementById("card-button");
    const close = () => {
      modal.style.display = "none";
      button.focus();
    };
    button.addEventListener("click", () => {
      code.textContent = `type: custom:ld2450-zones-card\nentity: ${mapEntity}`;
      modal.style.display = "flex";
      document.getElementById("card-copy").focus();
    });
    document.getElementById("card-close").addEventListener("click", close);
    modal.addEventListener("click", (e) => e.target === modal && close());
    document.addEventListener("keydown", (e) => e.key === "Escape" && modal.style.display !== "none" && close());
    document.getElementById("card-copy").addEventListener("click", async () => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(code.textContent);
        copied = true;
      } catch {
        // Browsers only offer the clipboard over https; select the text and copy that
        getSelection().selectAllChildren(code);
        copied = document.execCommand("copy");
      }
      if (copied) close();
      showToast(copied ? "Code copied" : "The code is selected; copy it with Ctrl+C", copied ? "success" : "info");
    });
  }

  function polygonRow(zone) {
    const row = document.createElement("div");
    row.className = "zone-row" + (doorParent(zone.door) ? " zone-door" : "");
    row.dataset.slot = zone.slot;
    row.style.setProperty("--zone-color", polyColor(zone.slot));
    const main = document.createElement("button");
    main.type = "button";
    main.className = "zone-main";
    main.title = `Edit ${zone.name}`;
    const name = document.createElement("span");
    name.className = "zone-name";
    name.textContent = zone.name;
    const status = document.createElement("span");
    status.className = "zone-status";
    main.append(name, status);
    main.addEventListener("click", () => startPolygonEdit(zone.slot));
    const remove = polyButton("", () => deletePolygonZone(zone.slot), { cls: "quiet danger square", title: `Delete ${zone.name}` });
    remove.innerHTML = TRASH_ICON;
    row.append(main, remove);
    const hover = (slot) => () => {
      polyHoverSlot = slot;
      drawVisualization();
    };
    row.addEventListener("mouseenter", hover(zone.slot));
    row.addEventListener("mouseleave", hover(null));
    return row;
  }

  function polygonEditor(zone) {
    const card = document.createElement("div");
    card.className = "zone-editor";
    card.style.setProperty("--zone-color", polyColor(zone.slot));

    const label = document.createElement("label");
    label.className = "zone-field";
    label.textContent = "Name";
    const input = document.createElement("input");
    input.type = "text";
    input.id = "polygon-name";
    input.maxLength = 60;
    input.value = polyEdit.name;
    input.disabled = polySaving;
    input.addEventListener("input", () => {
      polyEdit.name = input.value;
      drawVisualization();
    });
    label.appendChild(input);
    if (polyEdit.type !== "exclusion") card.append(label);
    card.append(zoneTypeFields());
    if (polyEdit.isDoor) {
      if (polyEdit.door) card.append(doorWidthField());
      return card;
    }

    const corners = document.createElement("div");
    corners.className = "zone-corners";
    if (polyEdit.points.length) {
      const head = document.createElement("div");
      head.className = "zone-corner head";
      ["", "X (mm)", "Y (mm)", ""].forEach((t) => head.appendChild(document.createElement("span")).append(t));
      corners.appendChild(head);
    }
    polyEdit.points.forEach((point, i) => {
      const row = document.createElement("div");
      row.className = "zone-corner" + (i === polyEdit.selected ? " selected" : "");
      row.appendChild(document.createElement("span")).append(i + 1);
      ["X", "Y"].forEach((axis, a) => {
        const field = document.createElement("input");
        field.type = "number";
        field.step = 10;
        field.value = point[a];
        field.dataset.corner = `${i}-${a}`;
        field.setAttribute("aria-label", `Corner ${i + 1} ${axis}`);
        field.addEventListener("change", () => {
          const value = Math.round(Number(field.value));
          if (field.value === "" || !Number.isFinite(value) || Math.abs(value) > 10000) {
            field.value = point[a];
            return;
          }
          polyRemember();
          const before = shapeBefore();
          polyEdit.points[i][a] = value;
          reattachDoors(before);
          renderToolbar();
          drawVisualization();
        });
        row.appendChild(field);
      });
      row.appendChild(polyButton("×", () => deleteCorner(i), { cls: "quiet", title: `Remove corner ${i + 1}` }));
      corners.appendChild(row);
    });
    card.appendChild(corners);
    return card;
  }

  function doorWidthField() {
    const label = document.createElement("label");
    label.className = "zone-hold";
    label.append("Door width (cm)");
    const input = document.createElement("input");
    input.type = "number";
    input.id = "door-width";
    input.min = DOOR_MIN_WIDTH / 10;
    input.max = DOOR_MAX_WIDTH / 10;
    input.value = Math.round(polyEdit.door.width / 10);
    input.disabled = polySaving;
    input.addEventListener("change", () => {
      const width = Math.round(Number(input.value)) * 10;
      if (width >= DOOR_MIN_WIDTH && width <= DOOR_MAX_WIDTH) {
        polyRemember();
        const { length } = wallOf(polyZone(polyEdit.door.zone).points, polyEdit.door.edge);
        setDoor({ ...polyEdit.door, width: Math.min(width, Math.floor(length)) });
      }
      input.value = Math.round(polyEdit.door.width / 10);
      renderToolbar();
      drawVisualization();
    });
    label.appendChild(input);
    return label;
  }

  function zoneTypeFields() {
    const box = document.createElement("div");
    box.className = "zone-type";
    const choices = document.createElement("div");
    choices.className = "zone-type-choices";
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", "Zone type");
    Object.entries(ZONE_TYPES).forEach(([type, { label }]) => {
      const b = polyButton(label, () => {
        polyEdit.type = type;
        polyChanged();
      }, {
        // Doors need a detection zone's walls
        disabled: polySaving || (type !== "zone" && polyEdit.doors.length > 0),
      });
      b.setAttribute("aria-pressed", polyEdit.type === type);
      choices.appendChild(b);
    });
    const help = document.createElement("p");
    help.textContent = ZONE_TYPES[polyEdit.type].help;
    if (!polyEdit.isDoor) box.append(choices);
    box.append(help);
    if (
      polyEdit.type === "entry" &&
      !polyEdit.isDoor &&
      polyEdit.mode === "edit" &&
      polygonZones.some((z) => z.slot !== polyEdit.slot && isDetection(z))
    )
      box.appendChild(
        polyButton("Attach to wall", attachToWall, { disabled: polySaving, title: "Turn it into a door on the closest wall" })
      );
    return box;
  }

  // Values only: re-rendering during a drag would rebuild the whole panel.
  function updateCornerFields() {
    polyEdit.points.forEach((p, i) =>
      p.forEach((v, a) => {
        const field = document.querySelector(`[data-corner="${i}-${a}"]`);
        if (field) field.value = v;
      })
    );
  }

  function updateZoneOccupancy() {
    document.querySelectorAll(".zone-row").forEach((row) => {
      const zone = polyZone(Number(row.dataset.slot));
      const { type } = zone;
      const occupied = isZoneOccupied(zone);
      const wait = clearsIn(zone);
      const text = wait !== null ? (wait > 90000 ? `Clears in ${Math.ceil(wait / 60000)} min` : `Clears in ${Math.ceil(wait / 1000)} s`) : occupied ? "Occupied" : type === "exclusion" ? "" : type === "entry" ? (row.classList.contains("zone-door") ? "Door" : ZONE_TYPES.entry.label) : "Zone";
      row.classList.toggle("occupied", occupied);
      row.classList.toggle("waiting", wait !== null);
      const status = row.querySelector(".zone-status");
      if (status.textContent !== text) status.textContent = text;
      status.title = wait !== null ? "Nobody is visible here now. Someone who sits still can disappear from the radar." : "";
    });
  }

  // Counts down, and gets the result as soon as a time has passed
  function tickClearTimes() {
    if (!clearTimes.size || polyEdit !== null || calibration !== null) return;
    if ([...clearTimes.values()].some((at) => at <= Date.now())) loadPolygonZones();
    updateZoneOccupancy();
  }

  function renderToolbar() {
    const bar = document.getElementById("edit-toolbar");
    if (calibration) {
      renderCalibrationToolbar(bar);
      return;
    }
    if (polyEdit === null) {
      const hint = document.createElement("span");
      hint.className = "edit-help";
      hint.textContent = dataStale
        ? "Waiting for Home Assistant. Targets will reappear on their own."
        : polygonZones.some((z) => z.points.length >= 3)
        ? "Click a zone to edit it. Drag to move the map, scroll to zoom."
        : "Add a zone to start drawing on the map.";
      bar.replaceChildren(hint);
      return;
    }
    const drawing = polyEdit.mode === "draw";
    const n = polyEdit.points.length;
    const help = document.createElement("span");
    help.className = "edit-help";
    help.textContent = polyEdit.isDoor
      ? polyEdit.door
        ? "Drag the door along the walls, or drag its ends to change its width."
        : "Click a wall to place the door."
      : !drawing
      ? "Drag corners or the whole zone. Drag a + to add a corner."
      : n === 0
      ? "Click the map to place the first corner."
      : n < 3
      ? `Click to place corner ${n + 1}.`
      : "Keep clicking, or click the first corner to close the zone.";
    const actions = document.createElement("span");
    actions.className = "edit-actions";
    if (drawing && n === 0 && !polyEdit.isDoor) actions.append(polyButton("Start with a rectangle", insertRectangle));
    actions.append(
      polyButton("Undo", undoPolygonEdit, { disabled: !polyEdit.history.length || polySaving, title: "Undo (Ctrl+Z)" })
    );
    if (!drawing) {
      if (polyEdit.selected !== null)
        actions.append(polyButton("Remove corner", () => deleteCorner(polyEdit.selected), { title: "Remove corner (Delete)" }));
      if (!polyEdit.isDoor) actions.append(polyButton("Redraw", redrawPolygon, { disabled: polySaving }));
    }
    actions.append(polyButton("Cancel", cancelPolygonEdit, { disabled: polySaving, title: "Cancel (Esc)" }));
    if (!polyEdit.isDoor || polyEdit.door) actions.append(
      drawing
        ? polyButton("Close shape", finishDrawing, { cls: "primary", disabled: n < 3, title: "Close shape (Enter)" })
        : polyButton(polySaving ? "Saving…" : polyEdit.isDoor ? "Save door" : "Save zone", savePolygonZone, {
            cls: "primary",
            disabled: polySaving,
            title: polyEdit.isDoor ? "Save door (Enter)" : "Save zone (Enter)",
          })
    );
    bar.replaceChildren(help, actions);
  }

  // ---------- Drawing ----------
  function tracePolygon(pts, close) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(scaleX(x), scaleY(y)) : ctx.moveTo(scaleX(x), scaleY(y))));
    if (close) ctx.closePath();
  }

  function drawLabel(text, x, y, color = "#fff", size = 13) {
    ctx.font = `600 ${size}px Ubuntu, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(23, 29, 46, 0.85)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  // Area centroid, so labels sit inside uneven shapes better than a plain average.
  function polygonCenter(pts) {
    let area = 0, cx = 0, cy = 0;
    pts.forEach(([x1, y1], i) => {
      const [x2, y2] = pts[(i + 1) % pts.length];
      const cross = x1 * y2 - x2 * y1;
      area += cross;
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
    });
    if (Math.abs(area) < 1) return pts[0];
    return [cx / (3 * area), cy / (3 * area)];
  }

  function drawPolygonZones() {
    drawRadarZones();
    polygonZones.forEach((zone) => {
      if ((polyEdit && zone.slot === polyEdit.slot) || zone.points.length < 3) return;
      const color = polyColor(zone.slot);
      const door = shownDoor(zone);
      const points = shownPoints(door ? door.points : zone.points);
      const occupied = isZoneOccupied(zone);
      ctx.globalAlpha = polyEdit ? 0.45 : 1;
      tracePolygon(points, true);
      ctx.fillStyle = color + (occupied ? "66" : zone.slot === polyHoverSlot ? "44" : "22");
      ctx.fill();
      drawZoneType(points, zone.type, color);
      tracePolygon(points, true);
      ctx.strokeStyle = color;
      ctx.lineWidth = occupied || zone.slot === polyHoverSlot ? 3 : 1.5;
      if (zone.type === "entry") ctx.setLineDash([10, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (door) drawDoorFrame(shownPoints(door.frame), color);
      const [cx, cy] = polygonCenter(points);
      drawLabel(zone.name, scaleX(cx), scaleY(cy));
      ctx.globalAlpha = 1;
    });
    if (!polyEdit) return;
    drawPolygonDraft();
    // Its doors, over the outline they lie on
    polyEdit.doors.forEach(({ slot }) => {
      const door = shownDoor(polyZone(slot));
      if (door) drawDoorFrame(door.frame, polyColor(slot));
    });
  }

  function drawDoorFrame(frame, color) {
    tracePolygon(frame, false);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#171d2e";
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.lineCap = "butt";
  }

  function drawDoorDraft() {
    const color = polyColor(polyEdit.slot);
    const door = polyEdit.door || (polyCursor && doorAt(polyCursor, DOOR_WIDTH));
    if (!door) return;
    const wall = polyZone(door.zone).points;
    const frame = doorFrame(door, wall);
    tracePolygon(doorZone(door, wall), true);
    ctx.fillStyle = color + (polyEdit.door ? "44" : "33");
    ctx.fill();
    ctx.setLineDash([10, 6]);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    drawDoorFrame(frame, color);
    if (polyEdit.door)
      frame.forEach(([x, y], i) => {
        ctx.beginPath();
        ctx.arc(scaleX(x), scaleY(y), i === polyEdit.hover ? 11 : 9, 0, 2 * Math.PI);
        ctx.fillStyle = "#fff";
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      });
    const [[x1, y1], [x2, y2]] = frame;
    const metres = `${(Math.hypot(x2 - x1, y2 - y1) / 1000).toFixed(2)} m`;
    drawLabel(metres, scaleX((x1 + x2) / 2), scaleY((y1 + y2) / 2) - 18, "#fff", 12);
  }

  // Exclusion zones are hatched; entry/exit zones get a dashed outline
  function drawZoneType(points, type, color) {
    if (type !== "exclusion") return;
    ctx.save();
    tracePolygon(points, true);
    ctx.clip();
    const xs = points.map((p) => scaleX(p[0]));
    const ys = points.map((p) => scaleY(p[1]));
    const [x1, x2] = [Math.max(0, Math.min(...xs)), Math.min(canvasSize.width, Math.max(...xs))];
    const [y1, y2] = [Math.max(0, Math.min(...ys)), Math.min(canvasSize.height, Math.max(...ys))];
    ctx.beginPath();
    for (let c = Math.floor((x1 + y1) / 12) * 12; c <= x2 + y2; c += 12) {
      ctx.moveTo(c - y1, y1);
      ctx.lineTo(c - y2, y2);
    }
    ctx.strokeStyle = color + "99";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  function drawPolygonDraft() {
    if (polyEdit.isDoor) {
      drawDoorDraft();
      return;
    }
    const { points, mode, slot } = polyEdit;
    const color = polyColor(slot);
    const drawing = mode === "draw";

    if (polyGuides) {
      ctx.setLineDash([3, 5]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (polyGuides.x !== null) {
        ctx.moveTo(scaleX(polyGuides.x), 0);
        ctx.lineTo(scaleX(polyGuides.x), canvasSize.height);
      }
      if (polyGuides.y !== null) {
        ctx.moveTo(0, scaleY(polyGuides.y));
        ctx.lineTo(canvasSize.width, scaleY(polyGuides.y));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (polyEdit.door && points.length === 1 && polyCursor) {
      tracePolygon(doorZone(points[0], polyCursor), true);
      ctx.fillStyle = color + "33";
      ctx.fill();
      ctx.setLineDash([10, 6]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const preview = drawing && polyCursor ? [...points, polyCursor] : points;
    if (preview.length >= 3) {
      tracePolygon(preview, true);
      ctx.fillStyle = color + (drawing ? "22" : "44");
      ctx.fill();
      drawZoneType(preview, polyEdit.type, color);
    }
    if (points.length) {
      tracePolygon(points, !drawing);
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (drawing && points.length && polyCursor) {
      tracePolygon([points[points.length - 1], polyCursor], false);
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Side lengths, and "+" handles at the middle of each side when editing.
    const sides = drawing ? preview.length - 1 : points.length;
    for (let i = 0; i < sides; i++) {
      const a = preview[i];
      const b = preview[(i + 1) % preview.length];
      const [ax, ay, bx, by] = [scaleX(a[0]), scaleY(a[1]), scaleX(b[0]), scaleY(b[1])];
      const px = Math.hypot(bx - ax, by - ay);
      const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
      if (!drawing && px >= 44 && points.length < POLY_MAX_POINTS) {
        ctx.beginPath();
        ctx.arc(mx, my, 8, 0, 2 * Math.PI);
        ctx.fillStyle = "#252e44";
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(mx - 4, my);
        ctx.lineTo(mx + 4, my);
        ctx.moveTo(mx, my - 4);
        ctx.lineTo(mx, my + 4);
        ctx.strokeStyle = "#fff";
        ctx.stroke();
      }
      if (px >= 70) {
        const metres = `${(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1000).toFixed(2)} m`;
        drawLabel(metres, mx + ((by - ay) / px) * 30, my - ((bx - ax) / px) * 20, "#d5dcee", 12);
      }
    }

    points.forEach(([x, y], i) => {
      const closing = drawing && i === 0 && points.length >= 3;
      const strong = i === polyEdit.selected || i === polyEdit.hover;
      ctx.beginPath();
      ctx.arc(scaleX(x), scaleY(y), strong || closing ? 11 : 9, 0, 2 * Math.PI);
      ctx.fillStyle = i === polyEdit.selected || closing ? color : "#fff";
      ctx.fill();
      ctx.strokeStyle = i === polyEdit.selected || closing ? "#fff" : color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.font = "700 11px Ubuntu, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#1b2236";
      ctx.fillText(i + 1, scaleX(x), scaleY(y) + 0.5);
    });
  }

  // ---------- Pointer and keyboard ----------
  function polyVertexAt(pos, radius) {
    let best = null;
    let bestDistance = radius;
    polyEdit.points.forEach(([x, y], i) => {
      const d = Math.hypot(scaleX(x) - pos.x, scaleY(y) - pos.y);
      if (d <= bestDistance) [best, bestDistance] = [i, d];
    });
    return best;
  }

  // Index of the side whose "+" handle (or line) is under the pointer.
  function polySideAt(pos, radius) {
    const pts = polyEdit.points;
    if (polyEdit.mode !== "edit" || pts.length >= POLY_MAX_POINTS) return null;
    for (let i = 0; i < pts.length; i++) {
      const b = pts[(i + 1) % pts.length];
      const [ax, ay, bx, by] = [scaleX(pts[i][0]), scaleY(pts[i][1]), scaleX(b[0]), scaleY(b[1])];
      if (Math.hypot((ax + bx) / 2 - pos.x, (ay + by) / 2 - pos.y) <= radius) return i;
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((pos.x - ax) * (bx - ax) + (pos.y - ay) * (by - ay)) / len2));
      if (Math.hypot(ax + t * (bx - ax) - pos.x, ay + t * (by - ay) - pos.y) <= 5) return i;
    }
    return null;
  }

  // Pointer position in mm, lined up with nearby corners of any zone. Alt turns snapping off.
  function polySnap(pos, skipIndex, free) {
    const raw = [unscaleX(pos.x), unscaleY(pos.y)];
    const point = raw.map((v) => Math.round(v / 10) * 10);
    polyGuides = null;
    if (free) return point;
    const others = [
      ...polyEdit.points.filter((_, i) => i !== skipIndex),
      ...polygonZones.filter((z) => z.slot !== polyEdit.slot && !doorParent(z.door)).flatMap((z) => z.points),
    ];
    const snapped = [0, 1].map((a) => {
      let best = null;
      others.forEach((p) => {
        const d = Math.abs(p[a] - raw[a]);
        if (d * view.k <= POLY_SNAP_PX && (best === null || d < Math.abs(best - raw[a]))) best = p[a];
      });
      if (best !== null) point[a] = best;
      return best;
    });
    if (snapped[0] !== null || snapped[1] !== null) polyGuides = { x: snapped[0], y: snapped[1] };
    return point;
  }

  function zoneAt(pos) {
    const [x, y] = [unscaleX(pos.x), unscaleY(pos.y)];
    // Entry and exclusion zones often lie on top of a larger one: take the smallest
    const area = ({ points }) =>
      Math.abs(points.reduce((sum, [x1, y1], i) => {
        const [x2, y2] = points[(i + 1) % points.length];
        return sum + x1 * y2 - x2 * y1;
      }, 0));
    const hits = polygonZones.filter((z) => z.points.length >= 3 && pointInPolygon(x, y, z.points));
    return hits.length ? hits.sort((a, b) => area(a) - area(b))[0].slot : null;
  }

  function onPointerDown(e) {
    if (e.button === 1 || polySaving) return;
    const pos = getMousePos(e);
    if (e.button === 2) {
      if (polyEdit) deleteCorner(polyVertexAt(pos, 13));
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    polyPointers.set(e.pointerId, pos);
    if (polyPointers.size === 2) {
      const [a, b] = [...polyPointers.values()];
      polyGesture = { type: "pinch", distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    if (polyPointers.size > 2) return;
    // Keep the name / coordinate fields from swallowing the keyboard shortcuts.
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const radius = e.pointerType === "touch" ? 24 : 13;
    const base = { start: pos, last: pos, moved: false };
    polyGesture = { ...base, type: "pan" };
    if (calibration) {
      const end = calibration.saving || calibration.plan || calibration.recording || calibration.guide ? null : calibrationEndAt(pos, radius);
      if (end !== null) polyGesture = { ...base, type: "calibration", index: end };
      return;
    }
    if (!polyEdit) return;
    if (polyEdit.isDoor) {
      if (!polyEdit.door) return;
      const start = { ...polyEdit.door };
      const end = doorEndAt(pos, radius);
      if (end !== null) polyGesture = { ...base, type: "doorEnd", index: end, door: start };
      else if (pointInPolygon(unscaleX(pos.x), unscaleY(pos.y), polyEdit.points)) {
        const [p1, p2] = doorFrame(start, polyZone(start.zone).points);
        // Keep the grip: the door's centre moves as far as the pointer
        const grip = [(p1[0] + p2[0]) / 2 - unscaleX(pos.x), (p1[1] + p2[1]) / 2 - unscaleY(pos.y)];
        polyGesture = { ...base, type: "door", grip, door: start };
      }
      return;
    }
    const vertex = polyVertexAt(pos, radius);
    if (vertex !== null) {
      polyGesture = { ...base, type: "vertex", index: vertex };
    } else if (polyEdit.mode === "edit") {
      const side = polySideAt(pos, radius);
      if (side !== null) polyGesture = { ...base, type: "vertex", index: side + 1, insert: true };
      else if (pointInPolygon(unscaleX(pos.x), unscaleY(pos.y), polyEdit.points))
        polyGesture = { ...base, type: "shape", points: polyEdit.points.map((p) => [...p]) };
    }
  }

  function onPointerMove(e) {
    const pos = getMousePos(e);
    if (polyPointers.has(e.pointerId)) polyPointers.set(e.pointerId, pos);
    const g = polyGesture;

    if (g && g.type === "pinch") {
      if (polyPointers.size < 2) return;
      const [a, b] = [...polyPointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      view.x0 -= (mx - g.x) / view.k;
      view.y0 -= (my - g.y) / view.k;
      setViewMode(null);
      zoomView(distance / (g.distance || 1), mx, my);
      Object.assign(g, { distance, x: mx, y: my });
      return;
    }

    if (!g) {
      updateHover(pos, e);
      return;
    }
    if (!g.moved && Math.hypot(pos.x - g.start.x, pos.y - g.start.y) < 5) return;
    if (!g.moved) {
      g.moved = true;
      if (polyEdit && g.type !== "pan") polyRemember();
      if (polyEdit) g.before = shapeBefore();
      if (g.insert) polyEdit.points.splice(g.index, 0, polySnap(pos, null, e.altKey));
      if (g.type === "vertex") polyEdit.selected = g.index;
      if (g.insert) renderPolygonPanel();
    }
    if (g.type === "pan") {
      view.x0 -= (pos.x - g.last.x) / view.k;
      view.y0 -= (pos.y - g.last.y) / view.k;
      setViewMode(null);
      canvas.style.cursor = "grabbing";
    } else if (g.type === "calibration") {
      calibration.line[g.index] = calibrationPoint(pos);
      updateCalibrationFields();
    } else if (g.type === "door" || g.type === "doorEnd") {
      const point = [unscaleX(pos.x), unscaleY(pos.y)];
      if (g.type === "doorEnd") dragDoorEnd(g.index, point, g.door);
      else setDoor(doorAt([point[0] + g.grip[0], point[1] + g.grip[1]], g.door.width));
    } else if (g.type === "vertex") {
      polyEdit.points[g.index] = polySnap(pos, g.index, e.altKey);
      reattachDoors(g.before);
      updateCornerFields();
    } else {
      const dx = Math.round((pos.x - g.start.x) / view.k / 10) * 10;
      const dy = Math.round((pos.y - g.start.y) / view.k / 10) * 10;
      polyEdit.points = g.points.map(([x, y]) => [x + dx, y + dy]);
      updateCornerFields();
    }
    g.last = pos;
    drawVisualization();
  }

  function updateHover(pos, e) {
    if (calibration) {
      canvas.style.cursor =
        calibration.guide ? "grab" : calibrationEndAt(pos, 13) !== null ? "move" : calibration.line.length < 2 && !calibration.recording ? "crosshair" : "grab";
    } else if (!polyEdit) {
      polyHoverSlot = zoneAt(pos);
      canvas.style.cursor = polyHoverSlot !== null ? "pointer" : "grab";
    } else if (polyEdit.isDoor) {
      polyCursor = [unscaleX(pos.x), unscaleY(pos.y)];
      polyEdit.hover = polyEdit.door ? doorEndAt(pos, 13) : null;
      canvas.style.cursor = !polyEdit.door
        ? "pointer"
        : polyEdit.hover !== null || pointInPolygon(...polyCursor, polyEdit.points)
        ? "move"
        : "grab";
    } else {
      polyEdit.hover = polyVertexAt(pos, 13);
      if (polyEdit.mode === "draw") {
        const closing = polyEdit.hover === 0 && polyEdit.points.length >= 3;
        polyCursor = polySnap(pos, null, e.altKey);
        if (closing) [polyCursor, polyGuides] = [[...polyEdit.points[0]], null];
        canvas.style.cursor = closing ? "pointer" : "crosshair";
      } else {
        const inside = pointInPolygon(unscaleX(pos.x), unscaleY(pos.y), polyEdit.points);
        canvas.style.cursor =
          polyEdit.hover !== null ? "move" : polySideAt(pos, 13) !== null ? "copy" : inside ? "move" : "grab";
      }
    }
    drawVisualization();
  }

  function onPointerUp(e) {
    const pos = getMousePos(e);
    polyPointers.delete(e.pointerId);
    const g = polyGesture;
    if (!g) return;
    if (g.type === "pinch") {
      if (polyPointers.size === 0) polyGesture = null;
      return;
    }
    polyGesture = null;
    polyGuides = null;
    if (g.moved) {
      canvas.style.cursor = "";
      if (g.type === "calibration") setCalibrationLine(calibration.line);
      if (polyEdit) renderPolygonPanel();
      drawVisualization();
      return;
    }
    if (calibration) {
      const { line, recording, saving, plan, guide } = calibration;
      if (!guide && g.type === "pan" && line.length < 2 && !recording && !saving && !plan)
        setCalibrationLine([...line, calibrationPoint(pos)]);
      return;
    }
    // A press without movement is a click.
    if (!polyEdit) {
      const slot = zoneAt(pos);
      if (slot !== null) startPolygonEdit(slot);
      return;
    }
    if (polyEdit.isDoor) {
      if (polyEdit.door) return;
      const door = doorAt([unscaleX(pos.x), unscaleY(pos.y)], DOOR_WIDTH);
      if (!door) return;
      const { length } = wallOf(polyZone(door.zone).points, door.edge);
      polyRemember();
      setDoor({ ...door, width: Math.min(door.width, Math.floor(length)) });
      polyCursor = null;
      polyChanged();
      return;
    }
    if (polyEdit.mode === "draw") {
      const count = polyEdit.points.length;
      if (g.type === "vertex") {
        // First corner closes the shape; the last one is the second half of a double-click.
        if (count >= 3 && (g.index === 0 || g.index === count - 1)) finishDrawing();
        return;
      }
      if (count >= POLY_MAX_POINTS) {
        showToast(`A zone can have at most ${POLY_MAX_POINTS} corners.`, "warning");
        return;
      }
      polyRemember();
      polyEdit.points.push(polySnap(pos, null, e.altKey));
      polyGuides = null;
      polyCursor = null;
    } else if (g.insert) {
      polyRemember();
      const before = shapeBefore();
      polyEdit.points.splice(g.index, 0, [unscaleX(pos.x), unscaleY(pos.y)].map((v) => Math.round(v / 10) * 10));
      reattachDoors(before);
      polyEdit.selected = g.index;
    } else {
      polyEdit.selected = g.type === "vertex" ? g.index : null;
    }
    polyChanged();
  }

  function onPolygonKey(e) {
    if (calibration && e.key === "Escape" && !calibration.saving && !polyModalOpen()) endCalibration();
    if (!polyEdit || polySaving || polyModalOpen()) return;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
    if (e.key === "Escape") {
      e.preventDefault();
      cancelPolygonEdit();
    } else if (e.key === "Enter" && e.target.tagName !== "BUTTON") {
      e.preventDefault();
      if (typing) e.target.blur(); // commits a coordinate being typed
      if (polyEdit.mode === "draw") finishDrawing();
      else savePolygonZone();
    } else if (typing) {
      return;
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undoPolygonEdit();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (polyEdit.mode === "draw") undoPolygonEdit();
      else deleteCorner(polyEdit.selected);
    } else if (e.key.startsWith("Arrow") && polyEdit.selected !== null) {
      e.preventDefault();
      const step = e.shiftKey ? 100 : 10;
      polyRemember();
      const before = shapeBefore();
      const p = polyEdit.points[polyEdit.selected];
      if (e.key === "ArrowLeft") p[0] -= step;
      if (e.key === "ArrowRight") p[0] += step;
      if (e.key === "ArrowUp") p[1] -= step;
      if (e.key === "ArrowDown") p[1] += step;
      reattachDoors(before);
      updateCornerFields();
      renderToolbar();
      drawVisualization();
    }
  }

  function setupPolygonZones() {
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", (e) => {
      polyPointers.delete(e.pointerId);
      polyGesture = null;
      polyGuides = null;
      if (polyEdit) renderPolygonPanel();
      drawVisualization();
    });
    canvas.addEventListener("pointerleave", () => {
      if (polyGesture) return;
      polyHoverSlot = null;
      polyCursor = null;
      polyGuides = null;
      drawVisualization();
    });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const pos = getMousePos(e);
        zoomView(Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.002), pos.x, pos.y);
      },
      { passive: false }
    );
    const centreZoom = (f) => () => zoomView(f, canvasSize.width / 2, canvasSize.height / 2);
    document.getElementById("zoom-in").addEventListener("click", centreZoom(1.3));
    document.getElementById("zoom-out").addEventListener("click", centreZoom(1 / 1.3));
    document.getElementById("view-toggle").addEventListener("click", () => fitView(nextView() === "full"));
    document.getElementById("polygon-add").addEventListener("click", addPolygonZone);
    document.getElementById("door-add").addEventListener("click", addDoor);
    document.getElementById("calibrate-button").addEventListener("click", startCalibration);
    setupUsage();
    document.getElementById("radar-zones-copy").addEventListener("click", () => finishRadarZones(true));
    document.getElementById("radar-zones-skip").addEventListener("click", () => finishRadarZones(false));
    setupCardModal();
    document.addEventListener("keydown", onPolygonKey);
    window.addEventListener("beforeunload", (e) => polyDirty() && e.preventDefault());
    renderPolygonPanel();
    // Occupancy comes from the integration; refresh it periodically.
    setInterval(() => polyEdit === null && calibration === null && loadPolygonZones(), 5000);
    setInterval(tickClearTimes, 1000);
  }

  // ==========================
  // === Angle Calibration  ===
  // ==========================
  // Active calibration: { angle, start, flip, guide, line, recording, tracks, turnZones, saving, plan }.
  // `flip` swaps left and right compared to the saved Upside Down Mounting.
  // `guide` is the guided setup, or null when adjusting by hand.
  // `line` and all recorded positions are kept as the sensor sees them
  // (installation angle 0, saved mounting), so they stay valid while adjusting.
  let calibration = null;

  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const calibrationKey = () => `ld2450-calibration-line-${polyDevice}`;
  const angleEntity = () => settingsEntities.find((e) => e.id.endsWith("installation_angle"));
  const shownAngle = () => (calibration ? calibration.angle : installationAngle);

  // Same rotation as the firmware applies for the installation angle
  function rotatePoint([x, y], degrees) {
    const a = toRadians(degrees);
    return [x * Math.cos(a) + y * Math.sin(a), y * Math.cos(a) - x * Math.sin(a)];
  }

  const mirrorEntity = () =>
    settingsEntities.find(
      (e) => e.id.endsWith("upside_down_mounting") && ["on", "off"].includes(liveConnection.states.get(e.id)?.state)
    );
  const savedMirror = () => liveConnection.states.get(mirrorEntity()?.id)?.state === "on";
  const mirrorPoint = ([x, y], flip) => [flip ? -x : x, y];
  // Between positions as the sensor sees them and the map being previewed
  const toPreview = (p) => rotatePoint(mirrorPoint(p, calibration.flip), calibration.angle);
  const fromPreview = (p) => mirrorPoint(rotatePoint(p, -calibration.angle), calibration.flip);
  // Positions come with the saved settings applied; show them with the new ones
  const previewPoint = (p) => (calibration ? toPreview(rotatePoint(p, -calibration.start)) : p);
  const shownPoints = (points) => (calibration && calibration.turnZones ? points.map((p) => previewPoint(p)) : points);

  function startCalibration() {
    if (polyEdit || calibration || !polyLoaded || !angleEntity()) return;
    let line = [];
    try {
      line = JSON.parse(localStorage.getItem(calibrationKey())) || [];
    } catch {
      // unreadable: start without a line
    }
    calibration = {
      angle: installationAngle,
      start: installationAngle,
      flip: false,
      guide: newGuide(),
      line,
      recording: false,
      tracks: {},
      turnZones: polygonZones.some((z) => z.points.length >= 3),
      saving: false,
      plan: null,
    };
    polyHoverSlot = null;
    polyChanged();
  }

  // ---------- Guided setup ----------
  // Two walks tell everything: straight away from the sensor gives the angle,
  // to the person's own right shows whether left and right are swapped. Each
  // walk starts and ends standing still, so nothing has to be pressed meanwhile.
  const GUIDE_STILL_MS = 1500;
  const GUIDE_STILL_MM = 250;
  // step 1 or 2, or 3 once finished; tracks: [{ number, points: [{ p, t }], still }]
  const newGuide = () => ({ step: 1, running: false, tracks: [], message: "", heading: null, swapped: null });

  let guideAudio = null;
  // Heard or felt while walking, away from the screen
  function guideSignal(times) {
    if (navigator.vibrate) navigator.vibrate(Array(times * 2 - 1).fill(150));
    if (!guideAudio) return;
    for (let i = 0; i < times; i++) {
      const tone = guideAudio.createOscillator();
      const volume = guideAudio.createGain();
      volume.gain.value = 0.2;
      tone.frequency.value = 880;
      tone.connect(volume).connect(guideAudio.destination);
      tone.start(guideAudio.currentTime + i * 0.25);
      tone.stop(guideAudio.currentTime + i * 0.25 + 0.15);
    }
  }

  function startGuideStep() {
    const c = calibration;
    try {
      guideAudio = guideAudio || new AudioContext();
      guideAudio.resume();
    } catch {
      // no sound: the page still shows each step
    }
    Object.assign(c.guide, { running: true, tracks: [], message: "" });
    const timer = setInterval(() => {
      if (calibration !== c || !c.guide || !c.guide.running) clearInterval(timer);
      else checkGuide();
    }, 250);
    polyChanged();
  }

  function stopGuideStep() {
    Object.assign(calibration.guide, { running: false, message: "" });
    polyChanged();
  }

  const pointDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function recordGuide() {
    const { tracks } = calibration.guide;
    const t = performance.now();
    targets
      .filter((target) => target.active)
      .forEach(({ number, x, y }) => {
        const p = rotatePoint([x, y], -installationAngle);
        const away = (track) => pointDistance(track.points[track.points.length - 1].p, p);
        // The sensor may give the same person another target number
        let track =
          tracks.find((k) => k.number === number && away(k) < 2000) ||
          tracks.filter((k) => away(k) < 1000).sort((a, b) => away(a) - away(b))[0];
        if (!track) tracks.push((track = { points: [], still: null }));
        track.number = number;
        track.points.push({ p, t });
      });
  }

  function checkGuide() {
    const { guide } = calibration;
    const since = performance.now() - GUIDE_STILL_MS;
    for (const track of guide.tracks) {
      const { points } = track;
      const last = points.length - 1;
      if (points[0].t > since) continue;
      // Unchanged positions are not sent again, so the one before counts too
      let from = last;
      while (from > 0 && points[from].t > since) from--;
      if (!points.slice(from).every(({ p }) => pointDistance(p, points[last].p) <= GUIDE_STILL_MM)) continue;
      if (track.still === null) {
        const first = guide.tracks.every((k) => k.still === null);
        track.still = last;
        if (first) {
          guideSignal(1);
          renderPolygonPanel();
        }
      } else if (pointDistance(points[last].p, points[track.still].p) < 500) {
        track.still = last;
      } else {
        const problem = finishWalk(points.slice(track.still).map((q) => q.p));
        if (!problem) return;
        // Walk on from here
        track.still = last;
        if (guide.message !== problem) {
          guide.message = problem;
          renderPolygonPanel();
        }
      }
    }
  }

  // Uses a walk from one standstill to the next. Returns what was wrong with it, if anything.
  function finishWalk(points) {
    const c = calibration;
    const { guide } = c;
    const [a, b] = [points[0], points[points.length - 1]];
    // Too few positions for a fit, when the sensor reports slowly: use the ends
    const fit = fitLine(points) || { line: [a, b], length: pointDistance(a, b), spread: 0 };
    if (pointDistance(a, b) < (guide.step === 1 ? 1500 : 700))
      return `That was too short. Walk at least ${guide.step === 1 ? "2 m" : "1 m"}, then stand still.`;
    if (fit.spread > fit.length * 0.12) return "That was not straight enough. Try again from where you are.";
    const forward = (fit.line[1][0] - fit.line[0][0]) * (b[0] - a[0]) + (fit.line[1][1] - fit.line[0][1]) * (b[1] - a[1]) > 0;
    const [from, to] = forward ? fit.line : [fit.line[1], fit.line[0]];
    const heading = [to[0] - from[0], to[1] - from[1]];

    if (guide.step === 1) {
      if (Math.hypot(...b) - Math.hypot(...a) < 800) return "That was not away from the sensor. Stand near it, then walk away from it.";
      // The angle that makes this walk run straight down the map
      const angle = (Math.atan2(-heading[0], heading[1]) * 180) / Math.PI;
      if (Math.abs(angle) > 90) return "That was not away from the sensor. Stand near it, then walk away from it.";
      guide.heading = angle;
      c.flip = false;
      c.angle = Math.round(angle);
      setCalibrationLine(fit.line);
      guide.step = mirrorEntity() ? 2 : 3;
    } else {
      const [x, y] = rotatePoint(heading, guide.heading);
      if (Math.abs(x) < 1.2 * Math.abs(y)) return "That was not sideways. Face the sensor and walk to your right.";
      // On the map, the right of someone facing the sensor is to the right
      guide.swapped = x < 0;
      setCalibrationFlip(guide.swapped);
      guide.step = 3;
    }
    guide.running = false;
    guide.message = "";
    guideSignal(2);
    polyChanged();
    return null;
  }

  // Mirroring turns the line the other way, so the angle changes sides with it
  function setCalibrationFlip(flip) {
    if (flip !== calibration.flip) {
      calibration.flip = flip;
      calibration.angle = -calibration.angle;
    }
    updateCalibrationFields();
    drawVisualization();
  }

  function setGuided(on) {
    calibration.guide = on ? newGuide() : null;
    if (on) Object.assign(calibration, { angle: calibration.start, flip: false });
    polyChanged();
  }

  // What to do now, shown above the map
  function guideHelp() {
    const { step, running, tracks, message, swapped } = calibration.guide;
    if (step === 3) return "Done. Walk around and check that the map matches, then save.";
    if (!running)
      return step === 1
        ? "Stand about 1 m in front of the sensor, then press Start."
        : swapped === null
        ? "Now face the sensor, then press Start."
        : "";
    if (message) return message;
    if (!tracks.some((t) => t.still !== null)) return tracks.length ? "Stand still…" : "Looking for you…";
    return step === 1
      ? "Now walk 2 to 3 m straight away from the sensor, then stand still."
      : "Now walk 1 to 2 m to your right, facing the sensor, then stand still.";
  }

  function renderGuidePanel(panel, element) {
    const c = calibration;
    const { step } = c.guide;
    panel.append(
      element("p", "", "Two short walks set the sensor up. Take your phone along, and do it with nobody else in view. One beep means go, two mean done.")
    );
    const list = element("ol", "guide-steps");
    const steps = [
      ["Walk away from the sensor", "Keep parallel to the side walls. This sets the angle."],
      ["Walk to your right, facing the sensor", "This shows whether left and right are swapped."],
      ["Check and save", ""],
    ];
    if (!mirrorEntity()) steps.splice(1, 1);
    const current = !mirrorEntity() && step === 3 ? 2 : step;
    steps.forEach(([title, text], i) => {
      const item = element("li", i + 1 < current ? "past" : i + 1 === current ? "current" : "");
      if (i + 1 === current) item.setAttribute("aria-current", "step");
      item.append(element("strong", "", title));
      if (text) item.append(element("p", "", text));
      list.append(item);
    });
    panel.append(list);
    if (step !== 3) return;
    const result = element("p", "guide-result");
    result.setAttribute("aria-live", "polite");
    panel.append(result);
  }

  // Upside Down Mounting as it would be saved
  function renderMirrorField(panel, element, locked) {
    if (!mirrorEntity()) return;
    const label = element("label", "calibration-zones");
    const box = document.createElement("input");
    Object.assign(box, { type: "checkbox", id: "calibration-mirror", checked: savedMirror() !== calibration.flip, disabled: locked });
    box.addEventListener("change", () => setCalibrationFlip(box.checked !== savedMirror()));
    label.append(box, "Mounted upside down (swaps left and right)");
    panel.append(label);
  }

  function endCalibration() {
    calibration = null;
    polyGesture = null;
    canvas.style.cursor = "";
    polyChanged();
  }

  function setCalibrationLine(line) {
    calibration.line = line;
    if (line.length === 2) localStorage.setItem(calibrationKey(), JSON.stringify(line));
    else localStorage.removeItem(calibrationKey());
    polyChanged();
  }

  function setCalibrationAngle(angle) {
    calibration.angle = Math.max(-90, Math.min(90, Math.round(angle) || 0));
    updateCalibrationFields();
    drawVisualization();
  }

  // Direction of the line on the map in degrees, -90..90; 0 is horizontal
  function calibrationDirection() {
    const [[x1, y1], [x2, y2]] = calibration.line.map(toPreview);
    const degrees = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    return degrees > 90 ? degrees - 180 : degrees <= -90 ? degrees + 180 : degrees;
  }

  function straightenLine(target) {
    let turn = calibrationDirection() - target;
    if (turn > 90) turn -= 180;
    if (turn <= -90) turn += 180;
    let angle = calibration.angle + turn;
    if (Math.round(angle) > 90) angle -= 180;
    if (Math.round(angle) < -90) angle += 180;
    setCalibrationAngle(angle);
  }

  function recordCalibration() {
    targets
      .filter((t) => t.active)
      .forEach(({ number, x, y }) => {
        const track = (calibration.tracks[number] = calibration.tracks[number] || []);
        track.push(rotatePoint([x, y], -installationAngle));
      });
    const count = document.getElementById("calibration-count");
    if (count) count.textContent = calibrationTrack().length;
  }

  // The person walking is the target seen most
  const calibrationTrack = () =>
    Object.values(calibration.tracks).reduce((best, t) => (t.length > best.length ? t : best), []);

  // Best straight line through the points, leaving out the ones far off it
  function fitLine(points) {
    let kept = points;
    let fit = null;
    for (let round = 0; round < 4 && kept.length >= 5; round++) {
      const n = kept.length;
      const mx = kept.reduce((s, p) => s + p[0], 0) / n;
      const my = kept.reduce((s, p) => s + p[1], 0) / n;
      let [xx, xy, yy] = [0, 0, 0];
      kept.forEach(([x, y]) => {
        xx += (x - mx) ** 2;
        xy += (x - mx) * (y - my);
        yy += (y - my) ** 2;
      });
      const a = 0.5 * Math.atan2(2 * xy, xx - yy);
      const [dx, dy] = [Math.cos(a), Math.sin(a)];
      const off = ([x, y]) => Math.abs((y - my) * dx - (x - mx) * dy);
      const along = kept.map(([x, y]) => (x - mx) * dx + (y - my) * dy);
      const [from, to] = [Math.min(...along), Math.max(...along)];
      const spread = Math.sqrt(kept.reduce((s, p) => s + off(p) ** 2, 0) / n);
      fit = { line: [from, to].map((d) => [mx + d * dx, my + d * dy]), length: to - from, spread };
      kept = kept.filter((p) => off(p) <= Math.max(50, 2 * spread));
    }
    return fit;
  }

  function toggleCalibrationRecording() {
    if (!calibration.recording) {
      calibration.recording = true;
      calibration.tracks = {};
      polyChanged();
      return;
    }
    calibration.recording = false;
    const fit = fitLine(calibrationTrack());
    if (!fit || fit.length < 1000) {
      showToast("Not enough movement was seen. Walk at least 1 m along the wall and try again.", "warning");
      polyChanged();
    } else if (fit.spread > fit.length * 0.12) {
      showToast("That walk was not straight enough. Try again, keeping close to the wall.", "warning");
      polyChanged();
    } else {
      setCalibrationLine(fit.line);
    }
  }

  async function saveCalibration() {
    const c = calibration;
    if (!c || c.saving || c.recording || (c.guide && c.guide.step !== 3)) return;
    // Worked out once: a retry after a failure must not turn the zones twice.
    if (!c.plan) {
      const turned = c.turnZones && (c.angle !== c.start || c.flip) ? polygonZones.filter((z) => z.points.length >= 3) : [];
      c.plan = turned.map((z) => ({ slot: z.slot, points: shownPoints(z.points).map((p) => p.map(Math.round)) }));
    }
    c.saving = true;
    renderPolygonPanel();
    const entityId = angleEntity().id;
    const mirror = c.flip ? { id: mirrorEntity().id, state: savedMirror() ? "off" : "on" } : null;
    try {
      if (c.plan.length) await command("move", { device_id: polyDevice, zones: c.plan });
      if (mirror) await callService(`switch.turn_${mirror.state}`, { entity_id: mirror.id });
      await callService("number.set_value", { entity_id: entityId, value: c.angle });
      if (calibration !== c) return; // another device was selected
      c.plan.forEach(({ slot, points }) => (polyZone(slot).points = points));
      // Until Home Assistant reports the change
      const state = liveConnection.states.get(entityId);
      if (state) liveConnection.states.set(entityId, { ...state, state: String(c.angle) });
      if (mirror) {
        liveConnection.states.set(mirror.id, { ...liveConnection.states.get(mirror.id), state: mirror.state });
        if (c.line.length) setCalibrationLine(c.line.map((p) => mirrorPoint(p, true)));
      }
      installationAngle = c.angle;
      persistentDots = [];
      endCalibration();
      fitView();
      showToast(`Installation angle set to ${c.angle}°${mirror ? ", left and right swapped" : ""}`, "success");
    } catch (error) {
      c.saving = false;
      if (calibration !== c) return;
      renderPolygonPanel();
      showToast(`Could not save the calibration: ${errorText(error)}. Press Save to try again.`, "error");
    }
  }

  function renderCalibrationPanel(list) {
    const c = calibration;
    const locked = c.saving || c.plan !== null;
    const element = (tag, cls, text = "") => {
      const node = document.createElement(tag);
      node.className = cls;
      node.textContent = text;
      return node;
    };
    const panel = element("div", "calibration");
    panel.append(element("h2", "", c.guide ? "Set up the sensor" : "Adjust by hand"));
    if (c.guide) {
      renderGuidePanel(panel, element);
      if (c.guide.step === 3) renderMirrorField(panel, element, locked);
      renderTurnZonesField(panel, element, locked);
      list.replaceChildren(panel);
      updateCalibrationFields();
      return;
    }

    const mark = element("section", "");
    mark.append(
      element("h3", "", "1. Mark a straight wall"),
      element(
        "p",
        "",
        c.recording
          ? "Walk slowly along the wall, then press Stop."
          : c.line.length === 2
          ? "Drag the ends of the line to adjust it, or mark it again."
          : c.line.length === 1
          ? "Now click the other end of the wall on the map."
          : "Record yourself walking along a wall, or click its two ends on the map."
      )
    );
    const markActions = element("div", "notice-actions");
    markActions.append(
      polyButton(c.recording ? "Stop" : "Record a walk", toggleCalibrationRecording, {
        cls: c.recording || !c.line.length ? "primary" : "",
        disabled: locked,
      })
    );
    if (c.recording) {
      const seen = element("span", "calibration-seen", "Positions seen: ");
      const count = element("strong", "", calibrationTrack().length);
      count.id = "calibration-count";
      seen.append(count);
      markActions.append(seen);
    } else if (c.line.length) {
      markActions.append(polyButton("Clear line", () => setCalibrationLine([]), { disabled: locked }));
    }
    mark.append(markActions);

    const turn = element("section", "");
    turn.append(element("h3", "", "2. Turn it until the line is straight"));
    const row = element("div", "calibration-angle");
    [["range", "Installation angle slider"], ["number", "Installation angle in degrees"]].forEach(([type, label]) => {
      const input = document.createElement("input");
      Object.assign(input, { type, min: -90, max: 90, step: 1, disabled: locked, className: "calibration-value" });
      input.setAttribute("aria-label", label);
      input.addEventListener(type === "range" ? "input" : "change", () => setCalibrationAngle(Number(input.value)));
      row.append(input);
    });
    row.append("°");
    const status = element("p", "calibration-status");
    status.setAttribute("aria-live", "polite");
    const straighten = element("div", "notice-actions");
    const noLine = locked || c.recording || c.line.length !== 2;
    straighten.append(
      polyButton("Make vertical", () => straightenLine(90), { disabled: noLine }),
      polyButton("Make horizontal", () => straightenLine(0), { disabled: noLine })
    );
    turn.append(row, status, straighten);
    panel.append(mark, turn);
    renderMirrorField(panel, element, locked);
    renderTurnZonesField(panel, element, locked);
    list.replaceChildren(panel);
    updateCalibrationFields();
  }

  function renderTurnZonesField(panel, element, locked) {
    const c = calibration;
    if (c.guide && c.guide.step !== 3) return;
    if (polygonZones.some((z) => z.points.length >= 3)) {
      const label = element("label", "calibration-zones");
      const box = document.createElement("input");
      Object.assign(box, { type: "checkbox", checked: c.turnZones, disabled: locked });
      box.addEventListener("change", () => {
        c.turnZones = box.checked;
        drawVisualization();
      });
      label.append(box, "Turn my zones too, so they keep covering the same places");
      panel.append(label);
    }
  }

  function updateCalibrationFields() {
    document.querySelectorAll(".calibration-value").forEach((input) => (input.value = calibration.angle));
    const result = document.querySelector(".guide-result");
    if (result)
      result.textContent =
        `Installation angle: ${calibration.angle}°. ` +
        (!mirrorEntity()
          ? ""
          : calibration.flip
          ? "Left and right were swapped; saving corrects it."
          : calibration.guide.swapped === null
          ? "Left and right were not checked."
          : "Left and right are correct.");
    const status = document.querySelector(".calibration-status");
    if (!status) return;
    let straight = false;
    if (calibration.line.length === 2) {
      const direction = Math.abs(calibrationDirection());
      const off = Math.min(direction, 90 - direction);
      straight = off <= 0.51; // the angle has whole degrees
      status.textContent = straight ? "The line is straight." : `The line is ${off.toFixed(1)}° off.`;
    } else {
      status.textContent = "Without a line, use the grid as a guide.";
    }
    status.classList.toggle("straight", straight);
  }

  function renderCalibrationToolbar(bar) {
    const help = document.createElement("span");
    help.className = "edit-help";
    const { guide } = calibration;
    if (guide) help.setAttribute("aria-live", "polite");
    help.textContent = guide
      ? guideHelp()
      : calibration.recording
      ? "Recording. Walk along the wall."
      : "Turn the angle until the line runs along the grid.";
    const actions = document.createElement("span");
    actions.className = "edit-actions";
    const { saving, recording, plan } = calibration;
    if (guide && guide.step !== 3) {
      if (guide.running) actions.append(polyButton("Stop", stopGuideStep));
      else {
        if (guide.step === 1) actions.append(polyButton("Adjust by hand", () => setGuided(false)));
        else
          actions.append(
            polyButton("Skip", () => {
              guide.step = 3;
              polyChanged();
            })
          );
      }
      actions.append(polyButton("Cancel", endCalibration, { title: "Cancel (Esc)" }));
      if (!guide.running) actions.append(polyButton("Start", startGuideStep, { cls: "primary" }));
      bar.replaceChildren(help, actions);
      return;
    }
    const locked = saving || recording || plan !== null;
    if (guide)
      actions.append(
        polyButton("Do it again", () => setGuided(true), { disabled: locked }),
        polyButton("Adjust by hand", () => setGuided(false), { disabled: locked })
      );
    else actions.append(polyButton("Guided setup", () => setGuided(true), { disabled: locked }));
    actions.append(
      polyButton("Cancel", endCalibration, { disabled: saving, title: "Cancel (Esc)" }),
      polyButton(saving ? "Saving…" : "Save angle", saveCalibration, { cls: "primary", disabled: saving || recording })
    );
    bar.replaceChildren(help, actions);
  }

  function drawCalibration() {
    const at = (p) => {
      const [x, y] = toPreview(p);
      return [scaleX(x), scaleY(y)];
    };
    ctx.fillStyle = "rgba(255, 224, 130, 0.7)";
    const { guide } = calibration;
    (guide ? guide.tracks.map((t) => t.points.map((q) => q.p)) : Object.values(calibration.tracks)).forEach((track) =>
      track.forEach((p) => {
        ctx.beginPath();
        ctx.arc(...at(p), 3, 0, 2 * Math.PI);
        ctx.fill();
      })
    );
    const ends = calibration.line.map(at);
    if (ends.length === 2) {
      ctx.beginPath();
      ctx.moveTo(...ends[0]);
      ctx.lineTo(...ends[1]);
      ctx.strokeStyle = "#ffe082";
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ends.forEach((end) => {
      ctx.beginPath();
      ctx.arc(...end, 9, 0, 2 * Math.PI);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.strokeStyle = "#ffe082";
      ctx.lineWidth = 3;
      ctx.stroke();
    });
  }

  // Index of the end of the line under the pointer
  function calibrationEndAt(pos, radius) {
    const index = calibration.line.findIndex((p) => {
      const [x, y] = toPreview(p);
      return Math.hypot(scaleX(x) - pos.x, scaleY(y) - pos.y) <= radius;
    });
    return index < 0 ? null : index;
  }

  const calibrationPoint = (pos) => fromPreview([unscaleX(pos.x), unscaleY(pos.y)]);

  // On small screens Home Assistant's sidebar is opened from the page
  function setupMenuButton() {
    const button = document.getElementById("menu-button");
    const update = () => (button.hidden = !host.narrow);
    button.addEventListener("click", () => host.toggleMenu());
    host.onUpdate(update);
    update();
  }

  async function init() {
    setupMenuButton();
    handleDeviceSelection();
    setupMobileFullscreen();
    setupSettingsModal();
    setupPolygonZones();
    await fetchDevices(); // Fetch and populate devices
  }

  // ==========================
  // === Initialize the App ===
  // ==========================
  init();

  // Keep the canvas in step with its container (window resize, fullscreen)
  new ResizeObserver(updateCanvasSize).observe(document.getElementById("map"));
});
