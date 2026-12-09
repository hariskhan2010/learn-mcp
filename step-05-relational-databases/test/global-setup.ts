// Runs once in Node before the tests: wipes the TEST database branch and applies every
// migration from scratch, so each run proves the migrations work on a fresh database.
// Tests use a real Postgres (a Neon branch the test run owns), not a mock, because a mock
// can't catch a wrong SQL statement.
import { connect, connectionString, hostOf, migrate, readDevVars } from "../scripts/db.ts";

export default async function setup(): Promise<void> {
  const testUrl = connectionString("TEST_DATABASE_URL");
  const appUrl = process.env.DATABASE_URL ?? readDevVars().DATABASE_URL;
  // Safety catch: this wipes the database, so never let it point at the step's real branch.
  if (appUrl && hostOf(appUrl) === hostOf(testUrl)) {
    throw new Error("TEST_DATABASE_URL points at the same branch as DATABASE_URL. Give the tests their own Neon branch (step-05-test).");
  }

  const client = await connect(testUrl);
  try {
    await client.query("DROP SCHEMA IF EXISTS staging CASCADE");
    await client.query("DROP SCHEMA IF EXISTS public CASCADE");
    await client.query("CREATE SCHEMA public");
    await migrate(client, () => {});
  } finally {
    await client.end();
  }
}
