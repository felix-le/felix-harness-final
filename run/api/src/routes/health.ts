import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import { pool } from '../db.js';

const schema = { response: { 200: Type.Object({ status: Type.Literal('ok') }) } };

export default async function health(app: FastifyInstance) {
  const handler = async () => {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  };
  app.get('/api/health', { schema }, handler);
  app.get('/health', { schema: { ...schema, hide: true } as never }, handler); // compose healthcheck / smoke path
}
