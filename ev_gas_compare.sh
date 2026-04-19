#!/usr/bin/env bash
set -u

# Interactive EV charging vs gas cost comparison.
# Rates are assumed to be tax-included. Enter per-kWh pricing for energy-based
# chargers, even if the provider's UI loosely describes it as a kW price.

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
defaults_file="${EV_GAS_DEFAULTS_FILE:-$script_dir/ev_gas_defaults.conf}"
configs_dir="${EV_GAS_CONFIG_DIR:-$script_dir/ev_gas_configs}"

clean_number() {
  local value="$1"
  value="${value//,/}"
  value="${value//\$/}"
  value="${value//%/}"
  value="${value// /}"
  printf '%s' "$value"
}

is_number() {
  local value
  value="$(clean_number "$1")"
  [[ "$value" =~ ^([0-9]+([.][0-9]*)?|[.][0-9]+)$ ]]
}

trim() {
  local value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}

load_config_file() {
  local config_file="$1"
  local line key value

  if [[ ! -f "$config_file" ]]; then
    echo "Config file not found: $config_file" >&2
    return 1
  fi

  unset gas_price fuel_economy_l100 battery_kwh ev_range_km fuel_tank_l
  unset car_max_kw charger_kw billing_mode charge_rate_hr charge_rate_kwh

  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%%#*}"
    line="$(trim "$line")"
    [[ -z "$line" ]] && continue

    if [[ "$line" != *=* ]]; then
      echo "Skipping invalid config line: $line" >&2
      continue
    fi

    key="$(trim "${line%%=*}")"
    value="$(trim "${line#*=}")"
    value="${value#\"}"
    value="${value%\"}"
    value="${value#\'}"
    value="${value%\'}"

    case "$key" in
      gas_price) gas_price="$value" ;;
      fuel_economy_l100) fuel_economy_l100="$value" ;;
      battery_kwh) battery_kwh="$value" ;;
      ev_range_km) ev_range_km="$value" ;;
      fuel_tank_l) fuel_tank_l="$value" ;;
      car_max_kw) car_max_kw="$value" ;;
      charger_kw) charger_kw="$value" ;;
      billing_mode) billing_mode="$value" ;;
      charge_rate_hr) charge_rate_hr="$value" ;;
      charge_rate_kwh) charge_rate_kwh="$value" ;;
      *) echo "Ignoring unknown config key: $key" >&2 ;;
    esac
  done < "$config_file"

  validate_config "$config_file"
}

load_defaults() {
  if ! load_config_file "$defaults_file"; then
    exit 1
  fi
}

require_number_config() {
  local config_file="$1"
  local name="$2"
  local rule="$3"
  local value="${!name-}"

  value="$(clean_number "$value")"
  if [[ -z "$value" ]] || ! is_number "$value"; then
    echo "Invalid or missing numeric config value '$name' in $config_file." >&2
    return 1
  fi

  if [[ "$rule" == "positive" ]]; then
    if ! awk -v x="$value" 'BEGIN { exit !(x > 0) }'; then
      echo "Config value '$name' must be greater than 0 in $config_file." >&2
      return 1
    fi
  else
    if ! awk -v x="$value" 'BEGIN { exit !(x >= 0) }'; then
      echo "Config value '$name' must be 0 or greater in $config_file." >&2
      return 1
    fi
  fi

  printf -v "$name" '%s' "$value"
}

validate_config() {
  local config_file="$1"

  require_number_config "$config_file" gas_price nonnegative || return 1
  require_number_config "$config_file" fuel_economy_l100 positive || return 1
  require_number_config "$config_file" battery_kwh positive || return 1
  require_number_config "$config_file" ev_range_km positive || return 1
  require_number_config "$config_file" fuel_tank_l positive || return 1
  require_number_config "$config_file" car_max_kw positive || return 1
  require_number_config "$config_file" charger_kw positive || return 1
  require_number_config "$config_file" charge_rate_hr nonnegative || return 1
  require_number_config "$config_file" charge_rate_kwh nonnegative || return 1

  billing_mode="${billing_mode-}"
  billing_mode="${billing_mode,,}"
  case "$billing_mode" in
    hourly|hour|hr) billing_mode="hourly" ;;
    kwh|kw|energy) billing_mode="kwh" ;;
    *)
      echo "Config value 'billing_mode' must be hourly or kwh in $config_file." >&2
      return 1
      ;;
  esac
}

