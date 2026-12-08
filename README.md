# Flux Deploy

A GitHub Action that deploys a Flux app specification to the Flux network, keeps the app current with the specification in your repository, and renews it before its term ends.

It deploys version 1 to 9 specifications through [`@runonflux/flux-apps-sdk`](https://github.com/RunOnFlux/flux-apps-sdk); [flux-spec](https://github.com/RunOnFlux/flux-spec) judges every specification. A version 9 specification deploys once the network accepts version 9.

## What a run does

1. Reads the specification and the app published under its name. A private app's published specification is sealed: the owner key reads it back in the clear from an ArcaneOS node.
2. Decides:
   - **register** — no app of this name is published;
   - **update** — the published specification differs, or is sealed when `private` says it should not be or the other way round (the run names every field that differs). An update made when fewer than `renew-days` days of its term are left renews the app too, in the same message;
   - **renew** — it is unchanged but fewer than `renew-days` days of its term are left;
   - **none** — it is unchanged with enough of its term left. Nothing is planned or paid.
3. Prices it, and writes the decision, the price and the payer's balance to the job summary. A version 1 to 8 specification is priced at the network's display price, the price the Flux Cloud dashboard shows.
4. In `deploy` mode, refuses anything costing more than `max-flux`, then signs the message, broadcasts it and pays for it. A free update (one the network prices at 0) is broadcast and not paid: the network pays it, and `txid` is empty.

**Every update restarts the app on every instance, changed or not.** A renewal is an update of the unchanged specification, so give the app a long term and let `renew-days` renew it rarely.

## Usage

Plan on pull requests, deploy on `main`:

```yaml
name: flux
on:
  pull_request:
  push:
    branches: [main]

jobs:
  flux:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: RunOnFlux/flux-deploy-action@v1
        with:
          spec: spec.json
          owner-key: ${{ secrets.FLUX_OWNER_KEY }}
          payment-key: ${{ secrets.FLUX_PAYMENT_KEY }}
          mode: ${{ github.event_name == 'push' && 'deploy' || 'plan' }}
          max-flux: '50'
```

Run it on a schedule as well and an unchanged app is renewed when its term runs low:

```yaml
on:
  schedule:
    - cron: '17 4 * * *'
```

On a chain other than mainnet, name its endpoints:

```yaml
- uses: RunOnFlux/flux-deploy-action@v1
  with:
    chain: labnet
    api-url: http://<a labnet node>:16127
    explorer-urls: http://<a labnet explorer>:3001
    owner-key: ${{ secrets.FLUX_OWNER_KEY }}
    payment-key: ${{ secrets.FLUX_PAYMENT_KEY }}
    mode: deploy
    max-flux: '50'
```

The payment key pays from its address in that chain's format: `t1...` on mainnet, `tm...` on labnet.

## Keys

Use a key pair dedicated to the app, not a personal wallet:

- `owner-key` — the WIF of the Flux ID that owns the app. Whoever holds it can change or cancel the app.
- `payment-key` — the WIF of the address that pays. Fund it with a few deployments' worth; the run reports its balance and refuses to deploy when it cannot pay.

Both are masked in the log. Store them as repository secrets.

## Inputs

| Input                                  | Default             |                                                                                                                           |
| -------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `spec`                                 | `spec.json`         | The specification document.                                                                                               |
| `owner-key`                            |                     | Required.                                                                                                                 |
| `payment-key`                          |                     | Required.                                                                                                                 |
| `mode`                                 | `plan`              | `plan` spends nothing; `deploy` pays.                                                                                     |
| `max-flux`                             |                     | The most FLUX one deployment may cost, fee included. Required to deploy.                                                  |
| `renew-days`                           | `7`                 | Renew the app once fewer days than this are left, by an update made then or by submitting it unchanged. `0` never renews. |
| `private`                              | `false`             | Seal the specification so only ArcaneOS nodes can read it.                                                                |
| `wait-minutes`                         | `0`                 | Minutes to wait, after paying, for the app to be accepted and running.                                                    |
| `chain`                                | `main`              | `main` or `labnet`.                                                                                                       |
| `api-url`, `node-url`, `explorer-urls` | mainnet's on `main` | The endpoints to use; `api-url` and `explorer-urls` are required on another chain.                                        |

## Outputs

| Output         |                                                                                         |
| -------------- | --------------------------------------------------------------------------------------- |
| `action`       | `register`, `update`, `renew` or `none`.                                                |
| `txid`         | The payment transaction (deploy mode); empty for a free update, which the network pays. |
| `message-hash` | The signed specification message (deploy mode).                                         |
| `paid-flux`    | FLUX paid (deploy mode).                                                                |

## Development

```sh
yarn install
yarn type-check && yarn lint && yarn format:check && yarn test
yarn build   # writes dist/, which the action runs and which is committed
yarn check:dist   # dist/ is what the build writes from this source
```

A release is a tag `vX.Y.Z` on `main`, and the major tag (`v1`) moved to it.
