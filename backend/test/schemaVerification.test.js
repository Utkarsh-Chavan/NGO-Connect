"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  normalizeTableNames,
  assertExpectedTables,
  assertConstraintCatalog,
  parseRuntimeGrantStatements,
  expectedRuntimeColumnPrivileges,
  assertRuntimeColumnPrivileges,
} = require("../src/database/schemaVerification");
const schemaSql = fs.readFileSync(path.resolve(__dirname, "../../database/schema.sql"), "utf8");

test("normalizes a native PostgreSQL text array", () => {
  assert.deepEqual(normalizeTableNames(["causes", "users"]), ["causes", "users"]);
});

test("normalizes a raw PostgreSQL array result", () => {
  assert.deepEqual(normalizeTableNames("{causes,users}"), ["causes", "users"]);
});

test("handles quoted and escaped PostgreSQL array values", () => {
  assert.deepEqual(normalizeTableNames('{"table,one","table\\\"two"}'), ["table,one", 'table"two']);
});

test("normalizes an empty PostgreSQL array", () => {
  assert.deepEqual(normalizeTableNames("{}"), []);
  assert.deepEqual(normalizeTableNames([]), []);
});

test("verifies NOT NULL catalog entries against pg_attribute", () => {
  assert.deepEqual(assertConstraintCatalog([
    { type: "f", count: 22 }, { type: "p", count: 17 },
    { type: "c", count: 43 }, { type: "u", count: 10 }, { type: "n", count: 91 },
  ], { f: 22, p: 17, c: 43, u: 10 }, {
    notNullConstraintCount: 91,
    notNullAttributeCount: 91,
    constraintTriggerCount: 0,
    expectedConstraintTriggerCount: 0,
  }).n, 91);

  assert.throws(() => assertConstraintCatalog([
    { type: "f", count: 22 }, { type: "p", count: 17 },
    { type: "c", count: 43 }, { type: "u", count: 10 }, { type: "n", count: 90 },
  ], { f: 22, p: 17, c: 43, u: 10 }, {
    notNullConstraintCount: 90,
    notNullAttributeCount: 91,
    constraintTriggerCount: 0,
    expectedConstraintTriggerCount: 0,
  }), /attnotnull/);
});

test("verifies constraint trigger catalog entries against schema.sql", () => {
  const constraintTriggerDefinitions = [...schemaSql.matchAll(/^\s*CREATE\s+CONSTRAINT\s+TRIGGER\s+/gim)];
  assert.equal(constraintTriggerDefinitions.length, 2);
  assert.deepEqual(assertConstraintCatalog([
    { type: "f", count: 22 }, { type: "p", count: 17 },
    { type: "c", count: 43 }, { type: "u", count: 10 },
    { type: "n", count: 91 }, { type: "t", count: 2 },
  ], { f: 22, p: 17, c: 43, u: 10 }, {
    notNullConstraintCount: 91,
    notNullAttributeCount: 91,
    constraintTriggerCount: 2,
    expectedConstraintTriggerCount: constraintTriggerDefinitions.length,
  }).t, 2);

  assert.throws(() => assertConstraintCatalog([
    { type: "f", count: 22 }, { type: "p", count: 17 },
    { type: "c", count: 43 }, { type: "u", count: 10 },
    { type: "n", count: 91 }, { type: "t", count: 1 },
  ], { f: 22, p: 17, c: 43, u: 10 }, {
    notNullConstraintCount: 91,
    notNullAttributeCount: 91,
    constraintTriggerCount: 1,
    expectedConstraintTriggerCount: constraintTriggerDefinitions.length,
  }), /Constraint trigger count/);
});