read_number() {
  local label="$1"
  local current="$2"
  local rule="$3"
  local input

  while true; do
    read -r -p "$label [$current]: " input
    input="$(clean_number "$input")"

    if [[ -z "$input" ]]; then
      printf '%s\n' "$current"
      return
    fi

    if ! is_number "$input"; then
      echo "Enter a number, for example 2.139 or 0.3360."
      continue
    fi

    if [[ "$rule" == "positive" ]]; then
      if awk -v x="$input" 'BEGIN { exit !(x > 0) }'; then
        printf '%s\n' "$input"
        return
      fi
      echo "Value must be greater than 0."
    else
      if awk -v x="$input" 'BEGIN { exit !(x >= 0) }'; then
        printf '%s\n' "$input"
        return
      fi
      echo "Value must be 0 or greater."
    fi
  done
}

pause_for_enter() {
  local _
  read -r -p "Press Enter to continue..." _
}

calculate_with_awk() {
  awk \
    -v gas_price="$gas_price" \
    -v fuel_economy="$fuel_economy_l100" \
    -v battery="$battery_kwh" \
    -v ev_range="$ev_range_km" \
    -v tank="$fuel_tank_l" \
    -v car_max="$car_max_kw" \
    -v charger="$charger_kw" \
    -v mode="$billing_mode" \
    -v rate_hr="$charge_rate_hr" \
    -v rate_kwh="$charge_rate_kwh" \
    "$@"
}

show_results() {
  calculate_with_awk '
    BEGIN {
      effective_kw = charger < car_max ? charger : car_max
      charge_hours = battery / effective_kw
      gas_liters_for_ev_range = fuel_economy * ev_range / 100
      gas_cost_for_ev_range = gas_liters_for_ev_range * gas_price

      if (mode == "hourly") {
        charge_cost = charge_hours * rate_hr
        billing_text = sprintf("$%.4f/hr", rate_hr)
      } else {
        charge_cost = battery * rate_kwh
        billing_text = sprintf("$%.4f/kWh", rate_kwh)
      }

      savings = gas_cost_for_ev_range - charge_cost
      breakeven_gas = charge_cost / gas_liters_for_ev_range
      gas_cost_per_100 = fuel_economy * gas_price
      ev_cost_per_100 = charge_cost / ev_range * 100
      full_tank_cost = tank * gas_price
      gas_tank_range = tank / fuel_economy * 100
      savings_per_100 = gas_cost_per_100 - ev_cost_per_100
      gas_margin = gas_price - breakeven_gas
      signed_savings = sprintf("%s$%.2f", savings >= 0 ? "+" : "-", savings >= 0 ? savings : -savings)
      signed_savings_per_100 = sprintf("%s$%.2f", savings_per_100 >= 0 ? "+" : "-", savings_per_100 >= 0 ? savings_per_100 : -savings_per_100)
      signed_margin = sprintf("%s$%.3f/L", gas_margin >= 0 ? "+" : "-", gas_margin >= 0 ? gas_margin : -gas_margin)

      if (savings > 0) {
        verdict = "CHARGING"
        verdict_line = sprintf("Charging saves $%.2f per %.2f km ($%.2f per 100 km).", savings, ev_range, savings_per_100)
      } else if (savings < 0) {
        verdict = "GAS"
        verdict_line = sprintf("Gas saves $%.2f per %.2f km ($%.2f per 100 km).", -savings, ev_range, -savings_per_100)
      } else {
        verdict = "TIE"
        verdict_line = "Charging and gas cost the same for this distance."
      }

      print ""
      print "================ EV vs Gas Dashboard ================"
      printf "Best option: %-8s | %s\n", verdict, verdict_line
      printf "Break-even:  $%.3f/L gas | Current: $%.3f/L | Margin: %s\n", breakeven_gas, gas_price, signed_margin
      print ""
      print "Cost Comparison"
      print "------------------------------------------------------"
      printf "%-20s %12s %12s\n", "Option", sprintf("%.0f km", ev_range), "100 km"
      printf "%-20s %12s %12s\n", "--------------------", "------------", "------------"
      printf "%-20s %12s %12s\n", "Charging", sprintf("$%.2f", charge_cost), sprintf("$%.2f", ev_cost_per_100)
      printf "%-20s %12s %12s\n", "Gas", sprintf("$%.2f", gas_cost_for_ev_range), sprintf("$%.2f", gas_cost_per_100)
      printf "%-20s %12s %12s\n", "Savings from EV", signed_savings, signed_savings_per_100
      print ""
      print "Charging Details"
      print "------------------------------------------------------"
      printf "%-28s %20s\n", "Billing", billing_text
      printf "%-28s %20s\n", "Charger / car limit", sprintf("%.2f / %.2f kW", charger, car_max)
      printf "%-28s %20s\n", "Effective power", sprintf("%.2f kW", effective_kw)
      printf "%-28s %20s\n", "Energy per full charge", sprintf("%.2f kWh", battery)
      printf "%-28s %20s\n", "Charge time", sprintf("%.2f hr", charge_hours)
      print ""
      print "Gas & Vehicle Details"
      print "------------------------------------------------------"
      printf "%-28s %20s\n", "Gas price", sprintf("$%.3f/L", gas_price)
      printf "%-28s %20s\n", "Fuel economy", sprintf("%.2f L/100 km", fuel_economy)
      printf "%-28s %20s\n", "Gas used for EV range", sprintf("%.3f L", gas_liters_for_ev_range)
      printf "%-28s %20s\n", "Battery / EV range", sprintf("%.2f kWh / %.2f km", battery, ev_range)
      printf "%-28s %20s\n", "Full tank cost", sprintf("$%.2f", full_tank_cost)
      printf "%-28s %20s\n", "Estimated gas tank range", sprintf("%.0f km", gas_tank_range)
      print "======================================================"
    }
  '
}

