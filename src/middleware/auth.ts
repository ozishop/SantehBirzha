import type { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser } from '../db/users.ts';

export interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email: string;
    dbUserId: number;
  };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Требуется авторизация (отсутствует токен доступа)' });
    return;
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Требуется авторизация (пустой токен)' });
    return;
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch {
    res.status(401).json({ error: 'Сессия истекла или недействительна. Войдите снова.' });
    return;
  }

  try {
    const dbUser = await getOrCreateUser(decoded.uid, decoded.email || '');
    req.user = {
      uid: decoded.uid,
      email: decoded.email || '',
      dbUserId: dbUser.id,
    };
    next();
  } catch (error) {
    console.error('Auth middleware database error:', error);
    res.status(500).json({ error: 'Ошибка синхронизации учётной записи с базой данных' });
  }
}
