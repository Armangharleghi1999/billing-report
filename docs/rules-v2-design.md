# Rules v2: labelling design

Status: phases 1–2 built and running as a **shadow** (§13), revised after
the gold-set review on 12 Dec 2026: the new pipeline
labels payments into new columns and writes a difference report; the app
still reads the old labels until switch-over.
Replaces: the regex rules and income rules described in [rules.md](rules.md).
Mockups: [Rules v2 UX mockups](https://claude.ai/artifact/TMwBRAQmP7Yc5Jz6tAd9Xk), 9 phone screens. Press Play on
an interactive one to click through.

## 1. Why change

The proof of concept used one list of regular expressions, each with a priority
number. Measured on the live database in December 2026:

| Finding | Number | What it means |
| --- | --- | --- |
| Hand-written rules | 210, each with its own priority | Adding a rule means placing it among 209 others. No new user will do this. |
| Payments left as `Other` | ~11% | That's after a lot of rule-writing. |
| `Other` payments from merchants seen once | 176 of 216 merchants | The long tail. More rules can't reach it; it needs knowledge of merchants. |
| Descriptions matched by rules that disagree | 41 of 768 | The winner depends on priority order ("ROUND" in "Grounded Coffee"). |
| Rules that never matched | 57 | Dead weight that still affects ordering. |
| Payments with a manual category | 2 | Corrections went into new rules, so the system has nothing to learn from. |

There are also structural problems:

- `Other` means both "nothing matched" and "I decided this is other".
- Money moving between your own accounts is spotted only by category name
  (`INTERNAL_CATEGORIES` in `pots.py`), so a mistake in categorising becomes
  a double count.
- Category names are free text and hard-coded in several places (`pots.py`,
  `categoriser.py`, `analytics.py`), so renaming one breaks things.
- About a third of descriptions have a payment processor wrapped around the
  merchant (`SUMUP *`, `PAYPAL *`, `STRIPE`, `SQ *`) or carry reference numbers.
- Many descriptions are people (friends, family, yourself), which no merchant
  list can know about.

## 2. Goals

1. **Confidence before breadth.** Every label has a reason and a confidence
   level. The app never silently guesses. When it isn't sure it asks, with a
   suggested answer ready.
2. **The merchant is the unit.** People think "Tesco is Groceries", not in
   regular expressions. Rules for special cases are the exception.
3. **Fixing a payment is how you make rules.** Every correction asks how far
   it should reach (Monzo style) and previews what will change.
4. **Works for a new user on day one.** A shipped UK merchant list plus a
   one-off batch check of recognised merchants.
5. **Doesn't depend on the bank data provider.** Lunch Flow, PDF statements,
   Apple Pay taps and any future aggregator all feed the same pipeline. Use
   richer provider fields (merchant codes, provider categories) when they
   exist, but never require them.
6. **Self-hosted.** No outside calls at labelling time. The merchant list ships
   with the app as a data file.
7. **Explainable.** Every payment can say why it has its label.

Out of scope for now: shared learning between users, LLM or paid enrichment,
and how users download the app and connect their accounts. The design leaves
room for each (§12).

## 3. The pipeline

```
 Source adapter ─▶ 1 Clean ─▶ 2 Find merchant ─▶ 3 Spot transfers ─▶ 4 Categorise ─▶ 5 Choose pot
 (Lunch Flow,      per-source   merchant list,     between your own    rules, then        splits, then pot
  Chase/Amex PDF,  cleaning     your merchants,    accounts            merchant default,  override, then
  Barclays, taps)                payees                                 then suggestion    category's pot
```

Each stage writes its result onto the transaction, so the "Why?" view can show
every step and a rescan can restart from any stage.

### 3.1 Source adapters (exists today, extended)

Each source produces the same `IncomingTxn`:

| Field | Notes |
| --- | --- |
| `source`, `account_id`, `date`, `amount`, `is_credit`, `pending` | as today |
| `raw_description`, `raw_merchant` | exactly as the provider gave them, never edited |
| `provider_category`, `mcc` | optional; used as a hint if a future provider sends them |

### 3.2 Stage 1: clean (one cleaner per source)

This is where knowledge of Chase, Amex, Barclays and Lunch Flow belongs. Each
cleaner is a small module with a fixture file of made-up example lines.

Output:

- `txn_type`: `card`, `direct_debit`, `standing_order`, `transfer_in`,
  `transfer_out`, `round_up`, `savings_move`, `card_repayment`, `interest`,
  `cashback`, `fee`, `cash`, `refund`, `unknown`.
- `counterparty`: the cleaned name. Uppercase; with processor prefixes,
  card/store numbers, long references, dates and location suffixes removed;
  whitespace collapsed. `SUMUP *BREAD CO LONDON GB` becomes `BREAD CO`.
- `reference`: the payment reference for transfers.
- `processor`: `sumup`, `paypal`… kept so `PAYPAL *STEAM` and a plain PayPal
  transfer aren't confused.
- `hint_name`: the provider's own merchant name when it differs (Amex via
  Lunch Flow sends `SAINSBURYS` for `SAINSBURY'S LONDON`). Used only as a
  second key for the merchant list.

