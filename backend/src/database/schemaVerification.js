"use strict";

function parsePostgresTextArray(value) {
  if (value === "{}") return [];
  if (typeof value !== "string" || value.length < 2 || value[0] !== "{" || value[value.length - 1] !== "}") {
    throw new TypeError("Expected a PostgreSQL text array result.");
  }

  const values = [];
  const end = value.length - 1;
  let index = 1;

  while (index < end) {
    let item = "";
    const quoted = value[index] === '"';
    if (quoted) index += 1;
    let closedQuote = !quoted;

    while (index < end) {
      const character = value[index];
      if (character === "\\") {
        index += 1;
        if (index >= end) throw new TypeError("Malformed PostgreSQL text array escape.");
        item += value[index];
        index += 1;
      } else if (quoted && character === '"') {
        closedQuote = true;
        index += 1;
        break;
      } else if (!quoted && (character === "," || character === "}")) {
        break;
      } else {
        item += character;
        index += 1;
      }
    }

    if (!closedQuote) throw new TypeError("Malformed quoted PostgreSQL text array item.");
    if (!quoted && item === "NULL") values.push(null);
    else values.push(item);

    if (index < end) {
      if (value[index] !== ",") throw new TypeError("Malformed PostgreSQL text array delimiter.");
      index += 1;
      if (index === end) throw new TypeError("Malformed PostgreSQL text array trailing delimiter.");
    }
  }

  return values;
}

function normalizeTableNames(value) {
  const tableNames = Array.isArray(value) ? value : parsePostgresTextArray(value);
  if (!tableNames.every((name) => typeof name === "string")) {
    throw new TypeError("Schema inspection returned a table list containing a non-string value.");
  }
  return tableNames;
}

function assertExpectedTables(value, expectedTables) {
  if (!Array.isArray(expectedTables) || !expectedTables.every((name) => typeof name === "string")) {
    throw new TypeError("Expected table names must be an array of strings.");
  }

  const actualTables = normalizeTableNames(value);
  const actualSet = new Set(actualTables);
  const missing = expectedTables.filter((name) => !actualSet.has(name));
  if (missing.length > 0) {
    throw new Error(`Schema inspection is missing expected tables: ${missing.join(", ")}`);
  }
  return actualTables;
}

function parseRuntimeGrantStatements(schemaSql) {
  if (typeof schemaSql !== "string") throw new TypeError("Schema SQL must be a string.");

  const tableGrants = [];
  for (const match of schemaSql.matchAll(/GRANT\s+([A-Z,\s]+?)\s+ON\s+TABLE\s+public\.([a-z_][a-z0-9_]*)\s+TO\s+ngo_connect_runtime\s*;/gi)) {
    for (const privilegeType of match[1].split(",").map((value) => value.trim().toUpperCase()).filter(Boolean)) {
      tableGrants.push({ table_name: match[2], privilege_type: privilegeType });
    }
  }

  const columnGrants = [];
  for (const match of schemaSql.matchAll(/GRANT\s+([A-Z]+)\s*\(([^)]*)\)\s+ON\s+TABLE\s+public\.([a-z_][a-z0-9_]*)\s+TO\s+ngo_connect_runtime\s*;/gi)) {
    for (const column_name of match[2].split(",").map((value) => value.trim()).filter(Boolean)) {
      columnGrants.push({ table_name: match[3], column_name, privilege_type: match[1].toUpperCase() });
    }
  }

  return { tableGrants, columnGrants };
}

function expectedRuntimeColumnPrivileges({ columns, tableGrants, columnGrants, grantor, grantee }) {
  if (!Array.isArray(columns) || !Array.isArray(tableGrants) || !Array.isArray(columnGrants)
      || typeof grantor !== "string" || typeof grantee !== "string") {
    throw new TypeError("Runtime column privilege inputs have an unexpected shape.");
  }

  const columnLevelTypes = new Set(["SELECT", "INSERT", "UPDATE", "REFERENCES"]);
  const expected = new Map();
  const add = (table_name, column_name, privilege_type) => {
    if (!columnLevelTypes.has(privilege_type)) return;
    const row = {
      grantor,
      grantee,
      table_schema: "public",
      table_name,
      column_name,
      privilege_type,
      is_grantable: "NO",
    };
    expected.set(JSON.stringify(row), row);
  };

  for (const grant of tableGrants) {
    for (const column of columns) {
      if (column.table_name === grant.table_name) add(grant.table_name, column.column_name, grant.privilege_type);
    }
  }
  for (const grant of columnGrants) add(grant.table_name, grant.column_name, grant.privilege_type);

  return [...expected.values()].sort(comparePrivilegeRows);
}

