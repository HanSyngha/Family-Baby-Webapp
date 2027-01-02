import type { FastifyInstance } from 'fastify';
import path from 'path';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { registerHousingApi } from '../housing.js';

/**
 * 집 구하기 (승하·하람 전용 — 다른 계정은 모든 /api/housing/* 가 404).
 * 매물 자료 폴더: HOUSING_DIR 환경변수(로컬 시험용)가 있으면 그것, 없으면 데이터 폴더 아래 housing/.
 * 폴더는 만들지 않는다 — 자료는 밖에서 넣어 주고, 없으면 화면이 '아직 매물 데이터가 없어요'를 보인다.
 */
export const HOUSING_DIR = process.env.HOUSING_DIR
  ? path.resolve(process.env.HOUSING_DIR)
  : path.resolve('data', 'housing');

export function registerHousingRoutes(app: FastifyInstance) {
  registerHousingApi(app, {
    db,
    dir: HOUSING_DIR,
    viewingsDir: path.resolve('data', 'housing-viewings'),
    dataDir: path.resolve('data'),
    authenticate,
  });
}
