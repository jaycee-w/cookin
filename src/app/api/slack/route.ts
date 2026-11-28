import { after } from 'next/server';
import { handleSlack } from '@/backend/integrations/team-connectors';

export function POST(request: Request) {
  return handleSlack(request, after);
}
