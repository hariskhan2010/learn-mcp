import { env } from "cloudflare:workers";
import { Client, type QueryResultRow } from "pg";

/**
 * Opens one Postgres connection for the length of one piece of work, then closes it.
 * A Worker must never keep a connection (or any data) between requests, so every tool call
 * connects, runs its fixed queries and disconnects. Step 6 puts Hyperdrive in front of Neon,
 * which pools these connections and makes connecting fast.
 */
export async function withDb<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: env.DATABASE_URL });
  // Without a listener, a connection that drops mid-request would surface as an unhandled
  // error event and crash the request. With one, it is logged and the query fails normally.
  let closing = false;
  client.on("error", (err) => closing || console.error(JSON.stringify({ msg: "postgres connection error", error: err.message })));
  await client.connect();
  try {
    return await work(new Db(client));
  } finally {
    closing = true; // errors from our own close are expected, not worth logging
    await client.end().catch(() => {});
  }
}

/**
 * A thin wrapper so tools can only run parameterized queries: the SQL text is fixed in our
 * code and every value (the company, a year, a limit) travels separately as a $n parameter.
 */
export class Db {
  constructor(private readonly client: Client) {}

  async rows<R extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<R[]> {
    const result = await this.client.query<R>(sql, params);
    return result.rows;
  }
}
