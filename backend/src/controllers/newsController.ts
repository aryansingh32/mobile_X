import { Request, Response } from 'express';
import { fetchNewsFromDb } from '../services/rssService';
import prisma from '../config/db';
import { sendServerError } from '../utils/errorResponse';

export const getNews = async (req: Request, res: Response) => {
  try {
    const parsedCursor = parseInt(req.query.cursor as string, 10);
    const cursor = Number.isFinite(parsedCursor) && parsedCursor > 0 ? parsedCursor : undefined;
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 20, 1), 50);
    const category = req.query.category as string | undefined;
    const source = req.query.source as string | undefined;
    const result = await fetchNewsFromDb(cursor, limit, category, source);
    res.json(result);
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const getFilters = async (req: Request, res: Response) => {
  try {
    const categories = await prisma.category.findMany({
      where: { isDiscoverFilter: true, active: true },
      orderBy: { sortOrder: 'asc' },
      select: { name: true, imageUrl: true }
    });
    
    const sources = await prisma.rssSource.findMany({
      where: { isDiscoverFilter: true, active: true },
      orderBy: { sortOrder: 'asc' },
      select: { name: true, imageUrl: true }
    });
    
    res.json({
      categories,
      sources
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const getNewsById = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Article not found' });
    const article = await prisma.newsArticle.findUnique({
      where: { id },
      include: { category: true }
    });
    if (!article) return res.status(404).json({ error: 'Article not found' });
    res.json({ data: article });
  } catch (error: any) {
    sendServerError(res, error);
  }
};