edit_gas_price() {
  gas_price="$(read_number "Gas price in dollars per litre" "$gas_price" nonnegative)"
}

edit_fuel_economy() {
  fuel_economy_l100="$(read_number "Fuel economy in L/100 km" "$fuel_economy_l100" positive)"
}

edit_vehicle_specs() {
  battery_kwh="$(read_number "Battery size in kWh" "$battery_kwh" positive)"
  ev_range_km="$(read_number "Pure EV range in km" "$ev_range_km" positive)"
  fuel_tank_l="$(read_number "Fuel tank size in litres" "$fuel_tank_l" positive)"
}

edit_charger_power() {
  charger_kw="$(read_number "Charger output in kW" "$charger_kw" positive)"
  car_max_kw="$(read_number "Car maximum AC intake in kW" "$car_max_kw" positive)"
}

edit_charging_price() {
  local choice

  echo ""
  echo "Choose charging billing mode:"
  echo "  1) Hourly price, e.g. 1.25 dollars/hr"
  echo "  2) Energy price, e.g. 0.3360 dollars/kWh"
  read -r -p "Mode [${billing_mode}]: " choice

  case "$choice" in
    1|hour|hourly|hr)
      billing_mode="hourly"
      charge_rate_hr="$(read_number "Charging price in dollars per hour" "$charge_rate_hr" nonnegative)"
      ;;
    2|kwh|kw|energy)
      billing_mode="kwh"
      charge_rate_kwh="$(read_number "Charging price in dollars per kWh" "$charge_rate_kwh" nonnegative)"
      ;;
    "")
      if [[ "$billing_mode" == "hourly" ]]; then
        charge_rate_hr="$(read_number "Charging price in dollars per hour" "$charge_rate_hr" nonnegative)"
      else
        charge_rate_kwh="$(read_number "Charging price in dollars per kWh" "$charge_rate_kwh" nonnegative)"
      fi
      ;;
    *)
      echo "No change made."
      pause_for_enter
      ;;
  esac
}

