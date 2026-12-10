# Rules and categorisation

Every payment goes through two stages. First it gets a **category** (Groceries,
Transfers, Income…). Then the category, plus a few overrides, decides which
**pot** the money counts against. Categorising and choosing a pot use separate
rules.

## 1. Categorisation rules

Code: [`categoriser.py`](../backend/app/services/categoriser.py)

- A rule is a regular expression plus the category it gives, stored in the
  `categorization_rules` table. Rules are edited on the Rules page, or seeded
  from `seed.json`.
- Rules are loaded into memory, **highest priority first**. Matching is
  case-insensitive, and **the first rule that matches wins**. If none match,
  the category is `Other`.
- **What the rules are matched against:**
  - For a bank-synced payment: the description, with Lunch Flow's merchant
    field added in front when the description doesn't already contain it. This
    catches payroll references and card merchants the description leaves out.
  - For a PDF statement line: the line text only.
  - For an Apple Pay tap: the merchant name.
- **Money in vs money out:** `Income` and `Money From Friends` rules only apply
  to money coming in. Those rules are deliberately loose, e.g. "KFC" for a
  friend paying you back for KFC, so they mustn't catch your own KFC purchase.
- **Manual changes are kept.** Every transaction records how it got its
  category (`category_source`): `rule` or `manual`. When rules change, a rescan
  re-runs them over every transaction but only updates rule-set ones. It also
  keeps each rule's match count and the last time it matched.

## 2. What kind of money it is

Code: `classify` in [`pots.py`](../backend/app/services/pots.py)

The category sorts each payment into one of four kinds:

| Kind | Categories | Effect |
| --- | --- | --- |
| Internal | `Transfers`, `Savings`, `Investments`, `Payment` | Money moving between your own accounts, such as a card repayment, which shows up on both the card and the current account. Never counts as spending or income; otherwise every card purchase would be counted twice. |
| Salary | Money in with the `Income` category | Shown on its own and not put in a pot. |
| Income | Any other money in | Refunds, friends paying you back. Reduces a pot's net spend. |
| Spend | Everything else | Counts against a pot. |

## 3. Choosing the pot

Code: `PotMap` and `allocate` in [`pots.py`](../backend/app/services/pots.py)

Each pot owns a set of categories, and one pot can be the **default**. The
first of these that applies decides where the money goes:

1. **A split:** the payment has been divided across pots (the
   `transaction_splits` table). Each part goes to its pot, and the parts must
   add up to the payment.
2. **A pot set on the transaction itself** (`pot_id`), either chosen by hand
   or set by an income rule. `pot_source` records which: `manual`, `rule` or
   `split`.
3. **The pot that owns the category.**
4. **Otherwise:** spending goes to the default pot (Everything else). Money in
   goes to no pot and waits in **To sort**, because we'd rather ask than guess.
   The exception is a refund: it's categorised like the original purchase, so
   it goes back to that pot.

## 4. Income rules

Code: the `income_rules` table, `apply_income_rules` in
[`pots.py`](../backend/app/services/pots.py)

Income rules are separate from categorisation rules. They send incoming money
straight to a pot. A rule matches a regex on the description and can also
require an exact amount, e.g. "J SMITH" + £750 → Rent & bills. They only touch
"income" payments that have no pot set yet. They're usually created from the
To sort screen ("Always use this pot for this payer").

## Things that catch people out

- **Order matters.** Because the first match wins, a loose high-priority
  pattern can take payments meant for another rule. `ROUND` once matched
  "Grounded Coffee"; anchor patterns or use `\b`.
- **A pending payment being booked by the bank** creates a new row. The sync
  carries a manual category, manual pot or split over to it, so your choices
  aren't lost.
- **Statements and live sync overlap.**
  [`sources.py`](../backend/app/services/sources.py) decides which source
  counts on which day, so a payment isn't counted twice before it's even
  categorised.
- **The Dashboard and Budgeting pages** use the same internal categories, so
  their totals agree with the pots.
- **Seven tests in `test_categoriser.py` fail** and are older than the pots
  work. Treat that file as stale rather than as the specification.
