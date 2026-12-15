/* Synthetic sample data shared by all three design packs. Not real transactions. */
window.SAMPLE = (() => {
  const month = { label: "December 2026", short: "Dec", day: 13, days: 31 };
  month.fraction = month.day / month.days; // 0.419

  const pots = [
    { id: 1, name: "Rent & bills", code: "01", budget: 1500, spent: 1318.99, pending: 0, income: 0, upfront: 1250, taps: 0,
      cats: ["Rent & mortgage", "Bills & utilities", "Phone & internet", "Subscriptions"] },
    { id: 2, name: "Groceries", code: "02", budget: 400, spent: 214.36, pending: 18.2, income: 0, upfront: 0, taps: 0,
      cats: ["Groceries", "Household"] },
    { id: 3, name: "Eating out", code: "03", budget: 300, spent: 326.8, pending: 0, income: 24, upfront: 0, taps: 4.85,
      cats: ["Eating out", "Pubs & bars", "Takeaway", "Coffee & snacks"] },
    { id: 4, name: "Transport", code: "04", budget: 150, spent: 48.9, pending: 0, income: 0, upfront: 0, taps: 0,
      cats: ["Transport"] },
    { id: 5, name: "Everything else", code: "05", budget: 200, spent: 61.47, pending: 0, income: 0, upfront: 0, taps: 12.5,
      cats: [], isDefault: true },
  ];
  for (const p of pots) {
    p.net = +(p.spent - p.income).toFixed(2);
    p.left = +(p.budget - p.net).toFixed(2);
    p.used = p.net / p.budget;
    const rest = p.budget - p.upfront;
    p.pace = rest > 0 ? (p.net - p.upfront) / rest : 0;
    p.status = p.left < 0 ? "over" : p.pace > month.fraction + 0.1 ? "ahead" : "ok";
  }
  const sum = (k) => +pots.reduce((a, p) => a + p[k], 0).toFixed(2);
  const totals = {
    budget: sum("budget"), spent: sum("spent"), income: sum("income"), left: sum("left"),
    salary: 2840, unbudgeted: 290, toReview: 7, lastSync: "12 min ago",
  };

  // This month's payments by pot (most recent first)
  const items = {
    1: [
      ["10 Dec", "Thames Water", 30.99, "booked", "Bills & utilities", "Chase"],
      ["04 Dec", "Octopus Energy", 38.0, "booked", "Bills & utilities", "Chase"],
      ["01 Dec", "Rent: Harbour Lettings", 1250.0, "booked", "Rent & mortgage", "Chase", "upfront"],
    ],
    2: [
      ["13 Dec", "Tesco Express", 18.2, "pending", "Groceries", "Chase"],
      ["11 Dec", "Ocado", 74.6, "booked", "Groceries", "Chase"],
      ["09 Dec", "M&S Food", 26.29, "booked", "Groceries", "Amex"],
      ["07 Dec", "Lidl", 41.88, "booked", "Groceries", "Chase"],
      ["05 Dec", "Co-op", 9.45, "booked", "Household", "Chase"],
      ["02 Dec", "Sainsbury's", 62.14, "booked", "Groceries", "Chase"],
    ],
    3: [
      ["13 Dec", "Pret A Manger", 4.85, "tap", "Coffee & snacks", "Apple Pay · Chase"],
      ["12 Dec", "Dishoom", 64.5, "booked", "Eating out", "Amex"],
      ["12 Dec", "From J Okafor", -24.0, "money-in", "Eating out", "Chase"],
      ["11 Dec", "Kricket", 52.4, "booked", "Eating out", "Amex"],
      ["10 Dec", "Wagamama", 29.8, "booked", "Eating out", "Chase"],
      ["09 Dec", "Monmouth Coffee", 4.2, "booked", "Coffee & snacks", "Chase"],
      ["08 Dec", "Flat Iron", 38.0, "booked", "Eating out", "Amex"],
      ["06 Dec", "The Crown", 18.4, "booked", "Pubs & bars", "Chase"],
      ["05 Dec", "Deliveroo", 27.35, "booked", "Takeaway", "Chase"],
      ["04 Dec", "Honest Burgers", 42.0, "booked", "Eating out", "Chase", "split"],
      ["03 Dec", "Franco Manca", 31.2, "booked", "Eating out", "Chase"],
      ["02 Dec", "Bread Co", 3.6, "booked", "Coffee & snacks", "Chase"],
      ["01 Dec", "Pret A Manger", 10.5, "booked", "Coffee & snacks", "Chase"],
    ],
    4: [
      ["12 Dec", "TfL Travel Charge", 24.3, "booked", "Transport", "Chase"],
      ["08 Dec", "Uber", 14.6, "booked", "Transport", "Amex"],
      ["03 Dec", "TfL Travel Charge", 10.0, "booked", "Transport", "Chase"],
    ],
    5: [
      ["13 Dec", "Ryman", 12.5, "tap", "Shopping", "Apple Pay · Barclaycard"],
      ["10 Dec", "Waterstones", 16.0, "booked", "Shopping", "Chase"],
      ["06 Dec", "Amazon", 23.98, "booked", "Shopping", "Amex"],
      ["02 Dec", "Boots", 8.99, "booked", "Health", "Chase"],
    ],
  };

  // Daily spending this month per pot (days 1..13), for pulse / route charts
  const daily = {
    1: [1250, 0, 0, 38, 0, 0, 0, 0, 0, 30.99, 0, 0, 0],
    2: [0, 62.14, 0, 0, 9.45, 0, 41.88, 0, 26.29, 0, 74.6, 0, 18.2],
    3: [10.5, 3.6, 31.2, 42, 27.35, 18.4, 0, 38, 4.2, 29.8, 52.4, 64.5, 4.85],
    4: [0, 0, 10, 0, 0, 0, 0, 14.6, 0, 0, 0, 24.3, 0],
    5: [0, 8.99, 0, 0, 0, 23.98, 0, 0, 0, 16, 0, 0, 12.5],
  };

  const review = {
    spending: [
      { merchant: "Pret A Manger", count: 2, total: 11.75, suggest: "Coffee & snacks", pot: "Eating out", latest: "13 Dec", why: "Usual category for this merchant" },
      { merchant: "Uber", count: 1, total: 14.6, suggest: "Transport", pot: "Transport", latest: "08 Dec", why: "Matched rule: UBER* not EATS" },
      { merchant: "Deliveroo", count: 1, total: 27.35, suggest: "Takeaway", pot: "Eating out", latest: "05 Dec", why: "Usual category for this merchant" },
    ],
    everyTime: { merchant: "Amazon", date: "06 Dec", amount: 23.98, desc: "AMZNMKTPLACE*HT4KD2 AMAZON.CO.UK", past: ["Shopping", "Household", "Gifts"], suggest: "Shopping" },
    moneyIn: [
      { payer: "A Flatmate", date: "01 Dec", amount: 750.0, suggest: "Rent & bills", note: "Same amount every month" },
      { payer: "J Okafor", date: "12 Dec", amount: 24.0, suggest: "Eating out", note: "New payer" },
    ],
    taps: [{ merchant: "Ryman", date: "13 Dec, 09:41", amount: 12.5, card: "Barclaycard", suggest: "Everything else" }],
  };

  const history = {
    months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"],
    spend: [2612, 2388, 2540, 2471, 2903, 2655, 2780, 3120, 2495, 2566, 2702],
    income: [2840, 2840, 2840, 2910, 2840, 2840, 3065, 2840, 2840, 2840, 2902],
    budget: [2550, 2550, 2550, 2550, 2550, 2550, 2550, 2550, 2550, 2550, 2550],
    byCat: {
      "Rent & bills": [1402, 1395, 1398, 1388, 1410, 1392, 1401, 1396, 1399, 1404, 1397],
      Groceries: [352, 318, 371, 344, 402, 366, 388, 341, 359, 377, 394],
      "Eating out": [286, 241, 302, 318, 377, 344, 391, 466, 262, 298, 341],
      Transport: [142, 128, 136, 121, 166, 133, 158, 204, 118, 129, 147],
      "Everything else": [430, 306, 333, 300, 548, 420, 442, 713, 357, 358, 423],
    },
  };

  const merchantsTop = [
    ["Harbour Lettings", 13750.0, "Rent & mortgage", 11],
    ["Sainsbury's", 1412.3, "Groceries", 38],
    ["Ocado", 980.4, "Groceries", 14],
    ["TfL Travel Charge", 612.9, "Transport", 46],
    ["Amazon", 544.17, "Shopping", 19],
    ["Deliveroo", 402.65, "Takeaway", 15],
    ["Dishoom", 386.0, "Eating out", 6],
    ["Octopus Energy", 418.0, "Bills & utilities", 11],
    ["Pret A Manger", 288.15, "Coffee & snacks", 52],
  ];

  const transactions = [
    ["13 Dec", "Pret A Manger", "PRET A MANGER LIVERPOOL ST", 4.85, "Coffee & snacks", "Chase", "tap", false],
    ["13 Dec", "Tesco Express", "TESCO STORES 3021", 18.2, "Groceries", "Chase", "pending", true],
    ["12 Dec", "Dishoom", "DISHOOM SHOREDITCH", 64.5, "Eating out", "Amex", "booked", true],
    ["12 Dec", "TfL Travel Charge", "TFL TRAVEL CH TFL.GOV.UK/CP", 24.3, "Transport", "Chase", "booked", true],
    ["12 Dec", "J Okafor", "FROM J OKAFOR DINNER", -24.0, "Eating out", "Chase", "booked", false],
    ["11 Dec", "Kricket", "KRICKET BRIXTON", 52.4, "Eating out", "Amex", "booked", true],
    ["11 Dec", "Ocado", "OCADO RETAIL LTD", 74.6, "Groceries", "Chase", "booked", true],
    ["10 Dec", "Wagamama", "WAGAMAMA 0231", 29.8, "Eating out", "Chase", "booked", true],
    ["10 Dec", "Thames Water", "THAMES WATER DD", 30.99, "Bills & utilities", "Chase", "booked", true],
    ["10 Dec", "Waterstones", "WATERSTONES PICCADILLY", 16.0, "Shopping", "Chase", "booked", true],
    ["09 Dec", "M&S Food", "M&S SIMPLY FOOD 1123", 26.29, "Groceries", "Amex", "booked", true],
    ["09 Dec", "Monmouth Coffee", "MONMOUTH COFFEE CO", 4.2, "Coffee & snacks", "Chase", "booked", true],
    ["08 Dec", "Flat Iron", "FLAT IRON COVENT GDN", 38.0, "Eating out", "Amex", "booked", true],
    ["08 Dec", "Uber", "UBER *TRIP HELP.UBER.COM", 14.6, "Transport", "Amex", "booked", false],
    ["07 Dec", "Lidl", "LIDL GB LONDON", 41.88, "Groceries", "Chase", "booked", true],
    ["06 Dec", "Amazon", "AMZNMKTPLACE*HT4KD2", 23.98, "Shopping", "Amex", "booked", false],
  ];

  const budgetLines = [
    ["Rent & mortgage", 1250, 1250],
    ["Bills & utilities", 140, 68.99],
    ["Phone & internet", 45, 0],
    ["Subscriptions", 65, 0],
    ["Groceries", 360, 204.91],
    ["Household", 40, 9.45],
    ["Eating out", 180, 186.7],
    ["Pubs & bars", 50, 18.4],
    ["Takeaway", 30, 27.35],
    ["Coffee & snacks", 40, 19.55],
    ["Transport", 150, 48.9],
    ["Shopping", 120, 52.48],
    ["Health", 30, 8.99],
    ["Gifts", 50, 0],
  ];

  const rules = [
    { who: "A FLATMATE", dir: "Money in", when: "Amount is £750.00", then: "Rent & bills", hits: 11, id: "flatmate-rent" },
    { who: "UBER*", dir: "Spending", when: "Description doesn't contain EATS", then: "Transport", hits: 23, id: "uber-rides" },
    { who: "UBER* EATS", dir: "Spending", when: "Any amount", then: "Takeaway", hits: 9, id: "uber-eats" },
    { who: "AMAZON", dir: "Spending", when: "Ask every time", then: "To review", hits: 19, id: "amazon-ask" },
    { who: "TFL", dir: "Spending", when: "Any amount", then: "Transport", hits: 46, id: "tfl" },
  ];

  const merchants = [
    ["Sainsbury's", "SAINSBURYS · SAINSBURY'S S/MKT", "Groceries", 38],
    ["Pret A Manger", "PRET A MANGER", "Coffee & snacks", 52],
    ["Amazon", "AMZNMKTPLACE · AMAZON.CO.UK", "Ask every time", 19],
    ["Dishoom", "DISHOOM", "Eating out", 6],
    ["Octopus Energy", "OCTOPUS ENERGY", "Bills & utilities", 11],
    ["A Flatmate", "A FLATMATE", "Money in · payee", 11],
  ];

  const categories = [
    ["Rent & mortgage", "spend", "Rent & bills"],
    ["Bills & utilities", "spend", "Rent & bills"],
    ["Groceries", "spend", "Groceries"],
    ["Eating out", "spend", "Eating out"],
    ["Coffee & snacks", "spend", "Eating out"],
    ["Transport", "spend", "Transport"],
    ["Shopping", "spend", "Everything else"],
    ["Gifts", "spend", "No pot"],
    ["Income", "salary", "—"],
    ["Money from people", "income", "Pot of the category"],
    ["Transfers", "internal", "Never counts"],
    ["Savings", "internal", "Never counts"],
  ];

  const learned = [
    ["Deliveroo", "Takeaway", "You confirmed 3 payments", "2 days ago"],
    ["Kricket", "Eating out", "New merchant, from your correction", "2 days ago"],
    ["J Okafor", "Eating out", "Money in, just this one", "Yesterday"],
  ];

  const accounts = [
    { name: "Chase current account", via: "Lunch Flow", sync: "12 min ago", balance: 1842.16, status: "ok", cards: "Chase debit" },
    { name: "Amex Gold", via: "Statements + Apple Pay taps", sync: "Statement to 30 Nov", balance: null, status: "statement", cards: "Amex" },
    { name: "Barclaycard Platinum", via: "Statements + Apple Pay taps", sync: "Statement to 28 Nov", balance: null, status: "statement", cards: "Barclaycard" },
  ];

  const uploads = [
    { file: "amex-statement-2026-11.pdf", source: "Amex", added: 84, dupes: 3, err: null },
    { file: "chase-statement-2026-11.pdf", source: "Chase", added: 61, dupes: 0, err: null },
    { file: "barclaycard-nov.pdf", source: "Barclaycard", added: 0, dupes: 0, err: "No transactions found on pages 1–2" },
  ];
  const duplicates = [
    ["03 Nov", "TESCO STORES 3021", 23.4, "Already from live sync, 03 Nov"],
    ["14 Nov", "TFL TRAVEL CH", 8.8, "Already from statement upload, 20 Nov"],
    ["21 Nov", "PRET A MANGER", 4.85, "Already from Apple Pay tap, 21 Nov"],
  ];

  const gbp = (n, opts = {}) => {
    const s = Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: opts.whole ? 0 : 2, maximumFractionDigits: opts.whole ? 0 : 2 });
    return (n < 0 ? "−" : opts.sign && n > 0 ? "+" : "") + "£" + s;
  };

  return { month, pots, totals, items, daily, review, history, merchantsTop, transactions, budgetLines, rules, merchants, categories, learned, accounts, uploads, duplicates, gbp };
})();