normalize_config_name() {
  local name

  name="$(trim "$1")"
  name="${name%.conf}"
  name="${name// /_}"
  name="${name//[^A-Za-z0-9._-]/_}"

  if [[ -z "$name" ]]; then
    return 1
  fi

  if [[ "$name" == .* ]]; then
    name="config_${name#.}"
  fi

  printf '%s.conf\n' "$name"
}

write_current_config() {
  local config_file="$1"

  {
    echo "# Saved config for ev_gas_compare.sh."
    echo "# Prices should be tax-included. Use dollars per kWh for energy billing."
    echo ""
    printf 'gas_price=%s\n' "$gas_price"
    printf 'fuel_economy_l100=%s\n' "$fuel_economy_l100"
    printf 'battery_kwh=%s\n' "$battery_kwh"
    printf 'ev_range_km=%s\n' "$ev_range_km"
    printf 'fuel_tank_l=%s\n' "$fuel_tank_l"
    echo ""
    printf 'car_max_kw=%s\n' "$car_max_kw"
    printf 'charger_kw=%s\n' "$charger_kw"
    echo ""
    echo "# Allowed values: hourly, kwh"
    printf 'billing_mode=%s\n' "$billing_mode"
    printf 'charge_rate_hr=%s\n' "$charge_rate_hr"
    printf 'charge_rate_kwh=%s\n' "$charge_rate_kwh"
  } > "$config_file"
}

save_current_config() {
  local raw_name filename config_file confirm

  if ! mkdir -p "$configs_dir"; then
    echo "Could not create config directory: $configs_dir"
    pause_for_enter
    return
  fi

  echo ""
  read -r -p "Save current configuration as: " raw_name

  if ! filename="$(normalize_config_name "$raw_name")"; then
    echo "Config name cannot be empty."
    pause_for_enter
    return
  fi

  config_file="$configs_dir/$filename"

  if [[ -e "$config_file" ]]; then
    read -r -p "$filename already exists. Overwrite? [y/N]: " confirm
    case "$confirm" in
      y|Y|yes|YES) ;;
      *)
        echo "Save cancelled."
        pause_for_enter
        return
        ;;
    esac
  fi

  if write_current_config "$config_file"; then
    echo "Saved configuration: $config_file"
  else
    echo "Could not save configuration: $config_file"
  fi

  pause_for_enter
}