test("schema.sql matches the expected tables and catalog object counts", () => {
  const tableBlocks = [...schemaSql.matchAll(/^\s*CREATE\s+TABLE\s+(?:public\.)?[a-z_][a-z0-9_]*[\s\S]*?^\s*\);/gim)];
  const indexes = [...schemaSql.matchAll(/^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+/gim)];
  const constraints = tableBlocks.flatMap((block) => [...block[0].matchAll(/\bCONSTRAINT\s+[a-z_][a-z0-9_]*/gi)]);
  const constraintTriggers = [...schemaSql.matchAll(/^\s*CREATE\s+CONSTRAINT\s+TRIGGER\s+/gim)];
  const expected = {
    tables: tableBlocks.length,
    indexes: indexes.length,
    foreignKeys: (schemaSql.match(/\bREFERENCES\s+[a-z_][a-z0-9_]*\s*\(/gi) || []).length,
    primaryKeys: (schemaSql.match(/\bPRIMARY\s+KEY\b/gi) || []).length,
    checkConstraints: (schemaSql.match(/\bCHECK\s*\(/gi) || []).length,
    uniqueConstraints: tableBlocks.reduce((total, block) => total + (block[0].match(/\bUNIQUE\b/gi) || []).length, 0),
    namedConstraints: constraints.length,
    constraintTriggers: constraintTriggers.length,
  };
  assert.deepEqual(expected, {
    tables: 18,
    indexes: 25,
    foreignKeys: 23,
    primaryKeys: 18,
    checkConstraints: 45,
    uniqueConstraints: 11,
    namedConstraints: 44,
    constraintTriggers: 2,
  });
});

test("password reset schema and migration agree on secure token storage and runtime grants", () => {
  const migration = fs.readFileSync(path.resolve(__dirname, "../../database/migrations/007_password_reset_tokens.sql"), "utf8");
  for (const sql of [schemaSql, migration]) {
    assert.match(sql, /CREATE TABLE\s+(?:public\.)?password_reset_tokens/i);
    assert.match(sql, /token_hash BYTEA NOT NULL UNIQUE/i);
    assert.match(sql, /octet_length\(token_hash\) = 32/i);
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE ON TABLE public\.password_reset_tokens TO ngo_connect_runtime/i);
    assert.match(sql, /GRANT UPDATE\s*\(/i);
    assert.match(sql, /password_hash[\s\S]{0,300}ON TABLE public\.users TO ngo_connect_runtime/i);
  }
  assert.match(migration, /^(?:--[^\r\n]*(?:\r?\n|$))*BEGIN;/);
  assert.match(migration.trimEnd(), /COMMIT;$/);
  assert.doesNotMatch(migration, /^\s*DROP\s+/im);
});

test("expands table grants when verifying role_column_grants", () => {
  const grants = parseRuntimeGrantStatements(`
    GRANT SELECT, INSERT, DELETE ON TABLE public.users TO ngo_connect_runtime;
    GRANT UPDATE (name, status) ON TABLE public.users TO ngo_connect_runtime;
    GRANT SELECT, INSERT ON TABLE public.notifications TO ngo_connect_runtime;
    GRANT UPDATE (read_at) ON TABLE public.notifications TO ngo_connect_runtime;
  `);
  const columns = [
    { table_name: "users", column_name: "user_id" },
    { table_name: "users", column_name: "name" },
    { table_name: "users", column_name: "status" },
    { table_name: "notifications", column_name: "read_at" },
  ];
  const expected = expectedRuntimeColumnPrivileges({
    columns,
    ...grants,
    grantor: "ngo_connect_owner",
    grantee: "ngo_connect_runtime",
  });

  assert.equal(expected.length, 11);
  assert.ok(expected.some((row) => row.table_name === "users" && row.column_name === "user_id" && row.privilege_type === "SELECT"));
  assert.ok(expected.some((row) => row.table_name === "users" && row.column_name === "name" && row.privilege_type === "INSERT"));
  assert.ok(expected.some((row) => row.table_name === "users" && row.column_name === "status" && row.privilege_type === "UPDATE"));
  assert.equal(expected.some((row) => row.privilege_type === "DELETE"), false);
  assert.deepEqual(assertRuntimeColumnPrivileges(expected, expected), expected);

  const explicitColumnUpdatesOnly = expected.filter((row) => row.privilege_type === "UPDATE");
  assert.equal(explicitColumnUpdatesOnly.length, 3);
  assert.throws(() => assertRuntimeColumnPrivileges(explicitColumnUpdatesOnly, expected), /table-level expansion/);
  assert.throws(() => assertRuntimeColumnPrivileges(
    expected.map((row) => ({ ...row, grantee: "PUBLIC" })),
    expected,
  ), /table-level expansion/);
});

test("parses NGO Connect runtime table and column grants from schema.sql", () => {
  const grants = parseRuntimeGrantStatements(schemaSql);
  assert.equal(grants.tableGrants.length, 43);
  assert.equal(grants.columnGrants.length, 13);
  assert.deepEqual(grants.columnGrants.filter((grant) => grant.table_name === "notifications"), [
    { table_name: "notifications", column_name: "read_at", privilege_type: "UPDATE" },
  ]);
  assert.deepEqual(grants.columnGrants.filter((grant) => grant.table_name === "users").map((grant) => grant.column_name), [
    "name", "password_hash", "email_verified", "email_verified_at", "is_suspended", "suspended_at",
    "suspended_by_user_id", "suspension_reason", "phone", "city", "availability", "updated_at",
  ]);
});

test("reports missing expected names from either supported result shape", () => {
  assert.throws(() => assertExpectedTables("{causes}", ["causes", "users"]), /users/);
  assert.deepEqual(assertExpectedTables(["users", "causes"], ["causes", "users"]), ["users", "causes"]);
});

test("rejects unexpected result shapes and invalid entries", () => {
  for (const value of [null, undefined, {}, 3, "not-an-array", "{users", "{users,}", "{NULL}", ["users", null], ["users", 4]]) {
    assert.throws(() => normalizeTableNames(value), TypeError, `expected rejection for ${String(value)}`);
  }
});

test("rejects invalid expected table lists", () => {
  assert.throws(() => assertExpectedTables(["users"], "users"), TypeError);
});
