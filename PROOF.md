# Judge proof

A shared-parts planning desk that shows when kits compete for stock.

[Open the zero-install browser desk](https://himanshu748.github.io/parts-counter/).

| Claim | Evidence | How to verify |
| --- | --- | --- |
| Real checkout-time replay recovers blocked requests without hiding displaced approvals. | [Open evidence](docs/BIXI_REPLAY.md) | Across 100 public BIXI checkout windows, first-come approves 78 and approved swaps approve 86; 9 blocked requests are recovered, 1 first-come approval is displaced, net +8. |

**Limits.** Only the checkout and return times are real. Kit assignments, stock, conflicts and approvals are simulated, so the replay demonstrates the allocation mechanism rather than BIXI operations or production impact.
