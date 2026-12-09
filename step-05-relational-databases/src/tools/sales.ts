import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { withDb } from "../db";
import { compareDesigns, TOPICS } from "../sales/compare";
import { paramsFor, QUESTION_NAMES, QUESTIONS } from "../sales/questions";
import type { Identity } from "../tenant";

// All three tools only read, never change data, and talk to nothing outside our own database.
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const Row = z.record(z.string(), z.unknown());

// What each table is for, in plain words, so the model can explain the design.
const TABLE_PURPOSE: Record<string, string> = {
  customers: "One row per customer: name, email and current city, stored once.",
  categories: "One row per product category.",
  products: "One row per product, pointing to its category, with today's list price.",
  orders: "One row per order: when it was placed and which customer placed it.",
  order_items:
    "One row per product line in an order. unit_price is a copy on purpose: the price at the time of sale, which must not change when the catalog price does.",
};
const TABLES = Object.keys(TABLE_PURPOSE);

/** Renders rows as short "key: value" lines: compact for the model's context, readable for people. */
function asText(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "(no rows)";
  return rows.map((r) => "- " + Object.entries(r).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join(" | ")).join("\n");
}

/** A recoverable error the model can read and act on, instead of an opaque crash. */
function dbError(err: unknown) {
  console.error(JSON.stringify({ msg: "sales tool failed", error: (err as Error).message }));
  return {
    isError: true,
    content: [{ type: "text" as const, text: "The sales database could not be reached or the query failed. Try again in a moment; if it keeps failing, the server's database may be down." }],
  };
}

export function registerSalesTools(server: McpServer, identity: Identity): void {
  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database",
      description:
        "Describe the sales database's tables, columns, primary keys and foreign keys, and what each table is for. Use it when the user asks how the data is organized, what a table holds, or how tables relate (for an ER diagram or an explanation of normalization). It returns structure only, no sales figures.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        tables: z.array(
          z.object({
            table: z.string(),
            purpose: z.string(),
            columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
            keys: z.array(z.object({ kind: z.string(), definition: z.string() })),
          }),
        ),
      }),
      annotations: readOnly,
    },
    async () => {
      try {
        return await withDb(async (db) => {
          const columns = await db.rows<{ table: string; name: string; type: string; nullable: boolean }>(
            `SELECT table_name AS table, column_name AS name, data_type AS type, is_nullable = 'YES' AS nullable
             FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = ANY($1)
             ORDER BY table_name, ordinal_position`,
            [TABLES],
          );
          const keys = await db.rows<{ table: string; kind: string; definition: string }>(
            `SELECT cl.relname AS table,
                    CASE co.contype WHEN 'p' THEN 'primary key' WHEN 'f' THEN 'foreign key'
                                    WHEN 'u' THEN 'unique' ELSE 'check' END AS kind,
                    pg_get_constraintdef(co.oid) AS definition
             FROM pg_constraint co
             JOIN pg_class cl     ON cl.oid = co.conrelid
             JOIN pg_namespace ns ON ns.oid = cl.relnamespace
             WHERE ns.nspname = 'public' AND cl.relname = ANY($1) AND co.contype IN ('p', 'f', 'u', 'c')
             ORDER BY cl.relname, co.contype DESC, co.conname`,
            [TABLES],
          );
          const tables = TABLES.map((table) => ({
            table,
            purpose: TABLE_PURPOSE[table],
            columns: columns.filter((c) => c.table === table).map(({ name, type, nullable }) => ({ name, type, nullable })),
            keys: keys.filter((k) => k.table === table).map(({ kind, definition }) => ({ kind, definition })),
          }));
          const text = tables
            .map((t) => `${t.table}: ${t.purpose}\n  columns: ${t.columns.map((c) => c.name).join(", ")}\n  ${t.keys.filter((k) => k.kind !== "check").map((k) => `${k.kind} ${k.definition}`).join("\n  ")}`)
            .join("\n\n");
          return { content: [{ type: "text" as const, text }], structuredContent: { tables } };
        });
      } catch (err) {
        return dbError(err);
      }
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a business question",
      description:
        "Answer one of ten fixed questions about the user's company's sales: " +
        QUESTION_NAMES.map((q) => `${q} (${QUESTIONS[q].summary})`).join("; ") +
        ". Use it for questions about revenue, products, customers, cities or orders; pick the closest question, optionally for one year. Amounts are in the company's currency (PKR for the sample data). Only the signed-in user's company's data is used.",
      inputSchema: z.object({
        question: z.enum(QUESTION_NAMES).describe("Which question to answer."),
        year: z.number().int().min(2000).max(2100).optional().describe("Only count orders from this year. Leave out for all years."),
        limit: z.number().int().min(1).max(50).default(10).describe("How many rows to return, for ranked questions (top, best, recent, slow). Default 10."),
      }),
      outputSchema: z.object({
        question: z.string(),
        summary: z.string(),
        year: z.number().nullable(),
        rows: z.array(Row),
      }),
      annotations: readOnly,
    },
    async ({ question, year, limit }) => {
      try {
        const rows = await withDb((db) => db.rows(QUESTIONS[question].sql, paramsFor(question, identity.orgId, year ?? null, limit)));
        const heading = `${QUESTIONS[question].summary}${year ? ` in ${year}` : ""}:`;
        const text = rows.length === 0 ? `${heading}\nNo sales found for this company${year ? ` in ${year}` : ""}.` : `${heading}\n${asText(rows)}`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { question, summary: QUESTIONS[question].summary, year: year ?? null, rows },
        };
      } catch (err) {
        return dbError(err);
      }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare the flat spreadsheet with the normalized design",
      description:
        "Ask the same question of the old flat sales spreadsheet and of the normalized tables, and report the differences and anomalies (a customer with two cities, a product in two categories, several products in one cell, a revenue total that doesn't add up, and prices kept on purpose). Use it when the user asks why the database was normalized, why the old spreadsheet gave wrong or conflicting answers, or what an update anomaly is.",
      inputSchema: z.object({
        topic: z.enum(TOPICS).describe("customer_cities, product_categories, product_prices or total_revenue."),
      }),
      outputSchema: z.object({
        topic: z.string(),
        flat: z.array(Row),
        normalized: z.array(Row),
        findings: z.array(z.string()),
      }),
      annotations: readOnly,
    },
    async ({ topic }) => {
      try {
        const result = await withDb((db) => compareDesigns(db, identity.orgId, topic));
        const text = `Findings:\n${result.findings.map((f) => `- ${f}`).join("\n")}\n\nFlat spreadsheet:\n${asText(result.flat)}\n\nNormalized tables:\n${asText(result.normalized)}`;
        return { content: [{ type: "text" as const, text }], structuredContent: result };
      } catch (err) {
        return dbError(err);
      }
    },
  );
}
