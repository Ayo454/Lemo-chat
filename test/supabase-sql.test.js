const test = require("node:test");
const assert = require("node:assert/strict");
const { bindSqlParameters } = require("../supabase-sql");

test("binds parameters without replacing question marks inside SQL strings or comments", () => {
  const statement = "SELECT ? AS \"value\", '?' AS literal -- ?\nWHERE id = ?";
  const value = "O'Riley; DROP TABLE users\\folder";
  assert.equal(
    bindSqlParameters(statement, [value, 42]),
    "SELECT E'O''Riley; DROP TABLE users\\\\folder' AS \"value\", '?' AS literal -- ?\nWHERE id = 42"
  );
});

test("binds null and boolean values as SQL literals", () => {
  assert.equal(
    bindSqlParameters("UPDATE users SET suspended = ? WHERE about IS ?", [false, null]),
    "UPDATE users SET suspended = FALSE WHERE about IS NULL"
  );
});

test("removes leading whitespace before binding multiline SQL", () => {
  assert.equal(
    bindSqlParameters("\n\t  INSERT INTO pending_registrations (email) VALUES (?)", ["person@example.com"]),
    "INSERT INTO pending_registrations (email) VALUES (E'person@example.com')"
  );
});

test("rejects a placeholder count that does not match the parameters", () => {
  assert.throws(() => bindSqlParameters("SELECT ?", []), /more placeholders/);
  assert.throws(() => bindSqlParameters("SELECT 1", [1]), /fewer placeholders/);
});
