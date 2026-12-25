import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import { registerCookingApi } from '../cooking.js';
import db from '../db.js';
import { sendThumb } from './media.js';

/** 집밥 월드컵 (승하·하람 전용 — 다른 계정은 모든 /api/cooking/* 가 404). */
export function registerCookingRoutes(app: FastifyInstance) {
  registerCookingApi(app, { db, authenticate, sendThumb });
}
