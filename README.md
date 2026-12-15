# Spending Visualiser

A full-stack app that ingests PDF bank statements (Amex, Chase and Barclaycard), persists data to SQLite, and presents month-to-month financial analytics via an interactive dashboard.

## Live pots (iPhone)

The backend can also sync your bank through Lunch Flow and take Apple Pay taps from an iPhone Shortcut, to show what is left in each monthly pot. See [docs/live-pots-setup.md](docs/live-pots-setup.md).

## Prerequisites

- Python 3.11+
- Node.js 18+ & npm

## Quick Start

### 1. Backend

```bash
# From the project root
cd backend

# Create a virtual environment and install dependencies
python -m venv ../.venv
../.venv/Scripts/activate       # Linux/macOS: source ../.venv/bin/activate
pip install -e ".[dev]"

# Run database migrations
alembic upgrade head

# Start the API server (run from the project root, not backend/)
cd ..
uvicorn main:app --reload --port 8000
```

The API is now available at `http://localhost:8000`. Docs at `http://localhost:8000/docs`.

### 2. Frontend

```bash
# In a second terminal, from the project root
cd frontend
npm install
npm run dev
```

The dashboard opens at `http://localhost:5173`. API calls are proxied to the backend automatically.

## Usage

1. Open the dashboard and go to **Upload**.
2. Drag & drop one or more Amex, Chase or Barclaycard PDF statements — the source is detected automatically.
3. The app parses transactions, categorises them, and checks for duplicates.
4. View spending breakdowns on the **Dashboard** page (charts for monthly spend by category, income vs expenses, top merchants, spending flow).
5. Confirm or correct categories in **To review** (payments grouped by merchant), or per payment on the **Transactions** page.
6. Check what was learned, read your rules and manage categories on the **Labelling** page.
7. Set and track spending budgets on the **Budgeting** page.

## Project Structure

```
backend/
  app/
    routers/        # FastAPI endpoints (ingest, transactions, analytics, labelling, categories, budgets, phone, ...)
    labelling/      # Cleaners, merchants, the decision engine, corrections, the switch-over
    services/       # PDF parsers (Amex, Chase, Barclaycard), dedup, analytics, pots, live sync
    models/         # SQLAlchemy ORM models
    schemas/        # Pydantic request/response schemas
  tests/            # pytest test suite
frontend/
  src/
    pages/          # Dashboard, Upload, Transactions, Labelling, Settings, Budgeting, pots/ (Pots, To review)
    components/     # Charts (MonthlySpendByCategory, IncomeVsExpenses, SpendingFlow, MerchantBreakdown,
                    #   CategoryMonthTable, CategoryPieChart, CategoryDrilldown, UnspentMoney),
                    #   UploadZone, DuplicateReviewModal,
                    #   labelling/CorrectionSheet, pots/PotsUI,
                    #   BudgetForm, BudgetCreateChoice, BudgetComparison
    hooks/          # useCategories, useFetch, useGraphSettings
    api/            # Typed API client
data/               # SQLite database (gitignored)
main.py             # Root entry point for uvicorn
```

---

## Categories and labelling

Every payment gets a category, and the category decides its pot. Payments are
labelled by merchant: each merchant has a usual category, rules cover the
cases a merchant alone can't, and anything unsure waits in **To review** as a
suggestion until you confirm it. Categories have a *kind* (spend, income,
salary, or internal for money moving between your own accounts), so the
analytics no longer depend on special category names.

- **Correct a label** in To review or on Transactions, and choose how far it
  reaches: just this one, this and future, or past and future.
- **Add, rename, hide or choose the pot** for a category on **Labelling ›
  Categories**. Hiding keeps past payments as they are.

See [docs/rules.md](docs/rules.md) for how it works and
[docs/rules-v2-design.md](docs/rules-v2-design.md) for the design.

---

## Running Tests

```bash
cd backend
python -m pytest tests/ -v
```
