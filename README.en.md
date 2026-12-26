# paydrill

A fake payment provider that runs on your computer. It charges Pix and test cards, refunds, disputes, renews subscriptions, and delivers signed webhooks the way that causes trouble: twice, late, out of order or never. In attack mode it fires everything at once at your app and tells you whether it charged, credited or refunded twice.

No real money is involved. The API is its own and does not mimic any provider. The screen, the messages and the rest of the documentation are in Brazilian Portuguese. [Português](README.md)

![The simulator tape: on the left the order in which events were emitted, in the middle the order in which they arrived, on the right what the shop answered](site/midia/tela-fita.png)

## Your first webhook in five minutes

You need Node 24. The package is not on npm yet, so start from a clone:

```sh
git clone https://github.com/edsuuu/paydrill
cd paydrill
npm ci
node bin/paydrill.js --webhook http://127.0.0.1:4493/webhooks/paydrill
```

The first line printed is JSON with `url`, `api_key` and `webhook_secret`. In another terminal, copy the three values and start the example shop:

```sh
export PAYDRILL_URL=http://127.0.0.1:4490
export PAYDRILL_API_KEY=sk_sim_...
export PAYDRILL_WEBHOOK_SECRET=whsec_sim_...
node examples/loja-ts/main.ts
```

In a third terminal, buy with Pix and pay with the `charge_id` you get back:

```sh
curl -X POST http://127.0.0.1:4493/checkout -d '{"cart":"c1","method":"pix"}'
curl -X POST http://127.0.0.1:4490/_sim/charges/PASTE_CHARGE_ID/pay -H 'Content-Type: application/json' -d '{}'
```

Open `http://127.0.0.1:4490`: `charge.paid` is on the tape, accepted with status 200. The shop checked the signature and credited the order. Press key 2 or 3 on the screen, buy again, and watch the same webhook arrive twice or backwards.

To plug in your own app, see [docs/integracao.md](docs/integracao.md) (Laravel, Node and plain PHP).

## Delivery profiles

| `--profile` | What happens |
|---|---|
| `ordenado` | one delivery per event, in order (default) |
| `duplicado` | two copies of the same event at the same time |
| `atrasado` | leaves 30 seconds later |
| `fora-de-ordem` | collects 5 seconds of events and delivers them last to first |
| `nunca` | never leaves; you can resend it from the screen |
| `caos` | duplicates, delays, shuffles and drops, drawn from the seed |

## Test cards

Only the ten cards listed by `node bin/paydrill.js cards` are accepted: approved, five decline reasons, two that go through review, one that is disputed after 7 days and one that fails on renewal. Numbers start with `000000`, a range no issuer uses. Any other number is rejected and never logged.

## Attack mode

```sh
node bin/paydrill.js attack --config examples/loja-ts/paydrill.attack.json
```

Four attacks (duplicate webhook, out-of-order webhook, double charge, double refund), 30 rounds of 8 simultaneous requests each. Exit code 0: nothing doubled. 1: found something. 2: inconclusive. 64: bad configuration. Start the shop with `BUG=credito` to see a finding.

The attack asks your app how much it credited through a probe route that both libraries provide. The probe is a test route, answers signed requests only, and must not go to production.

## Repeating a session

Without `--seed` a seed is drawn and printed on the first line. With `--seed 42` identifiers and keys are the same on every start. **Reset your app's database before repeating a seed**, otherwise the app will correctly ignore events it has already seen.

## Known limits

- State lives in memory; without `--journal`, closing the simulator erases it.
- One process, for one computer. It is not a load-testing tool.
- Node 24 or newer, PHP 8.4 and Laravel 13. Other PHP and Laravel versions were not tested.
- If your app credits in a queue slower than `settle_ms` (250 ms by default), a double credit may land after the final read and go unseen.
- The attack does not log in. It sends the headers you configure.
- "No duplicates in 30 rounds" is not a guarantee. Races depend on timing.
- Not tested: Windows, screen readers, physical devices, and the probe inside Express. See [docs/validacao.md](docs/validacao.md).

## Security, contributing, license

It listens on `127.0.0.1` only and refuses targets outside your computer unless you pass `--allow-host`. Report vulnerabilities as described in [SECURITY.md](SECURITY.md). See [CONTRIBUTING.md](CONTRIBUTING.md) to help. Licensed under [Apache-2.0](LICENSE); third-party licenses in [docs/licencas-terceiros.md](docs/licencas-terceiros.md).
