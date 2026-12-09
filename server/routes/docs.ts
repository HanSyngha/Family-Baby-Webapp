import type { FastifyInstance } from 'fastify';
import path from 'path';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { registerDocsApi } from '../docs.js';

/**
 * 파일(옛 '문서') (승하·하람 전용 — 다른 계정은 모든 /api/docs/* 가 404).
 * 옛 저장소: DOCS_DIR 환경변수(로컬 시험용)가 있으면 그것, 없으면 데이터 폴더 아래 docs/ (UUID 이름).
 * 폴더 tree 저장소: FILES_DIR 환경변수가 있으면 그것, 없으면 데이터 폴더 아래 files/ (<폴더>/<원래 이름>).
 * 갤러리 originals/와 다른 폴더라 고아 파일 정리·땅콩땅콩 동기화·Peanut World 어느 경로에도 안 걸린다.
 */
export const DOCS_DIR = process.env.DOCS_DIR
  ? path.resolve(process.env.DOCS_DIR)
  : path.resolve('data', 'docs');

export const FILES_DIR = process.env.FILES_DIR
  ? path.resolve(process.env.FILES_DIR)
  : path.resolve('data', 'files');

export function registerDocsRoutes(app: FastifyInstance) {
  registerDocsApi(app, { db, dir: DOCS_DIR, filesDir: FILES_DIR, authenticate });
}
