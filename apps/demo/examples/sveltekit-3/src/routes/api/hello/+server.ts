import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => json({ message: `Hello, ${url.searchParams.get('name') ?? 'world'}!` });