load_saved_config() {
  local config_files=()
  local choice config_file display_name i
  local old_gas_price="$gas_price"
  local old_fuel_economy_l100="$fuel_economy_l100"
  local old_battery_kwh="$battery_kwh"
  local old_ev_range_km="$ev_range_km"
  local old_fuel_tank_l="$fuel_tank_l"
  local old_car_max_kw="$car_max_kw"
  local old_charger_kw="$charger_kw"
  local old_billing_mode="$billing_mode"
  local old_charge_rate_hr="$charge_rate_hr"
  local old_charge_rate_kwh="$charge_rate_kwh"

  if [[ -d "$configs_dir" ]]; then
    while IFS= read -r -d '' config_file; do
      config_files+=("$config_file")
    done < <(find "$configs_dir" -maxdepth 1 -type f -name '*.conf' -print0 | sort -z)
  fi

  if ((${#config_files[@]} == 0)); then
    echo ""
    echo "No saved configurations found in: $configs_dir"
    pause_for_enter
    return
  fi

  echo ""
  echo "Saved configurations:"
  for i in "${!config_files[@]}"; do
    display_name="${config_files[$i]##*/}"
    display_name="${display_name%.conf}"
    printf "  %d) %s\n" "$((i + 1))" "$display_name"
  done

  read -r -p "Choose a number or enter a config name: " choice

  if [[ "$choice" =~ ^[0-9]+$ ]] && ((choice >= 1 && choice <= ${#config_files[@]})); then
    config_file="${config_files[$((choice - 1))]}"
  else
    if ! display_name="$(normalize_config_name "$choice")"; then
      echo "No configuration selected."
      pause_for_enter
      return
    fi
    config_file="$configs_dir/$display_name"
  fi

  if load_config_file "$config_file"; then
    echo "Loaded configuration: $config_file"
  else
    gas_price="$old_gas_price"
    fuel_economy_l100="$old_fuel_economy_l100"
    battery_kwh="$old_battery_kwh"
    ev_range_km="$old_ev_range_km"
    fuel_tank_l="$old_fuel_tank_l"
    car_max_kw="$old_car_max_kw"
    charger_kw="$old_charger_kw"
    billing_mode="$old_billing_mode"
    charge_rate_hr="$old_charge_rate_hr"
    charge_rate_kwh="$old_charge_rate_kwh"
    echo "Configuration was not loaded; previous values were kept."
  fi

  pause_for_enter
}

reset_defaults() {
  load_defaults
}

load_charger_preset() {
  local choice

  echo ""
  echo "Charger presets:"
  echo '  1) Apartment: 6.79 kW, $0.3360/kWh'
  echo '  2) Public: 7.00 kW, $1.25/hr'
  echo '  3) Public faster: 7.68 kW, $1.25/hr'
  read -r -p "Choose a preset: " choice

  case "$choice" in
    1)
      charger_kw=6.79
      billing_mode="kwh"
      charge_rate_kwh=0.3360
      ;;
    2)
      charger_kw=7.0
      billing_mode="hourly"
      charge_rate_hr=1.25
      ;;
    3)
      charger_kw=7.68
      billing_mode="hourly"
      charge_rate_hr=1.25
      ;;
    *)
      echo "No preset loaded."
      pause_for_enter
      ;;
  esac
}

gas_price_sweep() {
  local start end step
  start="$(read_number "Start gas price in dollars/L" "1.00" nonnegative)"
  end="$(read_number "End gas price in dollars/L" "2.50" nonnegative)"
  step="$(read_number "Step size in dollars/L" "0.25" positive)"

  calculate_with_awk -v start="$start" -v end="$end" -v step="$step" '
    BEGIN {
      effective_kw = charger < car_max ? charger : car_max
      charge_hours = battery / effective_kw
      gas_liters = fuel_economy * ev_range / 100

      if (mode == "hourly") {
        charge_cost = charge_hours * rate_hr
      } else {
        charge_cost = battery * rate_kwh
      }

      breakeven = charge_cost / gas_liters
      printf "\nGas Price Sweep (%.2f km EV range)\n", ev_range
      printf "Charging cost: $%.2f | Break-even gas: $%.3f/L\n\n", charge_cost, breakeven
      printf "%10s %12s %12s %-10s\n", "Gas $/L", "Gas cost", "EV savings", "Cheaper"
      printf "%10s %12s %12s %-10s\n", "----------", "------------", "------------", "----------"

      if (start <= end) {
        for (price = start; price <= end + 0.000001; price += step) {
          gas_cost = gas_liters * price
          savings = gas_cost - charge_cost
          savings_text = sprintf("%s$%.2f", savings >= 0 ? "+" : "-", savings >= 0 ? savings : -savings)
          winner = savings > 0 ? "Charging" : (savings < 0 ? "Gas" : "Tie")
          printf "$%9.3f %12s %12s %-10s\n", price, sprintf("$%.2f", gas_cost), savings_text, winner
        }
      } else {
        for (price = start; price >= end - 0.000001; price -= step) {
          gas_cost = gas_liters * price
          savings = gas_cost - charge_cost
          savings_text = sprintf("%s$%.2f", savings >= 0 ? "+" : "-", savings >= 0 ? savings : -savings)
          winner = savings > 0 ? "Charging" : (savings < 0 ? "Gas" : "Tie")
          printf "$%9.3f %12s %12s %-10s\n", price, sprintf("$%.2f", gas_cost), savings_text, winner
        }
      }
      print ""
    }
  '
  pause_for_enter
}

charging_rate_sweep() {
  local start end step

  if [[ "$billing_mode" == "hourly" ]]; then
    start="$(read_number "Start charging price in dollars/hr" "0.50" nonnegative)"
    end="$(read_number "End charging price in dollars/hr" "3.00" nonnegative)"
    step="$(read_number "Step size in dollars/hr" "0.25" positive)"
  else
    start="$(read_number "Start charging price in dollars/kWh" "0.10" nonnegative)"
    end="$(read_number "End charging price in dollars/kWh" "0.75" nonnegative)"
    step="$(read_number "Step size in dollars/kWh" "0.05" positive)"
  fi

  calculate_with_awk -v start="$start" -v end="$end" -v step="$step" '
    BEGIN {
      effective_kw = charger < car_max ? charger : car_max
      charge_hours = battery / effective_kw
      gas_liters = fuel_economy * ev_range / 100
      gas_cost = gas_liters * gas_price
      unit = mode == "hourly" ? "$/hr" : "$/kWh"
      rate_header = sprintf("Rate (%s)", unit)

      printf "\nCharging Price Sweep (%.2f km EV range)\n", ev_range
      printf "Gas price: $%.3f/L | Gas cost for range: $%.2f\n\n", gas_price, gas_cost
      printf "%12s %13s %12s %15s %-10s\n", rate_header, "Charge cost", "EV savings", "Break-even", "Cheaper"
      printf "%12s %13s %12s %15s %-10s\n", "------------", "-------------", "------------", "---------------", "----------"

      if (start <= end) {
        for (rate = start; rate <= end + 0.000001; rate += step) {
          charge_cost = mode == "hourly" ? charge_hours * rate : battery * rate
          breakeven = charge_cost / gas_liters
          savings = gas_cost - charge_cost
          savings_text = sprintf("%s$%.2f", savings >= 0 ? "+" : "-", savings >= 0 ? savings : -savings)
          winner = savings > 0 ? "Charging" : (savings < 0 ? "Gas" : "Tie")
          printf "%12s %13s %12s %15s %-10s\n", sprintf("$%.4f", rate), sprintf("$%.2f", charge_cost), savings_text, sprintf("$%.3f/L", breakeven), winner
        }
      } else {
        for (rate = start; rate >= end - 0.000001; rate -= step) {
          charge_cost = mode == "hourly" ? charge_hours * rate : battery * rate
          breakeven = charge_cost / gas_liters
          savings = gas_cost - charge_cost
          savings_text = sprintf("%s$%.2f", savings >= 0 ? "+" : "-", savings >= 0 ? savings : -savings)
          winner = savings > 0 ? "Charging" : (savings < 0 ? "Gas" : "Tie")
          printf "%12s %13s %12s %15s %-10s\n", sprintf("$%.4f", rate), sprintf("$%.2f", charge_cost), savings_text, sprintf("$%.3f/L", breakeven), winner
        }
      }
      print ""
    }
  '
  pause_for_enter
}

show_sensitivity_menu() {
  local choice

  echo ""
  echo "Sensitivity tables:"
  echo "  1) Gas price sweep"
  echo "  2) Charging price sweep"
  read -r -p "Choose an option: " choice

  case "$choice" in
    1) gas_price_sweep ;;
    2) charging_rate_sweep ;;
    *) echo "No sweep selected."; pause_for_enter ;;
  esac
}

main_menu() {
  local choice

  while true; do
    show_results
    echo ""
    echo "Options:"
    echo "  1) Change gas price"
    echo "  2) Change fuel economy"
    echo "  3) Change battery, EV range, or fuel tank"
    echo "  4) Change charger output or car intake limit"
    echo "  5) Change charging billing mode or rate"
    echo "  6) Show sensitivity table"
    echo "  7) Load charger preset"
    echo "  8) Save current configuration"
    echo "  9) Load saved configuration"
    echo "  r) Reset defaults"
    echo "  q) Quit"
    read -r -p "Choose an option: " choice

    case "$choice" in
      1) edit_gas_price ;;
      2) edit_fuel_economy ;;
      3) edit_vehicle_specs ;;
      4) edit_charger_power ;;
      5) edit_charging_price ;;
      6) show_sensitivity_menu ;;
      7) load_charger_preset ;;
      8|s|S) save_current_config ;;
      9|l|L) load_saved_config ;;
      r|R) reset_defaults ;;
      q|Q) exit 0 ;;
      *) echo "Unknown option."; pause_for_enter ;;
    esac
  done
}

load_defaults
main_menu
