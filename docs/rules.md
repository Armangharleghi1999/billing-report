# How payments are labelled

Every payment gets a **category** (Groceries, Rent & mortgage, Money from
people…), and the category decides which **pot** it counts against. This page
explains how that works today. The full design, with the reasons behind it,
is in [rules-v2-design.md](rules-v2-design.md).

Code: [`app/labelling/`](../backend/app/labelling/)

## 1. Label states

Each payment (and Apple Pay tap) is in one of three states:

| State | Meaning | Where it shows |
| --- | --- | --- |
| **Confirmed** | You chose it, or a rule or the merchant's usual category gave it | Its category everywhere |
| **Suggested** | A good guess (the UK merchant list, a similar payment) | **To review**, as "Groceries?" |
| **Unknown** | Nothing recognised it | **To review**, with *Choose a category* |

Unconfirmed spending counts in the default pot (Everything else) and shows as
its own **To review** slice in charts and budgets until you confirm it.
Unconfirmed money in counts in no pot.

## 2. The pipeline

1. **Clean** the description, one cleaner per source (Lunch Flow, Chase,
   Amex, Barclays): strip card numbers, locations, processor prefixes.
2. **Find the merchant or payee.** A merchant is an entity with aliases, so
   "SAINSBURYS S/MKTS" and "Sainsbury's Local" are one merchant.
3. **Spot transfers** between your own accounts (pairs of equal and
   opposite payments, card repayments, your own name).
4. **Categorise**, first match wins:
   1. a category you set by hand on this payment;
   2. a **rule** (conditions on merchant, amount, direction, text; the most
      specific wins);
   3. the merchant's **usual category** (separate ones for money out and
      money in);
   4. a suggestion from the UK merchant list or similar past payments;
   5. nothing: unknown.
5. **Choose the pot**: a split or a pot you chose by hand; else the pot that
   owns the category; else the default pot.

Some merchants sell all sorts (Amazon, PayPal, a bare "Stripe"), so they are
**checked every time**: they never get a usual category, and each payment
waits in To review, where you can split it across pots.

## 3. Correcting a label

Change a category in **To review** or on **Transactions** (*More…*) and
choose how far it reaches:

- **Just this one**: only this payment. Rescans keep it.
- **This and future**: the merchant's usual category from now on. Earlier
  payments you confirmed keep theirs.
- **Past and future**: every payment from the merchant, after a preview where
  you can untick any to leave alone.
- For money in: **Only when it's £X** (a rule for that payer and amount) or
  **Always for this payer**.

Every change relabels all payments (about a second for a few thousand).

## 4. Rules

Rules are for when the merchant alone isn't enough: "money in from A Flatmate
with RENT in the description: 80% Rent & mortgage, 20% Bills", or "a payment
platform, within an amount range: Rent & mortgage". They live in the `rules`
table. Add and edit them on **Labelling › Rules**, or from a payment's
correction sheet (*More options*).

- **When:** a merchant or person (or, under Advanced, the description
  contains some text or matches a pattern), and optionally an amount
  (exactly, over, under, between), accounts, and money in or out.
- **Then:** a category, a pot, both, or a split by percentage (parts are
  categories, each going to its own pot, or pots).
- **Which rule wins:** the most specific (merchant 10 points, exact amount 8,
  amount range 4, account 3, description 2, direction 1); on a tie, the
  newest. *Pin above other rules* (Advanced) beats any unpinned rule.
- The editor previews, before you save, which past payments the rule would
  decide and which existing rules it overlaps.

## 5. Merchants

**Labelling › Merchants** lists every business and person: their usual
category (for money out and, separately, money in), how many payments, and
their rules. You can rename one, set or clear its usual category, ask about
every payment instead, and **merge** two names for the same business. Merging
is undoable, and the app suggests likely merges (which you can dismiss).

### The UK merchant list

The app ships with about 1,000 UK businesses (supermarkets, cafés, chains,
transport, bills, subscriptions, charities), each with a category. A payment
from one of them gets that category as a **suggestion**, never a confirmed
label, until you say so. **Labelling › Check what we learned** lists the
recognised merchants next to the usual categories learned from your old
rules, so you can tick them off a category at a time; To review shows a link
to it while anything is waiting. Marketplaces and payment services (Amazon,
PayPal, eBay, Stripe and so on) are listed once under *Asked about every
time*, unless you give one a usual category.

The list's sources are the text files in `scripts/merchant_list/`; after
editing them, run `python scripts/build_merchant_list.py` to rebuild
`backend/app/data/merchants/gb.json` (a test fails if you forget). New
entries reach merchants you already have on the next relabel, but only ones
the app made itself and you haven't given a usual category.

## 6. Categories

Shipped categories each have a **kind**: *spend*, *income*, *salary* or
*internal* (between your own accounts, never counted as spending or income).
On **Labelling › Categories** you can add your own, rename, hide (choosing
where its merchants' usual category moves), and choose each category's pot.

## Things that catch people out

- **A pending payment being booked by the bank** creates a new row. The sync
  carries a hand-set category, pot or split over to it.
- **Statements and live sync overlap.**
  [`sources.py`](../backend/app/services/sources.py) decides which source
  counts on which day, so a payment isn't counted twice.
- **Your decisions file.** Until every decision has a screen, some live in
  `data/labelling/decisions.json` (git-ignored, it names real people). The
  switch-over applies it once; see the design doc §10.
