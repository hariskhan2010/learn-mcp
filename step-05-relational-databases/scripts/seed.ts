// npm run db:seed -- <orgId>: copies the demo company's sales into your own company, so the
// account you sign in with has data to ask about. Find your orgId in D1's "member" table
// (the README of this step shows the command). Running it twice does nothing the second time.
import { connect, connectionString, hostOf } from "./db.ts";

const orgId = process.argv[2];
if (!orgId || !/^[A-Za-z0-9_-]{1,64}$/.test(orgId)) {
  console.error("Usage: npm run db:seed -- <orgId>");
  process.exit(1);
}

const url = connectionString("DATABASE_URL");
const client = await connect(url);
try {
  const { rows } = await client.query<{ result: string }>("SELECT staging.seed_company($1) AS result", [orgId]);
  console.log(`${hostOf(url)}: ${rows[0].result}`);
} finally {
  await client.end();
}
