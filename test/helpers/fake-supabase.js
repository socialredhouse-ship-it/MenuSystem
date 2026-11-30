'use strict';

// A very small in-memory stand-in for the supabase-js client: just the calls the printer code makes.
// Install it before requiring any module that needs ../db/supabase:
//   const fake = require('./helpers/fake-supabase').install();

const path = require('path');

function createFake() {
  let tables = {};
  let missingTables = new Set();
  let nextId = 1;
  const admins = new Set();

  const api = {
    reset() { tables = { site_settings: [], orders: [], order_items: [], print_jobs: [], profiles: [] }; missingTables = new Set(); nextId = 1; admins.clear(); },
    table(name) { return tables[name] || (tables[name] = []); },
    dropTable(name) { missingTables.add(name); },
    addAdmin(id) { admins.add(id); tables.profiles.push({ id, is_admin: true }); },
    from(name) { return new Query(name); },
    auth: {
      async getUser(token) {
        if (token === 'admin-token') return { data: { user: { id: 'admin-1', email: 'admin@example.com' } }, error: null };
        return { data: { user: null }, error: { message: 'bad token' } };
      },
    },
  };

  class Query {
    constructor(table) {
      this.name = table;
      this.op = 'select';
      this.filters = [];
      this.payload = null;
      this.orderBy = null;
      this.max = null;
      this.cols = '*';
      this.one = false;       // single() / maybeSingle()
      this.required = false;  // single() errors on no row
    }

    select(cols) { if (this.op === 'select') this.cols = cols || '*'; return this; }
    insert(row) { this.op = 'insert'; this.payload = row; return this; }
    update(values) { this.op = 'update'; this.payload = values; return this; }
    upsert(row) { this.op = 'upsert'; this.payload = row; return this; }
    eq(column, value) { this.filters.push([column, (row) => row[column] === value]); return this; }
    neq(column, value) { this.filters.push([column, (row) => row[column] !== value]); return this; }
    is(column, value) { this.filters.push([column, (row) => (value === null ? row[column] == null : row[column] === value)]); return this; }
    order(column, { ascending = true } = {}) { this.orderBy = { column, ascending }; return this; }
    limit(n) { this.max = n; return this; }
    maybeSingle() { this.one = true; return this; }
    single() { this.one = true; this.required = true; return this; }
    then(resolve, reject) { return Promise.resolve(this.run()).then(resolve, reject); }

    matches(row) { return this.filters.every(([, test]) => test(row)); }

    run() {
      if (missingTables.has(this.name)) {
        return { data: null, error: { code: '42P01', message: `relation "${this.name}" does not exist` } };
      }
      const rows = api.table(this.name);
      let result;
      if (this.op === 'insert') {
        const row = { id: nextId++, created_at: new Date().toISOString(), ...this.payload };
        rows.push(row);
        result = [row];
      } else if (this.op === 'update') {
        result = rows.filter((r) => this.matches(r));
        result.forEach((r) => Object.assign(r, this.payload));
      } else if (this.op === 'upsert') {
        const index = rows.findIndex((r) => r.key === this.payload.key);
        if (index >= 0) Object.assign(rows[index], this.payload); else rows.push({ ...this.payload });
        result = [this.payload];
      } else {
        result = rows.filter((r) => this.matches(r));
        if (this.orderBy) {
          const { column, ascending } = this.orderBy;
          result = [...result].sort((a, b) => (a[column] > b[column] ? 1 : a[column] < b[column] ? -1 : 0) * (ascending ? 1 : -1));
        }
        if (this.max != null) result = result.slice(0, this.max);
        if (this.name === 'orders' && /order_items/.test(this.cols)) {
          result = result.map((o) => ({ ...o, order_items: api.table('order_items').filter((i) => i.order_id === o.id) }));
        }
      }
      if (this.one) {
        if (!result.length) {
          return this.required ? { data: null, error: { code: 'PGRST116', message: 'no rows' } } : { data: null, error: null };
        }
        return { data: result[0], error: null };
      }
      return { data: result, error: null };
    }
  }

  api.reset();
  return api;
}

function install() {
  const fake = createFake();
  const target = require.resolve('../../db/supabase');
  require.cache[target] = { id: target, filename: target, loaded: true, exports: fake, path: path.dirname(target), children: [], paths: [] };
  return fake;
}

module.exports = { install };
