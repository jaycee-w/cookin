import { NextRequest, NextResponse } from 'next/server';
import { appOrigin, CookinError, verifyOrigin } from '@/backend/workspaces/workspace-access';
import { demoCookie, startDemo } from '@/backend/workspaces/demo-sessions';

export async function POST(request: NextRequest) {
  try {
    verifyOrigin(request);
    const session = await startDemo(request.cookies.get(demoCookie)?.value);
    const response = NextResponse.json({ destination: `/workspace/${session.workspaceId}/decisions/${session.decisionId}` }, {
      headers: { 'Cache-Control': 'no-store' },
    });
    response.cookies.set(demoCookie, session.token, {
      httpOnly: true, secure: appOrigin().startsWith('https:'), sameSite: 'lax', path: '/', expires: session.expires,
    });
    return response;
  } catch (error) {
    if (error instanceof CookinError) return NextResponse.json({ message: error.message }, { status: error.status });
    console.error('Could not open sample workspace', error);
    return NextResponse.json({ message: 'Could not open the sample workspace. Try the quick walkthrough below.' }, { status: 500 });
  }
}
