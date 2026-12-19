"""Pots accounts: who can sign in, and which database holds their money.

Each account has its own SQLite file with its payments, pots and labels. One
more file, `sign-in.db`, knows which accounts exist and who may open them, and
holds no financial data. A *Pots account* is `Account`; an account at a bank
is `app.models.bank_account.BankAccount`.
"""
