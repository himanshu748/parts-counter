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

`week-bixi*.csv` are adapted extracts of
[Historique des déplacements](https://donnees.montreal.ca/dataset/bixi-historique-des-deplacements)
by **BIXI Montréal**, under [CC BY 4.0](CC-BY-4.0.txt). The
[2014 source ZIP](https://cdn.bixi.com/wp-content/uploads/2023/06/Historique-BIXI-2014.zip)
has SHA-256 `ee111ca0d141f8845d6416e5491a171d9a234ae4c6bbb2fb73b400460ed24a00`.
The extracts use four seven-day windows: April 15–21 and April 22–28 from
`BixiMontrealRentals2014/OD_2014-04.csv`, then May 1–7 and May 8–14 from
`BixiMontrealRentals2014/OD_2014-05.csv`. April 29–30 are not sampled so no
window spans two source files. Each keeps all checkouts from station 6214
with local starts before 06:00. Run `python examples/extract_bixi.py path/to/source.zip`
to regenerate. Each extract adds the one-based line number **in that month's
source CSV** (header is line 1) and retains only the
start/return times and station codes. Timestamps retain the source's minute
precision; a return at the same minute as a checkout does not overlap it.

Both allocations in each week use the same actual lending windows, ordered by
checkout time and then by source row. Each week starts independently with the
same fixture stock. The browser alternates the two fixture camera kits within
each week in that order; the kit assignments, stock, compatibility approvals, and policy
outcomes are simulated. They describe neither BIXI inventory nor actual BIXI
approvals. First-come uses the preferred route only; the alternative checks
approved stocked routes without moving earlier allocations.
