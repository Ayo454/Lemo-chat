const { createClient } = require("@supabase/supabase-js");
const { bindSqlParameters } = require("./supabase-sql");

const projectId = process.env.SUPABASE_PROJECT_ID;
if (projectId && !/^[a-z0-9-]+$/.test(projectId)) {
  throw new Error("SUPABASE_PROJECT_ID must be the project reference from the Supabase dashboard.");
}
const supabaseUrl = process.env.SUPABASE_URL || (
  projectId ? `https://${projectId}.supabase.co` : ""
);
const secretKey = process.env.SUPABASE_SECRET_KEY;

if (!supabaseUrl || !secretKey) {
  throw new Error("SUPABASE_PROJECT_ID (or SUPABASE_URL) and SUPABASE_SECRET_KEY are required.");
}

const parsedUrl = new URL(supabaseUrl);
if (
  !["https:", "http:"].includes(parsedUrl.protocol) ||
  (parsedUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(parsedUrl.hostname)) ||
  parsedUrl.username ||
  parsedUrl.password
) {
  throw new Error("SUPABASE_URL must be an HTTPS project URL.");
}

const client = createClient(parsedUrl.origin, secretKey, {
  auth: {
    autoRefreshToken: false,
    detectSessionInUrl: false,
    persistSession: false
  }
});

function throwIfError(error) {
  if (!error) return;
  const wrapped = new Error(error.message || "The Supabase API request failed.");
  for (const key of ["code", "details", "hint", "status"]) {
    if (error[key] !== undefined) wrapped[key] = error[key];
  }
  throw wrapped;
}

async function rpc(name, parameters) {
  const { data, error } = await client.rpc(name, parameters);
  throwIfError(error);
  return data;
}

async function execute(statement, operation, values) {
  const { data, error } = await client.rpc("luma_execute_sql", {
    p_statement: bindSqlParameters(statement, values),
    p_operation: operation
  });
  throwIfError(error);
  return data;
}

const db = {
  prepare(statement) {
    return {
      get: (...values) => execute(statement, "get", values),
      all: (...values) => execute(statement, "all", values),
      run: (...values) => execute(statement, "run", values)
    };
  },
  rpc,
  async checkReady() {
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
    await Promise.all(requiredTables.map((table) =>
      execute(`SELECT 1 FROM public.${table} LIMIT 0`, "all", [])
    ));
  },
  close: async () => {}
};

module.exports = db;
