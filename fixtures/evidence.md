# Synthetic approval records

All model and stock IDs are fictional. These records define the expected
compatibility in the fixture; they are not claims about real hardware, actual
bench measurements, or USB-C compatibility in general.

## PC-D01

**Approved combination:** CAP-C → DESK-C, direct. **Mode:** UVC-VIDEO.
The fixture's acceptance criterion is that the specific capture bridge and host
combination supplies USB Video Class input without an adapter.

## PC-A01

**Approved combination:** CAP-A → HUB-3 → DESK-C. **Mode:** UVC-VIDEO.
The fixture approves this exact adapter model for this combination; another hub
or a cable with the same connectors is not covered by this record. H-02 and
H-03 are separate physical copies of HUB-3.

There is deliberately no approval record for CAP-X. Similar connector shape is
not evidence. Availability comes from the reservation graph, not these records.