function comparePrivilegeRows(left, right) {
  return JSON.stringify(left).localeCompare(JSON.stringify(right));
}

function assertRuntimeColumnPrivileges(actualRows, expectedRows) {
  if (!Array.isArray(actualRows) || !Array.isArray(expectedRows)) {
    throw new TypeError("Runtime column privilege rows must be arrays.");
  }

  const normalize = (row) => {
    const normalized = {
      grantor: row?.grantor,
      grantee: row?.grantee,
      table_schema: row?.table_schema,
      table_name: row?.table_name,
      column_name: row?.column_name,
      privilege_type: typeof row?.privilege_type === "string" ? row.privilege_type.toUpperCase() : row?.privilege_type,
      is_grantable: typeof row?.is_grantable === "string" ? row.is_grantable.toUpperCase() : row?.is_grantable,
    };
    if (Object.values(normalized).some((value) => typeof value !== "string")) {
      throw new TypeError("Runtime column privilege row has an unexpected shape.");
    }
    return normalized;
  };

  const actual = actualRows.map(normalize).sort(comparePrivilegeRows);
  const expected = expectedRows.map(normalize).sort(comparePrivilegeRows);
  if (new Set(actual.map((row) => JSON.stringify(row))).size !== actual.length) {
    throw new Error("Runtime column privileges contain duplicate rows.");
  }
  if (actual.length !== expected.length
      || actual.some((row, index) => JSON.stringify(row) !== JSON.stringify(expected[index]))) {
    throw new Error("Runtime column privileges do not match table-level expansion and explicit column grants.");
  }
  return actual;
}

function assertConstraintCatalog(rows, expectedCounts, {
  notNullConstraintCount,
  notNullAttributeCount,
  constraintTriggerCount,
  expectedConstraintTriggerCount,
} = {}) {
  if (!Array.isArray(rows)) throw new TypeError("Constraint catalog rows must be an array.");
  const counts = Object.create(null);
  for (const row of rows) {
    if (!row || typeof row.type !== "string" || !Number.isInteger(row.count) || row.count < 0) {
      throw new TypeError("Constraint catalog row has an unexpected shape.");
    }
    if (Object.hasOwn(counts, row.type)) throw new Error(`Duplicate constraint catalog type: ${row.type}`);
    counts[row.type] = row.count;
  }

  for (const type of ["f", "p", "c", "u"]) {
    const expected = expectedCounts?.[type];
    if (!Number.isInteger(expected) || expected < 0) throw new TypeError(`Missing expected constraint count for ${type}.`);
    if ((counts[type] || 0) !== expected) throw new Error(`Constraint count mismatch for ${type}.`);
  }

  for (const type of Object.keys(counts)) {
    if (!["f", "p", "c", "u", "n", "t"].includes(type)) {
      throw new Error(`Unexpected PostgreSQL constraint type: ${type}`);
    }
  }

  if (!Number.isInteger(notNullConstraintCount) || notNullConstraintCount < 0
      || !Number.isInteger(notNullAttributeCount) || notNullAttributeCount < 0
      || (counts.n || 0) !== notNullConstraintCount
      || notNullConstraintCount !== notNullAttributeCount) {
    throw new Error("NOT NULL constraints do not match pg_attribute.attnotnull.");
  }

  if (!Number.isInteger(constraintTriggerCount) || constraintTriggerCount < 0
      || !Number.isInteger(expectedConstraintTriggerCount) || expectedConstraintTriggerCount < 0
      || (counts.t || 0) !== constraintTriggerCount
      || constraintTriggerCount !== expectedConstraintTriggerCount) {
    throw new Error("Constraint trigger count does not match schema.sql.");
  }

  return { ...counts, n: notNullConstraintCount, t: constraintTriggerCount };
}

module.exports = {
  normalizeTableNames,
  assertExpectedTables,
  assertConstraintCatalog,
  parseRuntimeGrantStatements,
  expectedRuntimeColumnPrivileges,
  assertRuntimeColumnPrivileges,
};
