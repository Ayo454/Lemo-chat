function quoteSqlValue(value) {
  if (value === null) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("SQL parameters must be finite numbers.");
    return String(value);
  }
  if (typeof value === "string") {
    if (value.includes("\0")) throw new TypeError("SQL text parameters cannot contain a null byte.");
    return `E'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
  }
  throw new TypeError("SQL parameters must be strings, finite numbers, booleans, or null.");
}

function bindSqlParameters(statement, values) {
  if (typeof statement !== "string" || !Array.isArray(values)) {
    throw new TypeError("A SQL statement and parameter array are required.");
  }

  statement = statement.trimStart();
  let bound = "";
  let parameterIndex = 0;
  let state = "normal";

  for (let index = 0; index < statement.length; index += 1) {
    const character = statement[index];
    const next = statement[index + 1];

    if (state === "single") {
      bound += character;
      if (character === "'" && next === "'") {
        bound += next;
        index += 1;
      } else if (character === "'") {
        state = "normal";
      }
      continue;
    }

    if (state === "double") {
      bound += character;
      if (character === '"' && next === '"') {
        bound += next;
        index += 1;
      } else if (character === '"') {
        state = "normal";
      }
      continue;
    }

    if (state === "line-comment") {
      bound += character;
      if (character === "\n") state = "normal";
      continue;
    }

    if (state === "block-comment") {
      bound += character;
      if (character === "*" && next === "/") {
        bound += next;
        index += 1;
        state = "normal";
      }
      continue;
    }

    if (character === "'" ) {
      state = "single";
      bound += character;
    } else if (character === '"') {
      state = "double";
      bound += character;
    } else if (character === "-" && next === "-") {
      state = "line-comment";
      bound += character + next;
      index += 1;
    } else if (character === "/" && next === "*") {
      state = "block-comment";
      bound += character + next;
      index += 1;
    } else if (character === "?") {
      if (parameterIndex >= values.length) {
        throw new TypeError("SQL statement has more placeholders than supplied parameters.");
      }
      bound += quoteSqlValue(values[parameterIndex]);
      parameterIndex += 1;
    } else {
      bound += character;
    }
  }

  if (parameterIndex !== values.length) {
    throw new TypeError("SQL statement has fewer placeholders than supplied parameters.");
  }
  if (state === "single" || state === "double" || state === "block-comment") {
    throw new TypeError("SQL statement contains an unclosed quoted value or comment.");
  }

  return bound;
}

module.exports = { bindSqlParameters };
