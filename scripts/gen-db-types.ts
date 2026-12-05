/**
 * Generates types/supabase.ts from supabase/migrations/ without a live database.
 * Applies every migration to an in-memory PGlite (with the same auth stubs the
 * tests use), then reads the public schema's tables, views, functions and enums.
 *
 *   npm run db:types   write types/supabase.ts
 * tests/db-types.test.ts fails when the file is out of date.
 */
import { PGlite } from '@electric-sql/pglite';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const OUTPUT = 'types/supabase.ts';
/** pg_cron is not available in PGlite and creates no public objects. */
const SKIP = new Set(['20261012020000_recurring_cron.sql']);

const SCALARS: Record<string, string> = {
  bool: 'boolean', int2: 'number', int4: 'number', int8: 'number', float4: 'number', float8: 'number', numeric: 'number',
  json: 'Json', jsonb: 'Json', void: 'undefined', record: 'Json',
};
const tsType = (udt: string, enums: Set<string>): string => {
  if (udt.startsWith('_')) return `${tsType(udt.slice(1), enums)}[]`;
  if (enums.has(udt)) return `Database["public"]["Enums"]["${udt}"]`;
  return SCALARS[udt] ?? (udt === 'trigger' ? 'unknown' : 'string');
};
const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

export async function generate() {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create role anon;create role service_role;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;`);
    for (const file of (await readdir('supabase/migrations')).filter(f => f.endsWith('.sql') && !SKIP.has(f)).sort())
      await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));

    const enumRows = (await db.query<{ name: string; value: string }>(
      `select t.typname name, e.enumlabel value from pg_type t join pg_enum e on e.enumtypid=t.oid join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' order by t.typname, e.enumsortorder`)).rows;
    const enums = new Map<string, string[]>();
    for (const row of enumRows) enums.set(row.name, [...(enums.get(row.name) ?? []), row.value]);
    const enumNames = new Set(enums.keys());

    const relations = (await db.query<{ name: string; kind: string }>(
      `select c.relname name, c.relkind kind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','m') order by c.relname`)).rows;
    const columns = (await db.query<{ rel: string; name: string; udt: string; nullable: boolean; has_default: boolean; generated: boolean }>(
      `select c.relname rel, a.attname name, t.typname udt, not a.attnotnull nullable,
              (a.atthasdef or a.attidentity <> '') has_default, a.attgenerated <> '' generated
         from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace join pg_type t on t.oid=a.atttypid
        where n.nspname='public' and c.relkind in ('r','v','m') and a.attnum>0 and not a.attisdropped
        order by c.relname, a.attnum`)).rows;
    const fks = (await db.query<{ rel: string; name: string; cols: string[]; ref: string; ref_cols: string[]; one_to_one: boolean }>(
      `select c.relname rel, k.conname name,
              array(select attname from unnest(k.conkey) with ordinality u(n,i) join pg_attribute a on a.attrelid=k.conrelid and a.attnum=u.n order by i) cols,
              r.relname ref,
              array(select attname from unnest(k.confkey) with ordinality u(n,i) join pg_attribute a on a.attrelid=k.confrelid and a.attnum=u.n order by i) ref_cols,
              exists(select 1 from pg_index x where x.indrelid=k.conrelid and x.indisunique and x.indkey::int2[] @> k.conkey and array_length(x.indkey::int2[],1)=array_length(k.conkey,1)) one_to_one
         from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
         join pg_class r on r.oid=k.confrelid join pg_namespace rn on rn.oid=r.relnamespace
        where k.contype='f' and n.nspname='public' and rn.nspname='public' order by c.relname, k.conname`)).rows;
    // Single-column `check (col in ('a','b'))` constraints become literal unions.
    const checks = (await db.query<{ rel: string; col: string; def: string }>(
      `select c.relname rel, a.attname col, pg_get_constraintdef(k.oid) def
         from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
         join pg_attribute a on a.attrelid=k.conrelid and a.attnum=k.conkey[1]
        where k.contype='c' and n.nspname='public' and array_length(k.conkey,1)=1`)).rows;
    const literals = new Map<string, string>();
    for (const check of checks) {
      const match = check.def.match(/^CHECK \(\(\(?(\w+)\)?(?:::text)? = ANY \(\(?ARRAY\[(.*)\]\)?(?:::text\[\])?\)\)\)$/);
      if (!match || match[1] !== check.col) continue;
      const values = [...match[2].matchAll(/'((?:[^']|'')*)'::(?:text|character varying)/g)].map(m => m[1].replace(/''/g, "'"));
      if (values.length) literals.set(`${check.rel}.${check.col}`, values.map(v => JSON.stringify(v)).join(' | '));
    }
    const colType = (rel: string, c: { name: string; udt: string }) => literals.get(`${rel}.${c.name}`) ?? tsType(c.udt, enumNames);
    const functions = (await db.query<{ name: string; arg_names: string[] | null; arg_types: string[]; arg_modes: string[] | null; defaults: number; returns: string; returns_set: boolean }>(
      `select p.proname name, p.proargnames arg_names,
              array(select t.typname from unnest(p.proargtypes::oid[]) with ordinality u(o,i) join pg_type t on t.oid=u.o order by i) arg_types,
              p.proargmodes::text[] arg_modes, p.pronargdefaults defaults, rt.typname returns, p.proretset returns_set
         from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_type rt on rt.oid=p.prorettype
        where n.nspname='public' and p.prokind='f' and rt.typname <> 'trigger'
          and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))
        order by p.proname, p.oid`)).rows;

    const out: string[] = [
      '// Generated by scripts/gen-db-types.ts from supabase/migrations/. Do not edit.',
      '// Run `npm run db:types` after adding a migration.',
      '',
      'export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]',
      '',
      'export type Database = {',
      '  public: {',
    ];
    const block = (kind: 'r' | 'v') => {
      for (const rel of relations.filter(r => (kind === 'r' ? r.kind === 'r' : r.kind !== 'r'))) {
        const cols = columns.filter(c => c.rel === rel.name);
        out.push(`      ${key(rel.name)}: {`, '        Row: {');
        for (const c of cols) out.push(`          ${key(c.name)}: ${colType(rel.name, c)}${c.nullable || kind === 'v' ? ' | null' : ''}`);
        out.push('        }');
        if (kind === 'r') {
          for (const shape of ['Insert', 'Update'] as const) {
            out.push(`        ${shape}: {`);
            for (const c of cols) {
              const optional = shape === 'Update' || c.nullable || c.has_default || c.generated;
              out.push(`          ${key(c.name)}${optional ? '?' : ''}: ${c.generated ? 'never' : `${colType(rel.name, c)}${c.nullable ? ' | null' : ''}`}`);
            }
            out.push('        }');
          }
        }
        const rels = fks.filter(f => f.rel === rel.name);
        out.push(`        Relationships: [${rels.length ? '' : ']'}`);
        for (const f of rels) out.push('          {', `            foreignKeyName: ${JSON.stringify(f.name)}`, `            columns: ${JSON.stringify(f.cols)}`, `            isOneToOne: ${f.one_to_one}`, `            referencedRelation: ${JSON.stringify(f.ref)}`, `            referencedColumns: ${JSON.stringify(f.ref_cols)}`, '          },');
        if (rels.length) out.push('        ]');
        out.push('      }');
      }
    };
    out.push('    Tables: {'); block('r'); out.push('    }');
    out.push('    Views: {'); block('v'); out.push('    }');
    out.push('    Functions: {');
    const byName = new Map<string, typeof functions>();
    for (const f of functions) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
    for (const [name, overloads] of byName) {
      const shapes = overloads.map(f => {
        const inNames = (f.arg_names ?? []).filter((_, i) => !f.arg_modes || ['i', 'b', 'v'].includes(f.arg_modes[i]));
        const args = f.arg_types.map((t, i) => {
          const optional = i >= f.arg_types.length - f.defaults;
          return `${key(inNames[i] ?? `arg${i}`)}${optional ? '?' : ''}: ${tsType(t, enumNames)}`;
        });
        const ret = tsType(f.returns, enumNames);
        return `{ Args: ${args.length ? `{ ${args.join('; ')} }` : 'never'}; Returns: ${f.returns_set ? `${ret}[]` : ret} }`;
      });
      out.push(`      ${key(name)}: ${[...new Set(shapes)].join(' | ')}`);
    }
    out.push('    }');
    if (enums.size) {
      out.push('    Enums: {');
      for (const [name, values] of enums) out.push(`      ${key(name)}: ${values.map(v => JSON.stringify(v)).join(' | ')}`);
      out.push('    }');
    } else out.push('    Enums: { [_ in never]: never }');
    out.push('    CompositeTypes: { [_ in never]: never }', '  }', '}', '');
    out.push(
      'type PublicSchema = Database["public"]',
      'export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"]',
      'export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"]',
      'export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"]',
      'export type Views<T extends keyof PublicSchema["Views"]> = PublicSchema["Views"][T]["Row"]',
      '',
    );
    return out.join('\n');
  } finally {
    await db.close();
  }
}

if (process.argv[1]?.endsWith('gen-db-types.ts')) {
  void generate().then(async source => {
    await writeFile(OUTPUT, source);
    console.log(`Wrote ${OUTPUT}`);
  });
}
