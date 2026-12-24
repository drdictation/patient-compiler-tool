import { NextResponse } from 'next/server';
import { getAllPatientDirectory } from '@/lib/data';
import { isAuthenticated } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
    if (!(await isAuthenticated())) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        const patients = await getAllPatientDirectory();
        return NextResponse.json({ patients });
    } catch (err: any) {
        return NextResponse.json({ error: err.message || 'Failed to load directory' }, { status: 500 });
    }
}
