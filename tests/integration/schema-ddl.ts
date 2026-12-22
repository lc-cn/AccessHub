import { is, SQL } from 'drizzle-orm'
import { getTableConfig, PgDialect, PgTable, type IndexedColumn, type PgColumn } from 'drizzle-orm/pg-core'
import * as schema from '../../lib/db/schema.ts'

const dialect = new PgDialect()
const identifier = (value: string) => `"${value.replaceAll('"', '""')}"`
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

function render(expression: SQL) {
  const query = dialect.sqlToQuery(expression)
  if (query.params.length) throw new Error(`Cannot inline parameters: ${query.sql}`)
  return query.sql
}

function columnDefinition(column: PgColumn) {
  if (column.generated || column.generatedIdentity) throw new Error(`Generated column ${column.name} is not supported by this test`)
  const parts = [identifier(column.name), column.getSQLType()]
  if (column.primary) parts.push('PRIMARY KEY')
  if (column.notNull) parts.push('NOT NULL')
  if (column.isUnique) parts.push('UNIQUE')
  if (column.default !== undefined) {
    parts.push('DEFAULT', is(column.default, SQL)
      ? render(column.default)
      : literal(String(column.mapToDriverValue(column.default))))
  }
  return parts.join(' ')
}

/**
 * Turns lib/db/schema.ts into DDL so PostgreSQL can normalise both sides of the
 * comparison. Schema features the project does not use yet throw instead of
 * being ignored: extend this file when schema.ts starts using them.
 */
export function schemaStatements() {
  const statements: string[] = []
  for (const table of Object.values(schema)) {
    if (!is(table, PgTable)) continue
    const config = getTableConfig(table)
    if (config.checks.length || config.foreignKeys.length || config.primaryKeys.length || config.uniqueConstraints.length || config.schema) {
      throw new Error(`Table ${config.name} uses checks, foreign keys or table-level keys; teach schema-ddl.ts about them`)
    }
    statements.push(`CREATE TABLE ${identifier(config.name)} (${config.columns.map(columnDefinition).join(', ')})`)
    for (const { config: index } of config.indexes) {
      const columns = index.columns.map((column) => {
        if (is(column, SQL)) return `(${render(column)})`
        const { name, indexConfig } = column as IndexedColumn
        return `${identifier(name!)} ${indexConfig.order ?? 'asc'} NULLS ${indexConfig.nulls ?? 'last'}`
      })
      statements.push([
        `CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX ${identifier(index.name!)} ON ${identifier(config.name)}`,
        `USING ${index.method ?? 'btree'} (${columns.join(', ')})`,
        index.where ? `WHERE ${render(index.where)}` : '',
      ].join(' '))
    }
  }
  return statements
}
