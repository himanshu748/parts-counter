# Public inventory import example

The scanner model and a listed quantity of one come from the budget table in
[Scanner for Gujarati Wikimedia Projects](https://meta.wikimedia.org/wiki/Grants:Project/Rapid/Scanner_for_Gujarati_Wikimedia_Projects#Budget)
by [Meta-Wiki contributors](https://meta.wikimedia.org/w/index.php?title=Grants:Project/Rapid/Scanner_for_Gujarati_Wikimedia_Projects&action=history).
The source text is available under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) under
[Wikimedia's licensing terms](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use#7._Licensing_of_Content).
Only inventory facts were mapped into Parts Counter's schema. The host, asset
ID, and proposed checkout workflow are example values. The source does not
verify live inventory, software, host compatibility, or approvals, so this
import intentionally returns **Compatibility unknown**. Populate local asset
IDs and add an approval only after reviewing exact combination evidence.

## Weekly allocation replay

`week-wikimania.csv` uses eight session titles from the
[Wikimania 2024 program](https://wikimania.wikimedia.org/wiki/2024:Program)
([contributors](https://wikimania.wikimedia.org/w/index.php?title=2024:Program&action=history),
CC BY-SA 4.0). These are real sessions, not real checkout records. The loan
windows, kit requests, stock, and compatibility records are modeled; they do
not assert that these sessions borrowed equipment. Both allocations process
the same rows by loan start, then request ID. The alternative looks for an
approved free route for a blocked row without moving earlier allocations.