Built: `app/labelling/clean/` has `amex` (PDF and Lunch Flow), `chase` (PDF
and Lunch Flow), `barclays` (Lunch Flow; Barclaycard is already linked, so it
didn't wait for phase 6) and `generic` (any other bank, and Apple Pay taps).
Fixtures are in `tests/fixtures/cleaning/`.

The cleaners are pure functions and tested with fixtures, so adding Barclays or
a new aggregator means adding one module and one fixture file.

Phase 6 added Barclaycard PDF statements (`services/pdf_parser/barclaycard.py`,
source `barclaycard`). Their lines read like Barclaycard via Lunch Flow
("Name, Town"), so they use the `barclays` cleaner and resolve to the same
merchants. The statement has two columns and a long list runs on into the
right one, so each page is read left column then right, keeping only lines
shaped like transactions; lines under "Payments towards your account" are
money in. Checked against 11 real statements (kept out of the repo): the
spending and payment totals match each statement's own summary. Tests use a
made-up PDF written by `tests/pdf_builder.py`. As with Amex and Chase, lines
on days the Lunch Flow link ("Barclaycard UK") already covers are skipped.
Barclays current account statements are still refused at upload.

### 3.3 Stage 2: find the merchant or payee

The cleaned `counterparty` is resolved to an entity, in this order:

1. **Your merchants:** the longest of your aliases that is a whole-word
   prefix of the counterparty (including aliases from merging and from your
   old rules). Payees and businesses have separate aliases.
2. **UK merchant list:** the longest list alias that is a whole-word prefix of
   the counterparty, then of `hint_name`. `TESCO PFS 1234` matches
   `TESCO PFS` (fuel) rather than `TESCO`. Whole-word matching is what stops
   `ROUND` matching `GROUNDED`. A list alias that matches more of the name
   than yours wins when it's a **different business**: your `O2` (the
   network) doesn't swallow the list's `O2 ARENA`, but your `TESCO` keeps
   `TESCO STORES`.
3. **Payee:** for transfers, a person entity keyed by name (and reference when
   rules need it). Payees are never looked up in the merchant list.
4. **New merchant:** a fresh entity keyed by the counterparty, unknown until
   you label it.

Merchants and payees are stored entities, so "all Tesco payments" is a query,
not a regex.

### 3.4 Stage 3: spot transfers between your own accounts

This replaces "it's internal because its category is Transfers" with
structural evidence:

- **Matched pair:** money out of one account and the same amount into another
  within 3 days → both internal (confirmed). Linked accounts are told apart
  by account id, so a Barclays current account paying a Barclaycard pairs;
  PDF statements have no id and must be at different banks. When one side
  is a card repayment, both are labelled *Card repayment*. Both lines must look like
  transfers (not card purchases or direct debits), and either one is a card
  repayment or the two names share a word: you're the recipient on the way
  out and the sender on the way in. So £50 from a friend and £50 you send
  someone else from another bank don't pair.
