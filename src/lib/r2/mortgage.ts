import "server-only";
import { GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getR2Client, getR2BucketName } from "./client";

/**
 * Object key layout for mortgage income evidence (SA302s, Tax Year
 * Overviews): users/{userId}/mortgage/{recordId}.pdf — its own prefix,
 * standalone file, same reasoning as lib/r2/personal-documents.ts. These
 * carry UTR/NI numbers and full income, so: private objects only, served
 * through a short-lived signed URL, never a public R2 URL.
 */
export function buildMortgageDocumentKey(userId: string, recordId: string): string {
    return `users/${userId}/mortgage/${recordId}.pdf`;
}

export async function uploadMortgageDocumentObject(key: string, body: Buffer, contentType: string): Promise<void> {
    await getR2Client().send(new PutObjectCommand({ Bucket: getR2BucketName(), Key: key, Body: body, ContentType: contentType }));
}

export async function getSignedMortgageDocumentUrl(key: string, expiresInSeconds = 300): Promise<string> {
    return getSignedUrl(getR2Client(), new GetObjectCommand({ Bucket: getR2BucketName(), Key: key }), { expiresIn: expiresInSeconds });
}

export async function deleteMortgageDocumentObject(key: string): Promise<void> {
    await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: key }));
}
