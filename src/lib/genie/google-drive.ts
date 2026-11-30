import 'server-only';
import { google } from 'googleapis';

const SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

export function isGenieDriveConfigured(): boolean {
  return Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
}

/**
 * Get Google Drive client using Service Account credentials from environment variables.
 */
export async function getDriveClient() {
  const jsonKey = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!jsonKey) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_KEY environment variable is not set.');
  }

  const credentials = JSON.parse(jsonKey);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: SCOPES,
  });

  return google.drive({ version: 'v3', auth });
}

/**
 * Read text content from a Google Drive file.
 */
export async function getFileContent(fileId: string): Promise<string> {
  const drive = await getDriveClient();
  const response = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'text' },
  );

  return response.data as string;
}

/**
 * Read binary content from a Google Drive file.
 */
export async function getFileBinary(fileId: string): Promise<Buffer> {
  const drive = await getDriveClient();
  const response = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'arraybuffer' },
  );

  return Buffer.from(response.data as ArrayBuffer);
}

/**
 * Export a Google Drive file (like a Word doc) as a PDF.
 */
export async function exportFileAsPdf(fileId: string): Promise<Buffer> {
  const drive = await getDriveClient();
  const response = await drive.files.export(
    { fileId, mimeType: 'application/pdf' },
    { responseType: 'arraybuffer' },
  );

  return Buffer.from(response.data as ArrayBuffer);
}
