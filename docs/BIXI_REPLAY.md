# BIXI checkout-time replay

The browser desk includes a reproducible allocation comparison using adapted
extracts of public BIXI Montréal checkout records. The comparison is designed to
test whether approval-aware graph swaps can recover requests that a first-come
allocation blocks.

## Exact result

![Browser replay evidence: 78 first-come approvals versus 86 with approved swaps across 100 real checkout windows](evidence/bixi-replay.png)


| Window | Real checkouts | First-come approvals | With approved swaps | Recovered blocked requests | Displaced first-come approvals |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2014-04-15 to 2014-04-21 | 22 | 18 | 21 | 3 | 0 |
| 2014-04-22 to 2014-04-28 | 24 | 20 | 22 | 2 | 0 |
| 2014-05-01 to 2014-05-07 | 24 | 19 | 20 | 1 | 0 |
| 2014-05-08 to 2014-05-14 | 30 | 21 | 23 | 3 | 1 |
| **Total** | **100** | **78** | **86** | **9** | **1** |

Net gain: **8 additional approved requests** (`86 - 78`). Recovered and
displaced requests are reported separately because they are different policy
outcomes; the net gain is not presented as a count of recovered requests.

## Method and limits

- Only the BIXI checkout and return times are real. The extracts use four
  seven-day windows and keep checkouts from station 6214 with local starts
  before 06:00. The source, licence, SHA-256, extraction command and row
  provenance are documented in [examples/SOURCES.md](../examples/SOURCES.md).
- Kit assignments, stock, compatibility approvals, conflicts and policy
  outcomes are simulated. They describe neither BIXI inventory nor actual BIXI
  approvals.
- Each week starts independently with the same fixture stock. First-come uses
  the preferred route only; the alternative checks approved stocked routes
  without moving earlier allocations.
- The replay demonstrates the allocation mechanism on real timing pressure. It
  is not measured production impact and does not validate a real lending
  desk's bench approvals.

## Reproduce

```sh
npm ci
npm test -- --test-name-pattern='four BIXI weeks'
npm run build
CHROME_PATH=/path/to/chrome npm run test:browser
```

The browser test opens the built desk in Chrome, checks the weekly table,
checkout-clock replay and recovery receipts at desktop and mobile widths. In
the live desk, open **Week planner** and use the one-click judge week or import
the checked-in extracts.
