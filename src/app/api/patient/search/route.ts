
import { NextResponse } from 'next/server';
import { getAllPatientDirectory } from '@/lib/data';
import { isAuthenticated } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
    if (!await isAuthenticated()) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const query = searchParams.get('q')?.trim().toLowerCase();

    if (!query || query.length < 2) {
        return NextResponse.json({ patients: [] });
    }

    try {
        const directory = await getAllPatientDirectory();
        const matches = directory
            .filter((p) =>
                p.display_name.toLowerCase().includes(query) ||
                p.normalized_name.toLowerCase().includes(query) ||
                (p.referring_doctor && p.referring_doctor.toLowerCase().includes(query))
            )
            .slice(0, 10)
            .map((p) => ({
                id: p.id,
                display_name: p.display_name,
                date_of_birth: p.date_of_birth ?? null,
            }));

        return NextResponse.json({ patients: matches });
    } catch (err: any) {
        return NextResponse.json({ error: err.message || 'Search failed' }, { status: 500 });
    }
}
