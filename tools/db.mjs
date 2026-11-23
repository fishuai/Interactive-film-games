#!/usr/bin/env node
/**
 * Lightweight Oracle table browser for this project.
 * No Navicat / SQL Developer required.
 *
 *   node tools/db.mjs ping
 *   node tools/db.mjs tables
 *   node tools/db.mjs describe FMV_NODES
 *   node tools/db.mjs counts
 *   node tools/db.mjs query "SELECT * FROM FMV_PROJECTS"
 */
import oracledb from "oracledb";

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.fetchAsString = [oracledb.CLOB];
oracledb.autoCommit = false;

const cfg = {
  user: process.env.FMV_DB_USER || "fmv_editor",
  password: process.env.FMV_DB_PASSWORD || "CONFIGURE_ORACLE_PASSWORD",
  connectString: process.env.FMV_DB_CONNECT || "127.0.0.1:1521/FREEPDB1",
};

const [command = "tables", ...args] = process.argv.slice(2);

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function withConnection(fn) {
  let connection;
  try {
    connection = await oracledb.getConnection(cfg);
    return await fn(connection);
  } finally {
    if (connection) await connection.close();
  }
}

function printRows(rows) {
  if (!rows || rows.length === 0) {
    console.log("(no rows)");
    return;
  }
  console.log(JSON.stringify(rows, null, 2));
}

async function main() {
  switch (command) {
    case "ping":
      await withConnection(async (c) => {
        const r = await c.execute(
          "SELECT USER AS db_user, SYS_CONTEXT('USERENV','DB_NAME') AS db_name, SYSTIMESTAMP AS now FROM dual"
        );
        printRows(r.rows);
      });
      break;

    case "tables":
      await withConnection(async (c) => {
        const r = await c.execute(
          `SELECT TABLE_NAME, NUM_ROWS, LAST_ANALYZED
             FROM USER_TABLES
            WHERE TABLE_NAME LIKE 'FMV_%'
            ORDER BY TABLE_NAME`
        );
        printRows(r.rows);
      });
      break;

    case "describe": {
      const table = (args[0] || "").toUpperCase();
      if (!/^[A-Z0-9_]+$/.test(table)) fail("Usage: node tools/db.mjs describe FMV_NODES");
      await withConnection(async (c) => {
        const r = await c.execute(
          `SELECT COLUMN_NAME, DATA_TYPE, DATA_LENGTH, DATA_PRECISION, DATA_SCALE, NULLABLE, COLUMN_ID
             FROM USER_TAB_COLUMNS
            WHERE TABLE_NAME = :table
            ORDER BY COLUMN_ID`,
          { table }
        );
        printRows(r.rows);
      });
      break;
    }

    case "counts":
      await withConnection(async (c) => {
        const t = await c.execute(
          "SELECT TABLE_NAME FROM USER_TABLES WHERE TABLE_NAME LIKE 'FMV_%' ORDER BY TABLE_NAME"
        );
        const counts = [];
        for (const row of t.rows) {
          const name = row.TABLE_NAME;
          const r = await c.execute(`SELECT COUNT(*) AS CNT FROM ${name}`);
          counts.push({ TABLE_NAME: name, ROWS: r.rows[0].CNT });
        }
        printRows(counts);
      });
      break;

    case "query":
    case "sql": {
      const sql = args.join(" ").trim();
      if (!sql) fail('Usage: node tools/db.mjs query "SELECT ..."');
      await withConnection(async (c) => {
        const r = await c.execute(sql, [], { maxRows: 500 });
        if (r.rows) printRows(r.rows);
        else console.log(`rows affected: ${r.rowsAffected ?? 0}`);
      });
      break;
    }

    default:
      console.log(`Usage:
  node tools/db.mjs ping
  node tools/db.mjs tables
  node tools/db.mjs describe <TABLE>
  node tools/db.mjs counts
  node tools/db.mjs query "SELECT ..."

Connection:
  user=${cfg.user}
  connect=${cfg.connectString}
`);
      process.exit(1);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