- **Card repayment:** the cleaner flags `card_repayment` (e.g. "PAYMENT
  RECEIVED - THANK YOU" on the card, or a direct debit to the card's issuer).
- **Round-ups and savings moves:** flagged by the cleaner.
- **Your own name:** during setup you enter the names on your accounts. A
  transfer to or from a payee with one of those names is suggested as internal.
  It isn't confirmed automatically, because a payment to someone with the same
  name would vanish from spending.
- **Never from history:** a payee (a person) never gets *Between my accounts*
  or *Card repayment* as a usual category from past labels, only from the
  evidence above or from you. The first shadow run showed why: a relative's
  monthly support had been filed as Transfers by the old rules and would have
  vanished from income. Savings and Investments can still be learned, since
  platforms (an ISA, Kraken) look like payees too.

### 3.5 Stage 4: categorise

The first of these that applies wins:

| # | Source | Confidence | Created by |
| --- | --- | --- | --- |
| 1 | `manual`: you set this payment's category | confirmed | the correction sheet, "Just this one" |
| 2 | `transfer`: stage 3 found a matched pair or card repayment | confirmed | automatic |
| 3 | `rule`: a rule with conditions matched (§5) | confirmed | rule editor, or correction with conditions |
| 4 | `merchant`: your default for this merchant or payee | confirmed | review queue, "This and future" or "Past and future"; onboarding |
| 5 | `list`: the UK merchant list's category | **suggested** | the shipped list |
| 6 | `similar`: a confirmed merchant whose name shares the first word; a payee with your name (→ Between my accounts); what the line says (interest, cashback, fee, cash); a person you haven't labelled (→ Paid to people / Money from people); later, the provider's category or merchant code | **suggested** | automatic |
| 7 | none | **unknown** | n/a |

Money direction still matters. Salary and income categories only apply to
money in. Spending categories apply both ways. **A refund** (money in from a
merchant you spend with) takes that merchant's category and goes back to its
pot, as it does today, with `txn_type = refund`. Someone paying you back for
their share can also take a spending category (the J Smith mockup). A payee
has separate defaults for money out and money in, so "Paid to people" never
confirms their payments to you.

A rule that sets only a pot or a split (no category) confirms the payment,
since you've said where the money goes. It keeps a category only if a stage
below confirms one; a suggestion isn't promoted.

**A merchant's usual answer** is one of three things, chosen by you:

- **one category** ("Tesco is always Groceries"): the merchant default;
- **a split** ("Tesco is always 50% Groceries, 50% Household"): a rule with
  only the merchant as its condition and a split as its action, so it beats
  any default;
- **ask me every time**: `always_review`.

**Supermarkets** (decided 12 Dec 2026) ship as Groceries, with fuel and
mobile variants, and are *not* always reviewed; you can switch any of them
to a split or to "ask me every time". **Generic retailers and payment
platforms** (Amazon, eBay, PayPal, Klarna, Clearpay, Etsy) ship as
`always_review`. One Amazon order can be a whole basket of pots, so these
merchants **never get a merchant default**. Without a rule, each payment
stays *suggested* and goes to To review, where it can be confirmed as one
category or **split across pots**. A rule with conditions can still confirm
payments automatically, e.g. "Amazon, exactly £8.99 → Subscriptions" for
Prime. Users can also turn `always_review` on for any merchant ("Always ask
me about this merchant") or off for a shipped one.

### 3.6 Stage 5: choose the pot

The same order as today, with confidence added:

1. A split, from you or from a rule action.
2. A pot set on the payment, by you or by a rule action.
3. The category's pot.
4. Nothing → spending goes to the default pot and money in goes to **To
   review**.

**Payments that aren't confirmed** (suggested or unknown):

- **Spending** counts in the **default pot**, shown on the bar as a hatched
  "unconfirmed" part, and appears in **To review** with its suggestion.
- **Money in** counts in no pot and waits in **To review**, as today.

Confirming a payment moves its money from the default pot to the right pot.
So the more you review, the more accurate your pots become.

## 4. Categories and pots

### 4.1 Categories

A `categories` table replaces the free-text names and `category_names`:

| Column | Notes |
| --- | --- |
| `id`, `key` | `key` is stable: `groceries` for shipped categories, `custom-<uuid>` for your own |
| `name` | display name, which you can rename |
| `kind` | `spend`, `income`, `salary` or `internal`: replaces the hard-coded sets in `pots.py` and `analytics.py` |
| `hidden` | hidden from pickers, but kept on past payments |
| `shipped` | shipped categories can be hidden but not deleted |

You can add, rename and hide categories. A custom category of kind `internal`
(e.g. "ISA") is handled correctly everywhere because the behaviour comes from
`kind`, not from the name. Deleting a custom category asks where its payments
and rules should go.

Proposed shipped list, with where your current categories go:

| Kind | Shipped category (`key`) | From today's |
| --- | --- | --- |
| spend | Groceries (`groceries`) | Groceries |
| spend | Eating out (`eating_out`) | Dining Out |
| spend | Takeaway (`takeaway`) | Takeaway |
| spend | Coffee & snacks (`coffee_snacks`) | Coffee & Snacks |
| spend | Pubs & bars (`pubs_bars`) | Pubs & Bars |
| spend | Transport (`transport`) | Transport |
| spend | Car & fuel (`car_fuel`) | *(new)* |
| spend | Travel (`travel`) | Travel |
| spend | Shopping (`shopping`) | Shopping |
| spend | Household (`household`) | *(new)* |
| spend | Entertainment (`entertainment`) | Entertainment |
| spend | Subscriptions (`subscriptions`) | Subscriptions |
| spend | Health & fitness (`health`) | Health & Wellness |
| spend | Personal care (`personal_care`) | Personal Care |
| spend | Rent & mortgage (`housing`) | Housing |
| spend | Bills & utilities (`bills`) | Utilities, Rent and Bills |
| spend | Phone & internet (`phone_internet`) | Telecoms |
| spend | Education (`education`) | Books & Education |
| spend | Gifts & charity (`gifts`) | Gifts |
| spend | Paid to people (`to_people`) | To Friends & Family |
| spend | Fees & charges (`fees`) | *(new)* |
| spend | Cash (`cash`) | *(new)* |
| spend | Other (`other`) | Other, but only where *chosen*; "no rule matched" becomes **unknown** |
| salary | Salary (`salary`) | Income |
| income | Money from people (`from_people`) | Money From Friends |
| income | Other income (`other_income`) | *(new: interest)* |
| income | Cashback & rewards (`cashback`) | *(new, 12 Dec 2026: card cashback, so you can see what each card earns)* |
| internal | Between my accounts (`transfers`) | Transfers |
| internal | Savings (`savings`) | Savings |
| internal | Investments (`investments`) | Investments |
| internal | Card repayment (`card_repayment`) | Payment |

### 4.2 Pots

- A pot holds **one or more categories**. A category is in **at most one pot**,
  so money is never counted twice. A category in no pot goes to the default pot.
- **Create** a pot, choose its categories, set its budget. **Edit** a pot to
  add or remove categories. Moving a category from another pot says so
  ("Takeaway will move from Eating out").
- **Hide** a pot: it still counts and still has a budget, but isn't on the home
  screen (e.g. Rent & bills). It stays in Edit pots and its payments still
  appear in To review.
- **Delete** a pot: its categories go back to the default pot. The default pot
  ("Everything else") can be renamed but not deleted.

## 5. Rules

### 5.1 What a rule is

A single `rules` table replaces `categorization_rules` and `income_rules`.

```
When   merchant is Tesco           (or payee, or "description contains", or regex: Advanced)
and    amount is over £50          (exact, over, under, between)
and    account is Joint card       (one or more accounts)
and    money is going out          (out, in, either)
Then   category Household          (and/or)
       pot Rent & bills            (pot override)
       split 50% Household / 50% Groceries   (editable parts; percentages must total 100%)
```

A split's parts are categories (each goes to its category's pot) or pots.
A split by category is labelled with its biggest part, so "rent and bills,
85% / 15%" shows as Rent & mortgage.

- Every rule needs at least one "who" condition (merchant, payee or text).
  There are no catch-alls by amount alone.
- A rule can set a category, a pot, a split, or a category plus a pot.
- **Advanced** text conditions ("description contains", regex) match
  `raw_description`, and are hidden behind an Advanced toggle.

### 5.2 Which rule wins

Rules are ordered by **specificity**, never by a priority number:

| Condition | Points |
| --- | --- |
| merchant or payee | 10 |
| exact amount | 8 |
| amount range | 4 |
| account | 3 |
| description contains / regex | 2 |
| direction | 1 |

The highest score wins. On a tie, the **newer** rule wins. When you save a rule
that overlaps another, the editor names the overlap and says which wins
("Payments over £50 at Tesco will follow this rule instead of *Tesco →
Groceries*"). An Advanced "Pin above…" option exists for the rare case where
specificity gets it wrong.

A merchant default (§3.5, #4) is not a rule. It's the "usually" for that
merchant, and any rule beats it.

### 5.3 Making rules

- **Correction sheet** (any payment → change category or pot):
  - *Just this one*: a manual label. If you do this for the same merchant
    three times with different answers, the app suggests "Always ask me
    about this merchant" or an amount rule.
  - For an `always_review` merchant the sheet offers only *Just this
    one* (one category or a split across pots), plus "Repeat payment? Make a
    rule".
  - *This and future*: sets the merchant default.
  - *Past and future*: sets the merchant default and relabels past payments
    that weren't set manually, after a preview of exactly which payments
    change (count, total, list, with the option to untick some).
  - *More options…*: opens the rule editor with the merchant and this amount
    already filled in.
- **Rule editor**: the "When / Then" builder, with a live list of the past
  payments it would match.
- **Merchants page** (the "Labelling" screen, with Merchants, Payees and
  Rules tabs): every merchant and payee, with its default category, number
  of payments, whether it's confirmed, and any rules. You can also **merge**
  merchants here ("TESCO EXPRESS" + "TESCO STORES" → Tesco). Suggested
  merges can be dismissed, and a dismissed pair isn't suggested again.
- **Built (phase 4):** Labelling has *Check what we learned*, *Merchants*
  (people are a filter there rather than a separate tab), *Rules* and
  *Categories*. The rule editor's preview runs on stored payments without
  relabelling, so it updates as you type: how many past payments match,
  how many it would decide (not ones set by hand, transfers, or payments a
  more specific rule keeps), each overlapping rule and which wins, and, when
  editing, how many payments stop following it. *Pin above other rules*
  adds 100 to the specificity. A merge keeps the merged merchant as a
  redirect (`merged_into_id`), so a UK-list match or its old name still
  lands on the merchant you kept, and each moved alias records where it came
  from, so *Undo* restores it. Suggested merges group names that are equal
  once spaces, punctuation and a trailing S are ignored, and merchants on the
  same list entry (not the same brand: Uber and Uber Eats are separate on
  purpose). The correction sheet's *More options* opens the editor with the
  merchant, the exact amount and the direction filled in.
- **Why Labelling exists:** it's the one place to see everything the app
  has learned about how you label payments, so when a pot keeps looking
  wrong you can fix the cause once instead of correcting payments one by
  one. Most people will rarely open it, because review and corrections fill
  it in for them. It's for the moments when trust breaks, and it's
  reached mainly from a payment's "Why?" view rather than the main
  navigation.

## 6. To review

**To review** replaces To sort and holds every payment that isn't confirmed.

- **Grouped by merchant**: "Tesco · 6 payments · £84.20 · Groceries?" One
  *Confirm* confirms the merchant and all its payments.
- **Spending cards** show the suggestion as a dashed chip, a *Change* link
  that opens the correction sheet, and a blue *Confirm* button, so a long
  list can be cleared quickly. (A two-box version was compared and
  rejected on 10 Dec 2026.) A merchant with no suggestion shows a single
  *Choose a category* button.
- `always_review` merchants (§3.5) are listed one payment at a time, not
  grouped. Each has *Confirm* (this payment only) and *Split*. Split divides
  the amount across pots and must add up to the payment, as splits do today.
- Money in always shows two boxes: the **suggested category**, which you tap
  to confirm (e.g. "Eating out", because last time J Smith paid you back you
  chose that), and **Choose a category**. The category decides the pot. "Choose a category" opens the
  correction sheet, whose scopes include *Always for this payer* and
  *Only when it's £X* (the current income-rule flow).
- The header shows what's waiting: "£212 of spending in Everything else is
  unconfirmed."
- **Onboarding**: after the first sync or import, a one-off screen says
  "We recognised 38 merchants". It's a queue of categories, **five at a time**.
  Each has *Confirm all* (or *Confirm N* once some are unticked) and a tick
  box per merchant. Confirming a category moves the next one up into the fifth
  slot. *Show N more categories* reveals the rest of the queue. Unticked
  merchants go to To review. A progress bar shows categories and merchants
  confirmed. Always-review merchants are listed separately. Unknown merchants
  follow, sorted by total spent, so the biggest gaps come first.

## 7. The UK merchant list

- Shipped as `backend/app/data/merchants/gb.json`, versioned, bundled in the
  Docker image. No network calls. v0.2.0 (phase 5) has about 1,000
  hand-kept UK brands with 1,800 aliases; v0.1.1 was a starter list of 88.
- An entry looks like this:
  ```json
  {
    "id": "tesco",
    "name": "Tesco",
    "category": "groceries",
    "aliases": ["TESCO", "TESCO STORES", "TESCO EXPRESS", "TESCO EXTRA"],
    "variants": [{ "aliases": ["TESCO PFS"], "category": "car_fuel" }],
    "always_review": false
  }
  ```
- `always_review: true` marks generic retailers and payment platforms (§3.5).
  In the onboarding batch they get their own section, which explains that
  each payment will be asked about and can be split across pots. They're
  never confirmed as a merchant.
- **Building it** (`scripts/build_merchant_list.py`):
  1. Brands from OpenStreetMap's Name Suggestion Index (BSD-3), filtered to
     Great Britain, with OSM tags mapped to categories (`shop=supermarket` →
     groceries, `amenity=cafe` → coffee_snacks, `amenity=fast_food` →
     takeaway, and so on). *Check the licence of the data files before
     bundling.*
  2. A hand-kept `additions.yaml` for UK billers, councils, transport, telecoms
     and subscriptions, which NSI doesn't cover because they have no shops.
  3. Your own confirmed merchants, **only** where they're businesses (no
     payees), added by hand during review. Nothing personal goes into the
     repo: the pre-commit check runs on the list.
- **Built (phase 5, 13 Dec 2026).** NSI wasn't used: the decision was a
  hand-built list with no outside data, so steps 1 and 3 above are replaced
  by text sources in `scripts/merchant_list/gb-*.txt`, one line per brand
  (`id | Name | category | ALIAS; ALIAS [| review]`, variants as
  `+ category | ALIASES [| Name]`). The build refuses duplicate ids or
  aliases, unknown categories and everyday words as lone aliases ("NEXT" must
  be "NEXT RETAIL"). Ids are stored on payments, so they're never renamed;
  variants are numbered, so new ones go at the end of an entry.
  - Pipeline merchants made before the list knew a brand **adopt** the entry
    on the next rescan (its category becomes the suggestion; always-review
    entries make them always reviewed unless you've set a usual category).
    Merchants you made, named or merged are left alone. Branches stay
    separate merchants; the merge suggestions offer to join them.
  - The onboarding batch is "Check what we learned": list-recognised
    merchants with no usual category appear by category ("recognised from
    the UK merchant list"); ticking one sets the list category as its usual
    (`default_source = "list"`), unticking marks it checked and leaves its
    payments as suggestions. Always-review entries get their own section
    ("Asked about every time") with "Got it" or "Give it a usual category".
  - On a copy of the real data (2,346 countable payments): unknown 214 → 179,
    list suggestions 17 → 52, 43 existing merchants adopted an entry;
    confirmed precision unchanged (gold sets 96.3% and 96.7%); suggestion
    accuracy on gold set 1 went from 3/6 to 7/11.
- **Updates** arrive with app updates. They never change a confirmed merchant
  or a manual label. Payments that are still only suggested pick up the new
  suggestion on the next rescan.
- **Sharing back** (optional): "Export my corrections" writes a file of your
  business merchants whose category differs from the list or that aren't on
  it. You can send it to the maintainer, and later it could feed a central
  service.

## 8. Data model changes

| Table | Change |
| --- | --- |
| `categories` | new (§4.1); replaces `category_names` and free-text category strings |
| `merchants` | new: `id`, `key` (`m:NAME`, `p:NAME` or `m:list:<id>`), `display_name`, `list_id` (nullable), `is_payee`, `default_category_id` (money out, and refunds), `default_in_category_id` (money in, mainly for payees), `confirmed_at`, `always_review`, `created_from` |
| `merchant_aliases` | new: `merchant_id`, `namespace` (merchant or payee), `alias`, `source`; used for merges, multiple spellings and converted rules |
| `app_settings` | new key/value: `owner_names` (the names on your accounts), `rules_v2_migration` (when the migration ran, and its leftovers) |
| `rules` | new (§5); replaces `categorization_rules` and `income_rules`. `conditions` and `actions` as JSON, plus computed `specificity`, `created_from` (correction, editor, migration), `match_count`, `last_matched_at` |
| `transactions` | add `counterparty`, `reference`, `processor`, `txn_type`, `merchant_id`, `category_id` (confirmed only), `label_source`, `label_rule_id`, `label_state` (confirmed, suggested, unknown), `suggested_category_id`. Keep `pot_id` / `pot_source`; `category` (text) is kept read-only until the migration is finished |
| `tap_events` | add `merchant_id`, `category_id` (confirmed or suggested: `label_state` says which), `label_state`; taps use the same pipeline (Apple Pay merchant names are already clean) |
| `label_events` | new, optional: who changed a label, from what to what, when; used for "Why?" and undo |

Also:

- **Moving a pending payment to its booked version** (`sync.py`): carry
  over `label_source = manual`, splits and the pot override, as today.
- **Rescan** re-runs stages 1–4 for everything not set manually. It runs after
  any change to rules, merchants or the list, limited to the payments affected
  where possible.

## 9. What else changes

- **`pots.py`**: `classify` reads `category.kind`; unconfirmed spending goes to
  the default pot with an `unconfirmed` amount on each pot line.
- **`analytics.py`** (Dashboard, Budgeting): replace `_NON_SPEND_CATS`,
  `_CHASE_INCOME_EXCLUDE` and `"Money From Friends"` with `kind`.
- **Rules page**: replaced in phase 3 by **Labelling** (`/labelling`), with
  tabs *Check what we learned*, *Rules* (read-only until phase 4) and
  *Categories* (add, rename, choose the pot, hide with where its merchants
  move, delete your own unused ones). A Merchants tab comes in phase 4.
- **`ToSort.tsx`**: replaced by **To review** (`/to-review`, §6). It covers
  every month, newest first; the last 3 months are open and older payments
  fold under *Older (N)*. `/to-sort` and `/rules` redirect.
- **Charts and budgets**: unconfirmed spending shows as its own **To review**
  slice; a payment you put in a pot or split by hand with no category shows
  as **No category**.
- **API**: responses carry category `key` and `name`, `label_state`, and a
  `why` object. The iOS app needs the same review screen later.
- **`test_categoriser.py`**: retire it. New tests cover each cleaner (with
  fixtures), merchant resolution, specificity order, transfer pairing and the
  migration.

## 10. Migration (your data)

1. **Categories**: create the shipped categories and map your 26 using §4.1.
   You confirm the mapping table once before anything changes.
2. **Seed merchant defaults from your history.** For each merchant (after
   cleaning) with at least 2 payments where ≥ 90% share one category, make
   that its confirmed default. Merchants below that bar, and `always_review`
   merchants, go to To review. Past payments keep their labels.
3. **Convert rules** (runs before step 2, so converted names decide which
   merchant a payment belongs to). A rule that is a plain word or a list of
   words becomes a merchant alias with the rule's category as its confirmed
   default, but only where the word starts the names of past payments and
   ≥ 90% of those payments had that category. `TO NAME` / `FROM NAME` words
   become payee aliases for that direction. An income rule naming one payer
   becomes a rule (payer → pot); `NAME.*(RENT|BILLS)` becomes payer plus a
   description condition; an amount carries over. Everything else goes on
   the **leftovers** list, grouped as *needs a decision*, *already handled*
   (≥ 90% of its past matches are now confirmed the same) and *never
   matched*.
4. **Shadow run.** Run the new pipeline next to the old one and produce a
   difference report: payments whose category or pot would change, grouped by
   merchant. You approve it before switching over. Steps 1–3 run once per
   database; later shadow runs only refresh the labels.
   **Your decisions** (on leftovers, gold-set corrections, splits) go in
   `data/labelling/decisions.json` until phase 3 gives them screens. The
   file is git-ignored because it names real people, and every shadow run
   re-applies it after the one-off migration: usual categories for
   merchants and payees (an alias that points elsewhere moves), rules
   (including splits by category), hidden categories with where their
   merchants' defaults move, migrated rules it replaces, and notes on the
   leftovers you decided, which the report lists separately. See
   `app/labelling/decisions.py` for the format.

Commands (from `backend/`; point `DATABASE_URL` at a copy to keep the live
database out of it):

```
python -m app.cli owner-names "Your Name"        # optional: names on your accounts
python -m app.cli labelling-shadow [REPORT_DIR] [--decisions FILE]
                                                 # migrate once, apply decisions, label, report
python -m app.cli labelling-eval                 # coverage and review load
python -m app.cli labelling-eval --sample 300 --gold data/gold/gold-set.csv
python -m app.cli labelling-eval --gold data/gold/gold-set.csv
```

`--sample` skips payments already in any `gold-set*.csv` next to the new
file, so a second sample is a fair test of fixes made after the first.

The report and CSVs go under `data/`, which git ignores.
5. **Switch.** The app switches a database over by itself at startup, once:
   it backs up the database to `data/backups/`, runs the migration and
   applies `data/labelling/decisions.json` (next to the database), writes the
   report to `data/reports/`, renames pot and budget categories to the new
   names (merging duplicates), and records `rules_v2_live` in `app_settings`.
   To do it by hand on a copy first:
   ```
   DATABASE_URL=sqlite+aiosqlite:///path/to/copy.db python -m app.cli labelling-switch
   ```
   After the switch the v2 label columns are the source of truth: the old
   `category` text is frozen, `labelling-shadow` refuses to run, and every
   change relabels all payments (about 1 s for 2,600). Old manual labels are
   copied into the new columns once, so a pin you remove later stays removed.
   Old tables are kept read-only for one release, then dropped.
   *Bills paid through a processor:* live-sync rows named just "Stripe" (say)
   carry no reference, so a rule in `decisions.json` with the processor's name
   and an amount range can label them. Bare processors otherwise never get a
   usual category.

## 11. Measuring accuracy

`python -m app.cli labelling-eval` (from `backend/`) runs the pipeline over the database and reports:

- **Coverage**: the share of payments confirmed without review.
- **Precision of confirmed labels** against a **gold set**. Today's labels came
  from the old rules, so they aren't the truth. The gold set is about 300
  payments you check by hand, sampled across sources and categories.
- **Suggestion accuracy**: how often the suggestion was what you picked.
- **Review load**: payments a month that would reach To review.

Proposed targets (to confirm once we have real numbers): confirmed-label
precision **≥ 99%**; after migration **< 5%** of your monthly payments need
review; for a new user, onboarding batch plus **≤ ~10 reviews a week** after
the first month.

First shadow run (10 Dec 2026, copy of the live database, 2,334 payments that
count): **81.5%** confirmed without review; about **25 a month** would reach
To review (roughly 16% of monthly payments, 6 a week), mostly one-off
merchants the old rules left as `Other`. That misses the < 5% target but is
inside the ~10 a week target. Precision waits on the gold set.

Gold set (12 Dec 2026, 300 payments checked by hand): the first run's
confirmed labels were **91.8%** right (old rules: 80%). All 19 errors were
the old rules' mistakes carried over by the migration, not new ones. Fixes:
longer list names for a different business win (§3.3); a bare processor
name ("STRIPE") never becomes a merchant or gets a default, and Chase's
Stripe direct debits are keyed by their reference; payees never learn
*Between my accounts* from history (§3.4); linked accounts at one bank pair;
`B/CARD` is a card issuer; plus your corrections and leftover decisions.
Third run (12 Dec 2026, fresh copy, with your names on your accounts and
your own-name payees confirmed by you): **99.6%** on the first gold set (251
of 252; the miss is one gift bought at a shop that is otherwise Shopping, a
"Just this one" correction). Coverage **83.9%**; To review about **20–25 a
month** over the last six months (~15% of payments). All 140 old rules are
converted, decided, handled or unused. The fresh 100-payment sample
(`gold-set-2.csv`, not tuned on): **95.3%** (81 of 85); all four misses are
answers that differ from earlier decisions, so they're questions rather
than engine errors.

## 12. Later

- **Central server**: the same merchant list format can be served from an
  API, and opt-in corrections can feed it. Merchant → category only, never
  amounts or payees.
- **Richer providers**: `provider_category` and `mcc` become strong hints in
  stage 4, #6. The categories table should get a mapping from Plaid's personal
  finance categories and from merchant codes.
- **LLM or paid enrichment**: an extra stage-2 resolver that only ever produces
  *suggestions*, so it can never lower confidence.

## 13. Phases

| Phase | Delivers | Visible change |
| --- | --- | --- |
| 1 ✅ | `categories` table and `kind`; cleaners for Lunch Flow, Chase, Amex and Barclays with fixtures; `merchants` entities | none (shadow) |
| 2 ✅ | Decision engine (§3.5–3.6), label states, transfer pairing, migration steps 1–4, difference report, evaluation script | report only |
| 3 ✅ | Switch-over (apply `decisions.json` to the live database); a one-off "check what we learned" screen for the merchants and payees learned from your old rules; To review with merchant grouping, always-review payments with Split, and the correction sheet with scopes | yes |
| 4 ✅ | Rule editor with conditions, splits, overlap warnings, preview; Merchants page with merges | yes |
| 5 ✅ | UK merchant list build and onboarding batch check | yes (new users) |
| 6 ✅ | Barclays statement parser; iOS To review | yes |

Phase 6 notes (13 Dec 2026): the parser is for **Barclaycard** statements;
Barclays current account statements are still refused at upload (that
account is on Lunch Flow). The iPhone's To review uses new `/api/app/review`,
`/categories`, confirm and label routes that call the web's To review code,
so both stay the same; it falls back to To sort against an older server.
The Swift screen was written without a Mac and is **untested** (checklist in
`ios/README.md`). It leaves out the "past and future" scope, which on the
web needs a preview to untick from.

## 14. Decisions (10 Dec 2026, revised 12 Dec 2026)

1. **Generic retailers and payment platforms** (Amazon, PayPal…) are always
   reviewed. They never get a merchant default, and To review offers a split
   across pots. Rules with conditions can still confirm them (§3.5).
   *12 Dec:* big supermarkets are **not** always reviewed. Any merchant's
   usual answer can be one category, a split, or "ask me every time".
2. **Your own name** in transfers stays *suggested internal* (§3.4).
3. **Hidden pots**: their unconfirmed payments still appear in To review
   (§4.2).
4. **Shipped categories**: the 31 in §4.1 are the default set (Cashback &
   rewards added 12 Dec). Users extend it with their own categories, and can
   hide shipped ones (e.g. Education): a hidden category stays on old
   payments but is never given to new ones.
