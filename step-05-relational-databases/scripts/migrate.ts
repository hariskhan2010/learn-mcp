// npm run db:migrate: applies the numbered SQL files in db/migrations/ to DATABASE_URL.
// To migrate another branch, set DATABASE_URL in the shell for one run instead of .dev.vars.
import { connect, connectionString, hostOf, migrate } from "./db.ts";

const url = connectionString("DATABASE_URL");
console.log(`Migrating ${hostOf(url)}`);
const client = await connect(url);
try {
  await migrate(client);
} finally {
  await client.end();
}
