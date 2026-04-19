(function () {
  "use strict";

  const DEFAULTS_PATH = "ev_gas_defaults.conf";
  const CURRENT_KEY = "evGasCompare.current.v1";
  const SAVED_KEY = "evGasCompare.savedConfigs.v1";
  const FIELD_KEYS = [
    "gas_price",
    "fuel_economy_l100",
    "battery_kwh",
    "ev_range_km",
    "fuel_tank_l",
    "car_max_kw",
    "charger_kw",
    "billing_mode",
    "charge_rate_hr",
    "charge_rate_kwh"
  ];
  const NUMBER_RULES = {
    gas_price: "nonnegative",
    fuel_economy_l100: "positive",
    battery_kwh: "positive",
    ev_range_km: "positive",
    fuel_tank_l: "positive",
    car_max_kw: "positive",
    charger_kw: "positive",
    charge_rate_hr: "nonnegative",
    charge_rate_kwh: "nonnegative"
  };
  const FALLBACK_DEFAULTS = {
    gas_price: 2.179,
    fuel_economy_l100: 11.86,
    battery_kwh: 14.36,
    ev_range_km: 42,
    fuel_tank_l: 70,
    car_max_kw: 7.2,
    charger_kw: 7.68,
    billing_mode: "hourly",
    charge_rate_hr: 1.25,
    charge_rate_kwh: 0.3360
  };
  const PRESETS = {
    apartment: {
      charger_kw: 6.79,
      billing_mode: "kwh",
      charge_rate_kwh: 0.3360
    },
    public: {
      charger_kw: 7.0,
      billing_mode: "hourly",
      charge_rate_hr: 1.25
    },
    "public-faster": {
      charger_kw: 7.68,
      billing_mode: "hourly",
      charge_rate_hr: 1.25
    }
  };

  const elements = {};
  let defaultConfig = { ...FALLBACK_DEFAULTS };
  let currentConfig = { ...FALLBACK_DEFAULTS };
  let currentResult = null;
  let deferredInstallPrompt = null;
  let lastChargingSweepMode = "";

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    collectElements();
    bindEvents();
    await loadDefaults();
    const draft = loadCurrentDraft();
    currentConfig = draft || { ...defaultConfig };
    setFormConfig(currentConfig);
    updateFromForm({ persist: false, forceSweepDefaults: true });
    refreshSavedConfigSelect();
    registerServiceWorker();
  }

  function collectElements() {
    for (const key of FIELD_KEYS) {
      elements[key] = document.getElementById(key);
    }

    Object.assign(elements, {
      calculatorForm: document.getElementById("calculatorForm"),
      installButton: document.getElementById("installButton"),
      storageStatus: document.getElementById("storageStatus"),
      resetDefaultsButton: document.getElementById("resetDefaultsButton"),
      verdictBand: document.getElementById("verdictBand"),
      verdictText: document.getElementById("verdictText"),
      verdictLine: document.getElementById("verdictLine"),
      metricChargeCost: document.getElementById("metricChargeCost"),
      metricChargePer100: document.getElementById("metricChargePer100"),
      metricGasCost: document.getElementById("metricGasCost"),
      metricGasPer100: document.getElementById("metricGasPer100"),
      metricSavings: document.getElementById("metricSavings"),
      metricSavingsPer100: document.getElementById("metricSavingsPer100"),
      metricBreakeven: document.getElementById("metricBreakeven"),
      metricMargin: document.getElementById("metricMargin"),
      rangeColumn: document.getElementById("rangeColumn"),
      costComparisonBody: document.getElementById("costComparisonBody"),
      chargingDetails: document.getElementById("chargingDetails"),
      gasDetails: document.getElementById("gasDetails"),
      configName: document.getElementById("configName"),
      saveConfigButton: document.getElementById("saveConfigButton"),
      savedConfigSelect: document.getElementById("savedConfigSelect"),
      loadConfigButton: document.getElementById("loadConfigButton"),
      deleteConfigButton: document.getElementById("deleteConfigButton"),
      exportConfigButton: document.getElementById("exportConfigButton"),
      importConfigInput: document.getElementById("importConfigInput"),
      gasTab: document.getElementById("gasTab"),
      chargingTab: document.getElementById("chargingTab"),
      gasSweepPanel: document.getElementById("gasSweepPanel"),
      chargingSweepPanel: document.getElementById("chargingSweepPanel"),
      gasSweepForm: document.getElementById("gasSweepForm"),
      gasSweepStart: document.getElementById("gasSweepStart"),
      gasSweepEnd: document.getElementById("gasSweepEnd"),
      gasSweepStep: document.getElementById("gasSweepStep"),
      gasSweepNote: document.getElementById("gasSweepNote"),
      gasSweepBody: document.getElementById("gasSweepBody"),
      chargingSweepForm: document.getElementById("chargingSweepForm"),
      chargingSweepStart: document.getElementById("chargingSweepStart"),
      chargingSweepEnd: document.getElementById("chargingSweepEnd"),
      chargingSweepStep: document.getElementById("chargingSweepStep"),
      chargingStartLabel: document.getElementById("chargingStartLabel"),
      chargingEndLabel: document.getElementById("chargingEndLabel"),
      chargingStepLabel: document.getElementById("chargingStepLabel"),
      chargingRateHeader: document.getElementById("chargingRateHeader"),
      chargingSweepNote: document.getElementById("chargingSweepNote"),
      chargingSweepBody: document.getElementById("chargingSweepBody")
    });
  }

  function bindEvents() {
    elements.calculatorForm.addEventListener("input", () => updateFromForm());
    elements.billing_mode.addEventListener("change", () => updateFromForm({ forceSweepDefaults: true }));
    elements.resetDefaultsButton.addEventListener("click", resetDefaults);
    elements.saveConfigButton.addEventListener("click", saveNamedConfig);
    elements.loadConfigButton.addEventListener("click", loadNamedConfig);
    elements.deleteConfigButton.addEventListener("click", deleteNamedConfig);
    elements.exportConfigButton.addEventListener("click", exportCurrentConfig);
    elements.importConfigInput.addEventListener("change", importConfigFile);
    elements.gasTab.addEventListener("click", () => setActiveTab("gas"));
    elements.chargingTab.addEventListener("click", () => setActiveTab("charging"));
    elements.gasSweepForm.addEventListener("submit", (event) => {
      event.preventDefault();
      renderGasSweep();
    });
    elements.chargingSweepForm.addEventListener("submit", (event) => {
      event.preventDefault();
      renderChargingSweep();
    });

    for (const button of document.querySelectorAll(".preset-button")) {
      button.addEventListener("click", () => applyPreset(button.dataset.preset));
    }

    globalThis.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      elements.installButton.hidden = false;
    });

    elements.installButton.addEventListener("click", async () => {
      if (!deferredInstallPrompt) {
        return;
      }
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      elements.installButton.hidden = true;
    });
  }

  async function loadDefaults() {
    try {
      const response = await fetch(DEFAULTS_PATH, { cache: "no-cache" });
      if (!response.ok) {
        throw new Error("Default config request failed.");
      }
      const text = await response.text();
      const parsed = parseConfigText(text);
      const validated = validateConfig({ ...FALLBACK_DEFAULTS, ...parsed });
      if (!validated.ok) {
        throw new Error("Default config is invalid.");
      }
      defaultConfig = validated.config;
      setStatus("Loaded defaults");
    } catch (_error) {
      defaultConfig = { ...FALLBACK_DEFAULTS };
      setStatus("Using built-in defaults");
    }
  }

  function updateFromForm(options = {}) {
    const validated = readFormConfig();
    if (!validated.ok) {
      setStatus("Fix highlighted inputs");
      return;
    }

    currentConfig = validated.config;
    currentResult = calculate(currentConfig);
    renderDashboard(currentResult);
    renderDetails(currentResult);

    if (options.persist !== false) {
      saveCurrentDraft(currentConfig);
    }

    updateChargingSweepDefaults(options.forceSweepDefaults === true);
    renderGasSweep();
    renderChargingSweep();
    setStatus("Updated");
  }

  function readFormConfig() {
    const raw = {};
    for (const key of FIELD_KEYS) {
      raw[key] = elements[key].value;
    }

    const validated = validateConfig(raw);
    for (const key of FIELD_KEYS) {
      const invalid = validated.errors.some((error) => error.key === key);
      elements[key].setAttribute("aria-invalid", invalid ? "true" : "false");
    }
    return validated;
  }

  function validateConfig(raw) {
    const errors = [];
    const config = {};

    for (const [key, rule] of Object.entries(NUMBER_RULES)) {
      const parsed = parseNumber(raw[key], rule);
      if (!parsed.ok) {
        errors.push({ key, message: parsed.message });
      } else {
        config[key] = parsed.value;
      }
    }

    const billingMode = normalizeBillingMode(raw.billing_mode);
    if (!billingMode) {
      errors.push({ key: "billing_mode", message: "Billing mode must be hourly or kwh." });
    } else {
      config.billing_mode = billingMode;
    }

    return {
      ok: errors.length === 0,
      config,
      errors
    };
  }

  function parseNumber(value, rule) {
    const cleaned = cleanNumber(String(value ?? ""));
    if (!isNumber(cleaned)) {
      return { ok: false, message: "Enter a number." };
    }

    const number = Number(cleaned);
    if (rule === "positive" && !(number > 0)) {
      return { ok: false, message: "Value must be greater than 0." };
    }
    if (rule !== "positive" && !(number >= 0)) {
      return { ok: false, message: "Value must be 0 or greater." };
    }
    return { ok: true, value: number };
  }

  function cleanNumber(value) {
    return value.replace(/[, $%]/g, "");
  }

  function isNumber(value) {
    return /^([0-9]+([.][0-9]*)?|[.][0-9]+)$/.test(value);
  }

  function normalizeBillingMode(value) {
    const mode = String(value ?? "").trim().toLowerCase();
    if (mode === "hourly" || mode === "hour" || mode === "hr") {
      return "hourly";
    }
    if (mode === "kwh" || mode === "kw" || mode === "energy") {
      return "kwh";
    }
    return "";
  }

  function parseConfigText(text) {
    const raw = {};
    const allowed = new Set(FIELD_KEYS);
    for (const originalLine of text.split(/\r?\n/)) {
      const line = originalLine.replace(/#.*$/, "").trim();
      if (!line || !line.includes("=")) {
        continue;
      }
      const separator = line.indexOf("=");
      const key = line.slice(0, separator).trim();
      let value = line.slice(separator + 1).trim();
      value = value.replace(/^"/, "").replace(/"$/, "");
      value = value.replace(/^'/, "").replace(/'$/, "");
      if (allowed.has(key)) {
        raw[key] = value;
      }
    }
    return raw;
  }

  function calculate(config) {
    const effectiveKw = Math.min(config.charger_kw, config.car_max_kw);
    const chargeHours = config.battery_kwh / effectiveKw;
    const gasLitersForEvRange = config.fuel_economy_l100 * config.ev_range_km / 100;
    const gasCostForEvRange = gasLitersForEvRange * config.gas_price;
    const chargeCost = config.billing_mode === "hourly"
      ? chargeHours * config.charge_rate_hr
      : config.battery_kwh * config.charge_rate_kwh;
    const billingText = config.billing_mode === "hourly"
      ? `${money(config.charge_rate_hr, 4)}/hr`
      : `${money(config.charge_rate_kwh, 4)}/kWh`;
    const savings = gasCostForEvRange - chargeCost;
    const breakevenGas = chargeCost / gasLitersForEvRange;
    const gasCostPer100 = config.fuel_economy_l100 * config.gas_price;
    const evCostPer100 = chargeCost / config.ev_range_km * 100;
    const fullTankCost = config.fuel_tank_l * config.gas_price;
    const gasTankRange = config.fuel_tank_l / config.fuel_economy_l100 * 100;
    const savingsPer100 = gasCostPer100 - evCostPer100;
    const gasMargin = config.gas_price - breakevenGas;

    let verdict = "TIE";
    let verdictLine = "Charging and gas cost the same for this distance.";
    if (savings > 0) {
      verdict = "CHARGING";
      verdictLine = `Charging saves ${money(savings)} per ${fixed(config.ev_range_km, 2)} km (${money(savingsPer100)} per 100 km).`;
    } else if (savings < 0) {
      verdict = "GAS";
      verdictLine = `Gas saves ${money(Math.abs(savings))} per ${fixed(config.ev_range_km, 2)} km (${money(Math.abs(savingsPer100))} per 100 km).`;
    }

    return {
      config,
      effectiveKw,
      chargeHours,
      gasLitersForEvRange,
      gasCostForEvRange,
      chargeCost,
      billingText,
      savings,
      breakevenGas,
      gasCostPer100,
      evCostPer100,
      fullTankCost,
      gasTankRange,
      savingsPer100,
      gasMargin,
      verdict,
      verdictLine
    };
  }

  function renderDashboard(result) {
    elements.verdictBand.classList.toggle("gas", result.verdict === "GAS");
    elements.verdictBand.classList.toggle("tie", result.verdict === "TIE");
    elements.verdictText.textContent = result.verdict;
    elements.verdictLine.textContent = result.verdictLine;
    elements.metricChargeCost.textContent = money(result.chargeCost);
    elements.metricChargePer100.textContent = `${money(result.evCostPer100)} / 100 km`;
    elements.metricGasCost.textContent = money(result.gasCostForEvRange);
    elements.metricGasPer100.textContent = `${money(result.gasCostPer100)} / 100 km`;
    elements.metricSavings.textContent = signedMoney(result.savings);
    elements.metricSavingsPer100.textContent = `${signedMoney(result.savingsPer100)} / 100 km`;
    elements.metricBreakeven.textContent = `${money(result.breakevenGas, 3)}/L`;
    elements.metricMargin.textContent = `Margin ${signedMoney(result.gasMargin, 3)}/L`;
  }

  function renderDetails(result) {
    elements.rangeColumn.textContent = `${fixed(result.config.ev_range_km, 0)} km`;
    elements.costComparisonBody.replaceChildren(
      tableRow(["Charging", money(result.chargeCost), money(result.evCostPer100)]),
      tableRow(["Gas", money(result.gasCostForEvRange), money(result.gasCostPer100)]),
      tableRow(["Savings from EV", signedMoney(result.savings), signedMoney(result.savingsPer100)], result.savings >= 0)
    );

    renderDefinitionList(elements.chargingDetails, [
      ["Billing", result.billingText],
      ["Charger / car limit", `${fixed(result.config.charger_kw, 2)} / ${fixed(result.config.car_max_kw, 2)} kW`],
      ["Effective power", `${fixed(result.effectiveKw, 2)} kW`],
      ["Energy per full charge", `${fixed(result.config.battery_kwh, 2)} kWh`],
      ["Charge time", `${fixed(result.chargeHours, 2)} hr`]
    ]);

    renderDefinitionList(elements.gasDetails, [
      ["Gas price", `${money(result.config.gas_price, 3)}/L`],
      ["Fuel economy", `${fixed(result.config.fuel_economy_l100, 2)} L/100 km`],
      ["Gas used for EV range", `${fixed(result.gasLitersForEvRange, 3)} L`],
      ["Battery / EV range", `${fixed(result.config.battery_kwh, 2)} kWh / ${fixed(result.config.ev_range_km, 2)} km`],
      ["Full tank cost", money(result.fullTankCost)],
      ["Estimated gas tank range", `${fixed(result.gasTankRange, 0)} km`]
    ]);
  }

  function tableRow(values, goodWhenSigned) {
    const row = document.createElement("tr");
    values.forEach((value, index) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      if (index > 0 && typeof goodWhenSigned === "boolean") {
        cell.className = goodWhenSigned ? "good" : "bad";
      }
      row.append(cell);
    });
    return row;
  }

  function renderDefinitionList(target, items) {
    target.replaceChildren();
    for (const [term, description] of items) {
      const dt = document.createElement("dt");
      dt.textContent = term;
      const dd = document.createElement("dd");
      dd.textContent = description;
      target.append(dt, dd);
    }
  }

  function setFormConfig(config) {
    for (const key of FIELD_KEYS) {
      if (key === "billing_mode") {
        elements[key].value = normalizeBillingMode(config[key]) || "hourly";
      } else {
        elements[key].value = displayConfigNumber(config[key], key);
      }
      elements[key].setAttribute("aria-invalid", "false");
    }
  }

  function displayConfigNumber(value, key) {
    const number = Number(value);
    if (key === "charge_rate_kwh") {
      return number.toFixed(4);
    }
    return trimFixed(number, 4);
  }

  function applyPreset(name) {
    const preset = PRESETS[name];
    if (!preset) {
      return;
    }
    const nextConfig = { ...currentConfig, ...preset };
    setFormConfig(nextConfig);
    updateFromForm({ forceSweepDefaults: true });
    setStatus("Preset loaded");
  }

  function resetDefaults() {
    setFormConfig(defaultConfig);
    updateFromForm({ forceSweepDefaults: true });
    setStatus("Defaults restored");
  }

  function saveCurrentDraft(config) {
    try {
      localStorage.setItem(CURRENT_KEY, JSON.stringify(config));
    } catch (_error) {
      setStatus("Browser storage unavailable");
    }
  }

  function loadCurrentDraft() {
    try {
      const raw = localStorage.getItem(CURRENT_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw);
      const validated = validateConfig({ ...defaultConfig, ...parsed });
      return validated.ok ? validated.config : null;
    } catch (_error) {
      return null;
    }
  }

  function getSavedConfigs() {
    try {
      const raw = localStorage.getItem(SAVED_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_error) {
      return {};
    }
  }

  function writeSavedConfigs(configs) {
    localStorage.setItem(SAVED_KEY, JSON.stringify(configs));
  }

  function saveNamedConfig() {
    const validated = readFormConfig();
    if (!validated.ok) {
      setStatus("Fix highlighted inputs before saving");
      return;
    }

    const filename = normalizeConfigName(elements.configName.value);
    if (!filename) {
      setStatus("Config name cannot be empty");
      return;
    }

    const configs = getSavedConfigs();
    if (configs[filename] && !globalThis.confirm(`${filename} already exists. Overwrite?`)) {
      setStatus("Save cancelled");
      return;
    }

    configs[filename] = {
      savedAt: new Date().toISOString(),
      config: validated.config
    };
    writeSavedConfigs(configs);
    refreshSavedConfigSelect(filename);
    setStatus(`Saved ${filename}`);
  }

  function loadNamedConfig() {
    const filename = elements.savedConfigSelect.value;
    const configs = getSavedConfigs();
    if (!filename || !configs[filename]) {
      setStatus("No saved configuration selected");
      return;
    }

    const stored = configs[filename].config || configs[filename];
    const validated = validateConfig({ ...defaultConfig, ...stored });
    if (!validated.ok) {
      setStatus("Saved configuration is invalid");
      return;
    }

    setFormConfig(validated.config);
    updateFromForm({ forceSweepDefaults: true });
    setStatus(`Loaded ${filename}`);
  }

  function deleteNamedConfig() {
    const filename = elements.savedConfigSelect.value;
    const configs = getSavedConfigs();
    if (!filename || !configs[filename]) {
      setStatus("No saved configuration selected");
      return;
    }
    if (!globalThis.confirm(`Delete ${filename}?`)) {
      setStatus("Delete cancelled");
      return;
    }
    delete configs[filename];
    writeSavedConfigs(configs);
    refreshSavedConfigSelect();
    setStatus(`Deleted ${filename}`);
  }

  function refreshSavedConfigSelect(selectedName = "") {
    const configs = getSavedConfigs();
    const names = Object.keys(configs).sort((a, b) => a.localeCompare(b));
    elements.savedConfigSelect.replaceChildren();

    if (names.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No saved configurations";
      elements.savedConfigSelect.append(option);
      elements.loadConfigButton.disabled = true;
      elements.deleteConfigButton.disabled = true;
      return;
    }

    for (const name of names) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name.replace(/\.conf$/, "");
      elements.savedConfigSelect.append(option);
    }
    if (selectedName) {
      elements.savedConfigSelect.value = selectedName;
    }
    elements.loadConfigButton.disabled = false;
    elements.deleteConfigButton.disabled = false;
  }

  function normalizeConfigName(value) {
    let name = String(value ?? "").trim();
    name = name.replace(/\.conf$/, "");
    name = name.replace(/ /g, "_");
    name = name.replace(/[^A-Za-z0-9._-]/g, "_");
    if (!name) {
      return "";
    }
    if (name.startsWith(".")) {
      name = `config_${name.slice(1)}`;
    }
    return `${name}.conf`;
  }

  function exportCurrentConfig() {
    const validated = readFormConfig();
    if (!validated.ok) {
      setStatus("Fix highlighted inputs before exporting");
      return;
    }

    const filename = normalizeConfigName(elements.configName.value) || "ev_gas_current.conf";
    const blob = new Blob([serializeConfig(validated.config)], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus(`Exported ${filename}`);
  }

  function serializeConfig(config) {
    const lines = [
      "# Saved config for EV vs Gas Calculator.",
      "# Prices should be tax-included. Use dollars per kWh for energy billing.",
      "",
      `gas_price=${trimFixed(config.gas_price, 4)}`,
      `fuel_economy_l100=${trimFixed(config.fuel_economy_l100, 4)}`,
      `battery_kwh=${trimFixed(config.battery_kwh, 4)}`,
      `ev_range_km=${trimFixed(config.ev_range_km, 4)}`,
      `fuel_tank_l=${trimFixed(config.fuel_tank_l, 4)}`,
      "",
      `car_max_kw=${trimFixed(config.car_max_kw, 4)}`,
      `charger_kw=${trimFixed(config.charger_kw, 4)}`,
      "",
      "# Allowed values: hourly, kwh",
      `billing_mode=${config.billing_mode}`,
      `charge_rate_hr=${trimFixed(config.charge_rate_hr, 4)}`,
      `charge_rate_kwh=${config.charge_rate_kwh.toFixed(4)}`
    ];
    return `${lines.join("\n")}\n`;
  }

  function importConfigFile(event) {
    const file = event.target.files[0];
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseConfigText(String(reader.result || ""));
      const validated = validateConfig(parsed);
      if (!validated.ok) {
        setStatus("Imported config is invalid or incomplete");
        event.target.value = "";
        return;
      }
      setFormConfig(validated.config);
      updateFromForm({ forceSweepDefaults: true });
      elements.configName.value = file.name.replace(/\.conf$/, "");
      event.target.value = "";
      setStatus(`Imported ${file.name}`);
    };
    reader.onerror = () => {
      setStatus("Could not read config file");
      event.target.value = "";
    };
    reader.readAsText(file);
  }

  function setActiveTab(tab) {
    const isGas = tab === "gas";
    elements.gasTab.classList.toggle("active", isGas);
    elements.gasTab.setAttribute("aria-selected", isGas ? "true" : "false");
    elements.chargingTab.classList.toggle("active", !isGas);
    elements.chargingTab.setAttribute("aria-selected", isGas ? "false" : "true");
    elements.gasSweepPanel.classList.toggle("active", isGas);
    elements.chargingSweepPanel.classList.toggle("active", !isGas);
    elements.gasSweepPanel.hidden = !isGas;
    elements.chargingSweepPanel.hidden = isGas;
  }

  function updateChargingSweepDefaults(force) {
    const mode = currentConfig.billing_mode;
    const changedMode = lastChargingSweepMode !== mode;
    const unit = mode === "hourly" ? "dollars/hr" : "dollars/kWh";
    elements.chargingStartLabel.textContent = `Start charging price in ${unit}`;
    elements.chargingEndLabel.textContent = `End charging price in ${unit}`;
    elements.chargingStepLabel.textContent = `Step size in ${unit}`;
    elements.chargingRateHeader.textContent = mode === "hourly" ? "Rate ($/hr)" : "Rate ($/kWh)";

    if (force || changedMode || !elements.chargingSweepStart.value) {
      if (mode === "hourly") {
        elements.chargingSweepStart.value = "0.50";
        elements.chargingSweepEnd.value = "3.00";
        elements.chargingSweepStep.value = "0.25";
      } else {
        elements.chargingSweepStart.value = "0.10";
        elements.chargingSweepEnd.value = "0.75";
        elements.chargingSweepStep.value = "0.05";
      }
    }
    lastChargingSweepMode = mode;
  }

  function renderGasSweep() {
    if (!currentResult) {
      return;
    }
    const values = readSweepValues(elements.gasSweepStart, elements.gasSweepEnd, elements.gasSweepStep, "gas");
    elements.gasSweepNote.classList.toggle("error", !values.ok);
    if (!values.ok) {
      elements.gasSweepNote.textContent = values.message;
      elements.gasSweepBody.replaceChildren();
      return;
    }

    const rows = makeSweepRange(values.start, values.end, values.step);
    const result = currentResult;
    elements.gasSweepNote.textContent = `Gas Price Sweep (${fixed(result.config.ev_range_km, 2)} km EV range). Charging cost: ${money(result.chargeCost)} | Break-even gas: ${money(result.breakevenGas, 3)}/L${rows.truncated ? " | Table limited to 2000 rows" : ""}`;
    elements.gasSweepNote.classList.remove("error");
    elements.gasSweepBody.replaceChildren(...rows.values.map((price) => {
      const gasCost = result.gasLitersForEvRange * price;
      const savings = gasCost - result.chargeCost;
      const winner = winnerName(savings);
      return tableRow([
        money(price, 3),
        money(gasCost),
        signedMoney(savings),
        winner
      ], savings >= 0);
    }));
  }

  function renderChargingSweep() {
    if (!currentResult) {
      return;
    }
    const values = readSweepValues(elements.chargingSweepStart, elements.chargingSweepEnd, elements.chargingSweepStep, "charging");
    elements.chargingSweepNote.classList.toggle("error", !values.ok);
    if (!values.ok) {
      elements.chargingSweepNote.textContent = values.message;
      elements.chargingSweepBody.replaceChildren();
      return;
    }

    const rows = makeSweepRange(values.start, values.end, values.step);
    const result = currentResult;
    elements.chargingSweepNote.textContent = `Charging Price Sweep (${fixed(result.config.ev_range_km, 2)} km EV range). Gas price: ${money(result.config.gas_price, 3)}/L | Gas cost for range: ${money(result.gasCostForEvRange)}${rows.truncated ? " | Table limited to 2000 rows" : ""}`;
    elements.chargingSweepNote.classList.remove("error");
    elements.chargingSweepBody.replaceChildren(...rows.values.map((rate) => {
      const chargeCost = result.config.billing_mode === "hourly"
        ? result.chargeHours * rate
        : result.config.battery_kwh * rate;
      const breakeven = chargeCost / result.gasLitersForEvRange;
      const savings = result.gasCostForEvRange - chargeCost;
      const winner = winnerName(savings);
      return tableRow([
        money(rate, 4),
        money(chargeCost),
        signedMoney(savings),
        `${money(breakeven, 3)}/L`,
        winner
      ], savings >= 0);
    }));
  }

  function readSweepValues(startInput, endInput, stepInput, label) {
    const start = parseNumber(startInput.value, "nonnegative");
    const end = parseNumber(endInput.value, "nonnegative");
    const step = parseNumber(stepInput.value, "positive");
    startInput.setAttribute("aria-invalid", start.ok ? "false" : "true");
    endInput.setAttribute("aria-invalid", end.ok ? "false" : "true");
    stepInput.setAttribute("aria-invalid", step.ok ? "false" : "true");
    if (!start.ok || !end.ok || !step.ok) {
      return { ok: false, message: `Enter valid ${label} sweep numbers.` };
    }
    return {
      ok: true,
      start: start.value,
      end: end.value,
      step: step.value
    };
  }

  function makeSweepRange(start, end, step) {
    const values = [];
    const epsilon = 0.000001;
    const ascending = start <= end;
    let index = 0;
    let truncated = false;

    while (values.length < 2000) {
      const value = ascending ? start + index * step : start - index * step;
      if (ascending && value > end + epsilon) {
        break;
      }
      if (!ascending && value < end - epsilon) {
        break;
      }
      values.push(value);
      index += 1;
    }

    const nextValue = ascending ? start + index * step : start - index * step;
    if ((ascending && nextValue <= end + epsilon) || (!ascending && nextValue >= end - epsilon)) {
      truncated = true;
    }

    return { values, truncated };
  }

  function winnerName(savings) {
    if (savings > 0) {
      return "Charging";
    }
    if (savings < 0) {
      return "Gas";
    }
    return "Tie";
  }

  function money(value, decimals = 2) {
    return `$${Number(value).toFixed(decimals)}`;
  }

  function signedMoney(value, decimals = 2) {
    const sign = value >= 0 ? "+" : "-";
    return `${sign}${money(Math.abs(value), decimals)}`;
  }

  function fixed(value, decimals) {
    return Number(value).toFixed(decimals);
  }

  function trimFixed(value, decimals) {
    return Number(value).toFixed(decimals).replace(/\.?0+$/, "");
  }

  function setStatus(message) {
    elements.storageStatus.textContent = message;
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) {
      return;
    }
    navigator.serviceWorker.register("service-worker.js").catch(() => {
      setStatus("Offline cache unavailable");
    });
  }
})();
