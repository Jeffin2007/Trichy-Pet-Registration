<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

/**
 * Private write-once file storage (outside web root) for uploaded citizen documents and official licence PDFs.
 */
final class StorageService
{
    private const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB per attachment

    /** @var array<string, string> */
    private const ALLOWED_MIME_EXT = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'application/pdf' => 'pdf',
    ];

    /**
     * Validates and stores a base64 dataUrl attachment privately outside the web root.
     *
     * @return array{attachmentId: string, originalName: string, mimeType: string, size: int, sha256: string, relPath: string}
     */
    public static function storeBase64Attachment(
        string $petId,
        string $docType,
        string $originalName,
        string $dataUrl
    ): array {
        if (!preg_match('/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,(.+)$/is', trim($dataUrl), $m)) {
            Security::jsonError(400, "Invalid attachment format for {$docType}.", 'INVALID_UPLOAD');
        }
        $bytes = base64_decode(preg_replace('/\s+/', '', $m[2]) ?? '', true);
        if ($bytes === false || $bytes === '') {
            Security::jsonError(400, "Corrupted base64 attachment for {$docType}.", 'INVALID_UPLOAD');
        }
        if (strlen($bytes) > self::MAX_UPLOAD_BYTES) {
            Security::jsonError(413, "Attachment {$docType} exceeds the 5 MB limit.", 'PAYLOAD_TOO_LARGE');
        }

        // Verify real magic-byte MIME type (never trust client-declared Content-Type or extension)
        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $detectedMime = (string)$finfo->buffer($bytes);
        if (!isset(self::ALLOWED_MIME_EXT[$detectedMime])) {
            Security::jsonError(400, "Unsupported file type ({$detectedMime}) for {$docType}. Only JPEG, PNG, WebP, and PDF are allowed.", 'INVALID_MIME');
        }
        if ($docType === 'petPhoto' && $detectedMime === 'application/pdf') {
            Security::jsonError(400, 'Pet photograph must be a JPEG, PNG, or WebP image.', 'INVALID_MIME');
        }

        $ext = self::ALLOWED_MIME_EXT[$detectedMime];
        $attachmentId = 'att-' . Security::uuidV4();
        $safePet = preg_replace('/[^A-Za-z0-9_-]/', '_', $petId) ?? 'pet';
        $relPath = "attachments/{$safePet}/{$attachmentId}.{$ext}";
        $sha256 = self::writeOnce($relPath, $bytes);

        return [
            'attachmentId' => $attachmentId,
            'originalName' => substr(preg_replace('/[^\w.\- ]/u', '_', basename($originalName)) ?? 'document', 0, 180),
            'mimeType' => $detectedMime,
            'size' => strlen($bytes),
            'sha256' => $sha256,
            'relPath' => $relPath,
        ];
    }

    /**
     * Write-once exclusive PDF storage ('xb' mode fails if file exists — never overwrites).
     *
     * @return array{relPath: string, sha256: string, byteLength: int}
     */
    public static function storeImmutableLicencePdf(
        string $licenceNumber,
        int $versionNumber,
        string $variant,
        string $pdfBytes
    ): array {
        $safeLic = preg_replace('/[^A-Za-z0-9._-]/', '_', $licenceNumber) ?? 'LICENCE';
        $suffix = $variant === 'official' ? 'OFFICIAL' : 'PRINT_READY_300DPI';
        $relPath = "licences/{$safeLic}/v{$versionNumber}/{$safeLic}_v{$versionNumber}_{$suffix}.pdf";
        $sha256 = self::writeOnce($relPath, $pdfBytes);
        return [
            'relPath' => $relPath,
            'sha256' => $sha256,
            'byteLength' => strlen($pdfBytes),
        ];
    }

    private static function writeOnce(string $relPath, string $bytes): string
    {
        $abs = self::resolveSafePath($relPath, false);
        $dir = dirname($abs);
        if (!is_dir($dir)) {
            mkdir($dir, 0700, true);
        }

        // Exclusive create ('xb'): refuses to overwrite an existing file
        $fh = @fopen($abs, 'xb');
        if ($fh === false) {
            throw new \RuntimeException("STORAGE_COLLISION: File already exists at {$relPath}");
        }
        try {
            $written = fwrite($fh, $bytes);
            if ($written === false || $written !== strlen($bytes)) {
                throw new \RuntimeException('STORAGE_WRITE_FAILED: Incomplete write.');
            }
            fflush($fh);
            if (function_exists('fsync')) {
                @fsync($fh);
            }
        } catch (\Throwable $e) {
            fclose($fh);
            @unlink($abs);
            throw $e;
        }
        fclose($fh);
        @chmod($abs, 0440);

        $expectedSha = hash('sha256', $bytes);
        $actualSha = hash_file('sha256', $abs);
        if ($actualSha === false || !hash_equals($expectedSha, $actualSha)) {
            @unlink($abs);
            throw new \RuntimeException('STORAGE_INTEGRITY_FAILURE: Post-write SHA-256 mismatch.');
        }
        return $expectedSha;
    }

    public static function readVerifiedFile(string $relPath, string $expectedSha256, ?int $expectedBytes = null): string
    {
        $abs = self::resolveSafePath($relPath, true);
        $bytes = file_get_contents($abs);
        if ($bytes === false) {
            throw new \RuntimeException('STORAGE_NOT_FOUND: Unable to read stored file.');
        }
        if ($expectedBytes !== null && strlen($bytes) !== $expectedBytes) {
            throw new \RuntimeException('STORAGE_INTEGRITY_FAILURE: Stored file size mismatch.');
        }
        if (!hash_equals($expectedSha256, hash('sha256', $bytes))) {
            throw new \RuntimeException('STORAGE_INTEGRITY_FAILURE: Stored file SHA-256 mismatch.');
        }
        return $bytes;
    }

    public static function resolveSafePath(string $relPath, bool $mustExist): string
    {
        if ($relPath === '' || str_contains($relPath, "\0") || str_contains($relPath, '\\') || str_starts_with($relPath, '/')) {
            throw new \RuntimeException('STORAGE_SECURITY_ERROR: Invalid relative path.');
        }
        foreach (explode('/', $relPath) as $seg) {
            if ($seg === '' || $seg === '.' || $seg === '..') {
                throw new \RuntimeException('STORAGE_SECURITY_ERROR: Path traversal rejected.');
            }
        }
        $root = Config::privateStorageDir();
        if (!is_dir($root)) {
            mkdir($root, 0700, true);
        }
        $realRoot = realpath($root);
        if ($realRoot === false) {
            throw new \RuntimeException('STORAGE_ERROR: Storage root unavailable.');
        }
        $abs = $realRoot . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $relPath);
        if ($mustExist) {
            $realAbs = realpath($abs);
            if ($realAbs === false || !str_starts_with($realAbs, $realRoot . DIRECTORY_SEPARATOR)) {
                throw new \RuntimeException('STORAGE_NOT_FOUND: File not found or outside storage root.');
            }
            return $realAbs;
        }
        return $abs;
    }
}
