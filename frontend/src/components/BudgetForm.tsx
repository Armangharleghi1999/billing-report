import { useEffect, useState } from "react";
import {
  createBudget,
  fetchBudget,
  fetchBudgetCategories,
  updateBudget,
} from "../api/client";
import { Icon } from "../ui/Icon";
import { Panel } from "../ui/Page";

const CURRENCY_SYMBOLS: Record<string, string> = { GBP: "£", USD: "$", EUR: "€" };

export interface LineItemFormRow {
  description: string;
  amount: string;
}

export interface CategoryFormRow {
  category: string;
  useLineItems: boolean;
  projectedTotal: string;
  lineItems: LineItemFormRow[];
}

export interface IncomeFormRow {
  description: string;
  amount: string;
  incomeType: string;
}

interface BudgetFormProps {
  budgetId: number | null;
  onSave: () => void;
  onCancel: () => void;
  initialData?: { categories: CategoryFormRow[]; incomeItems: IncomeFormRow[] } | null;
}

export default function BudgetForm({ budgetId, onSave, onCancel, initialData }: BudgetFormProps) {
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("GBP");
  const [categories, setCategories] = useState<CategoryFormRow[]>([]);
  const [incomeItems, setIncomeItems] = useState<IncomeFormRow[]>([]);
  const [availableCategories, setAvailableCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const cats = await fetchBudgetCategories();
      setAvailableCategories(cats);
      if (budgetId !== null) {
        const budget = await fetchBudget(budgetId);
        setName(budget.name);
        setCurrency(budget.currency);
        setCategories(
          budget.categories.map((c) => ({
            category: c.category,
            useLineItems: c.line_items.length > 0,
            projectedTotal: c.projected_total.toString(),
            lineItems: c.line_items.map((li) => ({
              description: li.description,
              amount: li.amount.toString(),
            })),
          }))
        );
        setIncomeItems(
          budget.income_items.map((i) => ({
            description: i.description,
            amount: i.amount.toString(),
            incomeType: i.income_type,
          }))
        );
      } else if (initialData) {
        setCategories(initialData.categories);
        setIncomeItems(initialData.incomeItems);
      }
      setLoading(false);
    }
    load();
  }, [budgetId]);

  const symbol = CURRENCY_SYMBOLS[currency] || "£";
  const selectedCategories = new Set(categories.map((c) => c.category).filter(Boolean));

  function getCategoryTotal(cat: CategoryFormRow): number {
    if (cat.useLineItems) {
      return cat.lineItems.reduce((sum, li) => sum + (parseFloat(li.amount) || 0), 0);
    }
    return parseFloat(cat.projectedTotal) || 0;
  }

  const totalSpend = categories.reduce((sum, c) => sum + getCategoryTotal(c), 0);
  const totalIncome = incomeItems.reduce((sum, i) => sum + (parseFloat(i.amount) || 0), 0);
  const surplus = totalIncome - totalSpend;

  function updateCategory(index: number, patch: Partial<CategoryFormRow>) {
    setCategories((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  function updateLineItem(catIndex: number, liIndex: number, patch: Partial<LineItemFormRow>) {
    setCategories((prev) =>
      prev.map((c, i) =>
        i === catIndex
          ? { ...c, lineItems: c.lineItems.map((li, j) => (j === liIndex ? { ...li, ...patch } : li)) }
          : c
      )
    );
  }

  function removeLineItem(catIndex: number, liIndex: number) {
    setCategories((prev) =>
      prev.map((c, i) =>
        i === catIndex ? { ...c, lineItems: c.lineItems.filter((_, j) => j !== liIndex) } : c
      )
    );
  }

  function addLineItem(catIndex: number) {
    setCategories((prev) =>
      prev.map((c, i) =>
        i === catIndex ? { ...c, lineItems: [...c.lineItems, { description: "", amount: "" }] } : c
      )
    );
  }

  function removeCategory(index: number) {
    setCategories((prev) => prev.filter((_, i) => i !== index));
  }

  function addCategory() {
    setCategories((prev) => [
      ...prev,
      { category: "", useLineItems: false, projectedTotal: "", lineItems: [] },
    ]);
  }

  function updateIncome(index: number, patch: Partial<IncomeFormRow>) {
    setIncomeItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function removeIncome(index: number) {
    setIncomeItems((prev) => prev.filter((_, i) => i !== index));
  }

  function addIncome() {
    setIncomeItems((prev) => [...prev, { description: "", amount: "", incomeType: "Income" }]);
  }

  async function handleSave() {
    if (!name.trim()) {
      setError("Give the budget a name.");
      return;
    }
    if (categories.length === 0 && incomeItems.length === 0) {
      setError("Add a category or some money in.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        currency,
        categories: categories.map((c) => ({
          category: c.category,
          projected_total: c.useLineItems
            ? c.lineItems.reduce((sum, li) => sum + (parseFloat(li.amount) || 0), 0)
            : parseFloat(c.projectedTotal) || 0,
          line_items: c.useLineItems
            ? c.lineItems.map((li) => ({
                description: li.description,
                amount: parseFloat(li.amount) || 0,
              }))
            : [],
        })),
        income_items: incomeItems.map((i) => ({
          description: i.description,
          amount: parseFloat(i.amount) || 0,
          income_type: i.incomeType,
        })),
      };
      if (budgetId === null) {
        await createBudget(payload);
      } else {
        await updateBudget(budgetId, payload);
      }
      onSave();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Save failed.");
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="faint">Loading…</p>;
  }

  const money = (v: number) => `${v < 0 ? "−" : ""}${symbol}${Math.abs(v).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="budget-form">
      <div className="budget-form-main">
        <Panel title="Budget">
          <div className="bf-head">
            <label className="field grow">
              <span className="lbl">Name</span>
              <input className="input" type="text" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!error && error.includes("name")} />
            </label>
            <label className="field">
              <span className="lbl">Currency</span>
              <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </label>
          </div>
        </Panel>

        <h2 className="bf-h">Spending categories</h2>
        <div className="bf-cats">
          {categories.map((cat, catIndex) => {
            const catTotal = getCategoryTotal(cat);
            const pct = totalSpend > 0 ? ((catTotal / totalSpend) * 100).toFixed(1) : "0.0";
            const optionsForThisRow = availableCategories.filter((c) => c === cat.category || !selectedCategories.has(c));
            return (
              <section key={catIndex} className="panel bf-cat" aria-label={cat.category || "New category"}>
                <div className="row-flex">
                  <select
                    className="select grow"
                    aria-label="Category"
                    value={cat.category}
                    onChange={(e) => updateCategory(catIndex, { category: e.target.value })}
                  >
                    <option value="">Choose a category</option>
                    {optionsForThisRow.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <button className="btn sm ghost icon" aria-label={`Remove ${cat.category || "this category"}`} onClick={() => removeCategory(catIndex)}>
                    <Icon name="trash" />
                  </button>
                </div>

                <div className="seg sm fill" role="radiogroup" aria-label="Plan as" style={{ margin: "12px 0" }}>
                  <button role="radio" aria-checked={!cat.useLineItems} onClick={() => updateCategory(catIndex, { useLineItems: false })}>
                    One total
                  </button>
                  <button role="radio" aria-checked={cat.useLineItems} onClick={() => updateCategory(catIndex, { useLineItems: true })}>
                    Line by line
                  </button>
                </div>

                {!cat.useLineItems ? (
                  <label className="field">
                    <span className="lbl">A month</span>
                    <span className="money-in">
                <span aria-hidden="true">{symbol}</span>
                      <input
                        className="input"
                        type="number"
                        inputMode="decimal"
                        value={cat.projectedTotal}
                        onChange={(e) => updateCategory(catIndex, { projectedTotal: e.target.value })}
                        placeholder="0.00"
                      />
                    </span>
                  </label>
                ) : (
                  <div>
                    {cat.lineItems.map((li, liIndex) => (
                      <div key={liIndex} className="bf-line">
                        <input
                          className="input"
                          type="text"
                          aria-label="What"
                          value={li.description}
                          onChange={(e) => updateLineItem(catIndex, liIndex, { description: e.target.value })}
                          placeholder="What"
                        />
                        <span className="money-in">
                <span aria-hidden="true">{symbol}</span>
                          <input
                            className="input"
                            type="number"
                            inputMode="decimal"
                            aria-label="Amount"
                            value={li.amount}
                            onChange={(e) => updateLineItem(catIndex, liIndex, { amount: e.target.value })}
                            placeholder="0.00"
                          />
                        </span>
                        <button className="btn sm ghost icon" aria-label="Remove line" onClick={() => removeLineItem(catIndex, liIndex)}>
                          <Icon name="x" />
                        </button>
                      </div>
                    ))}
                    <button className="btn sm ghost" style={{ paddingLeft: 0 }} onClick={() => addLineItem(catIndex)}>
                      <Icon name="plus" />
                      Add a line
                    </button>
                  </div>
                )}

                <div className="faint small" style={{ marginTop: 8 }}>
                  {money(catTotal)} a month · {pct}% of spending
                </div>
              </section>
            );
          })}
          <button className="bf-add" onClick={addCategory}>
            <Icon name="plus" />
            Add a category
          </button>
        </div>

        <h2 className="bf-h">Money in</h2>
        <Panel bodyClass="pb">
          {incomeItems.length === 0 && <p className="note" style={{ marginTop: 0 }}>Nothing planned in yet.</p>}
          {incomeItems.map((item, index) => (
            <div key={index} className="bf-line income">
              <input
                className="input"
                type="text"
                aria-label="What"
                value={item.description}
                onChange={(e) => updateIncome(index, { description: e.target.value })}
                placeholder="What"
              />
              <span className="money-in">
                <span aria-hidden="true">{symbol}</span>
                <input
                  className="input"
                  type="number"
                  inputMode="decimal"
                  aria-label="Amount"
                  value={item.amount}
                  onChange={(e) => updateIncome(index, { amount: e.target.value })}
                  placeholder="0.00"
                />
              </span>
              <select className="select" aria-label="Type" value={item.incomeType} onChange={(e) => updateIncome(index, { incomeType: e.target.value })}>
                <option value="Income">Income</option>
                <option value="Money From Friends">Money from friends</option>
                <option value="Other">Other</option>
              </select>
              <button className="btn sm ghost icon" aria-label="Remove" onClick={() => removeIncome(index)}>
                <Icon name="x" />
              </button>
            </div>
          ))}
          <button className="btn sm ghost" style={{ paddingLeft: 0 }} onClick={addIncome}>
            <Icon name="plus" />
            Add money in
          </button>
        </Panel>
      </div>

      <aside className="budget-form-side">
        <Panel title="Each month">
          <dl className="kv">
            <dt>Spending</dt>
            <dd>{money(totalSpend)}</dd>
            <dt>Money in</dt>
            <dd className="in">{money(totalIncome)}</dd>
            <dt>{surplus >= 0 ? "Left to save" : "Short by"}</dt>
            <dd className={surplus >= 0 ? "in" : "neg"}>{money(Math.abs(surplus))}</dd>
          </dl>
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <div className="row-flex" style={{ marginTop: 16, justifyContent: "flex-end" }}>
            <button className="btn" onClick={onCancel}>
              Cancel
            </button>
            <button className="btn pri" onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : "Save budget"}
            </button>
          </div>
        </Panel>
      </aside>
    </div>
  );
}
