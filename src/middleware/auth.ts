import type { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser } from '../db/repository.ts';
import { isLocalSessionToken, verifyLocalSessionToken } from '../../server/localAuth.ts';

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  displayName?: string;
  authProvider: 'firebase' | 'local';
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: '请先登录后再访问云端数据' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: '登录凭证缺失，请重新登录' });
    return;
  }

  if (isLocalSessionToken(token)) {
    const localUser = verifyLocalSessionToken(token);
    if (!localUser) {
      res.status(401).json({ error: '本地登录会话已失效，请重新登录' });
      return;
    }
    try {
      await getOrCreateUser(localUser.uid, localUser.username);
      req.user = {
        uid: localUser.uid,
        email: localUser.username,
        displayName: localUser.displayName,
        authProvider: 'local',
      };
      next();
    } catch (error) {
      console.error('Error hydrating local user:', error);
      res.status(500).json({ error: '读取账号信息失败，请稍后重试' });
    }
    return;
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      displayName: decodedToken.name,
      authProvider: 'firebase',
    };
    await getOrCreateUser(decodedToken.uid, decodedToken.email || '');
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: '登录状态已失效，请重新登录' });
  }
};
