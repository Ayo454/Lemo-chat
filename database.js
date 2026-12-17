const { Pool } = require("pg");

const connectionString = process.env.SUPABASE_DB_URL;
if (!connectionString) {
  throw new Error("SUPABASE_DB_URL is required. Add the Supabase PostgreSQL connection string to the environment.");
}

const databaseUrl = new URL(connectionString);
for (const parameter of ["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey"]) {
  databaseUrl.searchParams.delete(parameter);
}

const ssl = { rejectUnauthorized: true };
if (process.env.SUPABASE_SSL_CA) {
  ssl.ca = process.env.SUPABASE_SSL_CA.replace(/\\n/g, "\n");
}

const pool = new Pool({
  connectionString: databaseUrl.toString(),
  ssl,
  max: 10
});

pool.on("error", (error) => {
  console.error("Unexpected Supabase PostgreSQL pool error:", error);
});

function parameterize(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function createDatabase(executor) {
  return {
    prepare(sql) {
      const statement = parameterize(sql);
      return {
        async get(...values) {
          const result = await executor.query(statement, values);
          return result.rows[0];
        },
        async all(...values) {
          const result = await executor.query(statement, values);
          return result.rows;
        },
        async run(...values) {
          const result = await executor.query(statement, values);
          return { changes: result.rowCount };
        }
      };
    }
  };
}

const db = createDatabase(pool);

db.transaction = (callback) => async (...args) => {
  const client = await pool.connect();
  const transactionDb = createDatabase(client);
  try {
    await client.query("BEGIN");
    const result = await callback(transactionDb, ...args);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

db.checkReady = async () => {
  const requiredTables = [
    "users",
    "pending_registrations",
    "sessions",
    "contacts",
    "conversations",
    "conversation_members",
    "messages",
    "statuses",
    "user_settings",
    "feedback",
    "activity_logs",
    "billing_settings",
    "phone_numbers",
    "billing_orders"
  ];
  await Promise.all(requiredTables.map((table) => pool.query(`SELECT 1 FROM public.${table} LIMIT 0`)));
};
db.close = () => pool.end();

module.exports = db;
