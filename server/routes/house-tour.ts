import type { FastifyInstance } from 'fastify';
import path from 'path';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { registerHouseTourApi } from '../house-tour.js';

export const HOUSE_TOUR_DIR = process.env.HOUSE_TOUR_DIR
  ? path.resolve(process.env.HOUSE_TOUR_DIR)
  : path.resolve('data', 'house-tour');

export function registerHouseTourRoutes(app: FastifyInstance) {
  registerHouseTourApi(app, { db, dir: HOUSE_TOUR_DIR, authenticate });
}
