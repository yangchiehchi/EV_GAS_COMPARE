# EV vs Gas Calculator

This repository includes the original Bash calculator and a static PWA version that can be hosted on GitHub Pages.

## Run the PWA Locally

Serve the folder with any static web server:

```sh
python3 -m http.server 8000
```

Then open:

```text
http://localhost:8000/
```

The PWA reads startup defaults from `ev_gas_defaults.conf`, saves named configurations in browser storage, and can export or import `.conf` files using the same `key=value` format.

## Host on GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, open `Settings > Pages`.
3. Choose `Deploy from a branch`.
4. Select the branch and the repository root.
5. Save the Pages settings.

GitHub Pages will serve `index.html` directly. The included `.nojekyll` file keeps the static assets unchanged.

## Run the Bash CLI

```sh
./ev_gas_compare.sh
```

Smoke tests:

```sh
bash -n ev_gas_compare.sh
printf 'q\n' | bash ./ev_gas_compare.sh
printf '6\n1\n\n\n\n\nq\n' | EV_GAS_CONFIG_DIR=/tmp/ev-gas-test bash ./ev_gas_compare.sh
```
