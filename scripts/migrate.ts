import { readFileSync } from "node:fs";
import { pool } from "../src/lib/db";
(async () => {
  await pool().query(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
  console.log("schema applied");
  await pool().end();
})();
