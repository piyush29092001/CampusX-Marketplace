# Maintenance scripts

One-off database scripts. Run them from the `server/` folder so `.env` is picked up.
They load the TypeScript models, so run them with `tsx`:

```bash
npx tsx scripts/<name>.js
```

> **Warning:** these scripts use `MONGO_URI` from `server/.env`. Before running one,
> check that `MONGO_URI` points at a **local or dev database**, never production.

| Script | What it does | Destructive? |
|---|---|---|
| `seedDatabase.js` | Inserts sample products and a sample user | **Yes: deletes ALL products first** |
| `createTestUser.js` | Re-creates a verified test user | Deletes that one test user first |
| `migrate_conversations.js` | Merges duplicate buyer/seller conversations (one-time migration) | Deletes duplicate conversations |
| `merge_conversations.js` | Earlier version of the same merge | Deletes duplicate conversations |
